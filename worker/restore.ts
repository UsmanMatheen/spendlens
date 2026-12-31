import type { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { and, eq, isNull } from "drizzle-orm";
import { getTableColumns } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import type { Env } from "./env";
import * as s from "./schema";
import { database, newId, now, auditOp, invalidateOp } from "./store";
import type { DB } from "./store";
import {
  BACKUP_MAX_BYTES,
  BackupError,
  accountKey,
  backupEntities,
  contentKey,
  parseBackupText,
  validateBackup,
  type Backup,
  type BackupEntity,
} from "../shared/backup";
type App = Hono<{
  Bindings: Env;
  Variables: { userId: string; requestId: string };
}>;
type Limit = (
  env: Env,
  key: string,
  max: number,
  windowSeconds: number,
) => Promise<void>;
/** A bound D1 statement; `null` when only counting (the preview). */
type Statement = D1PreparedStatement;
export type RestoreMode = "replace" | "merge";
export type Counts = Record<BackupEntity, number>;
const zero = (): Counts =>
  Object.fromEntries(backupEntities.map((e) => [e, 0])) as Counts;
/** D1's limits on each statement (https://developers.cloudflare.com/d1/platform/limits/). */
export const D1_MAX_PARAMS = 100;
export const D1_MAX_SQL_BYTES = 100_000;
/**
 * Multi-row INSERTs packed up to D1's 100 bound parameters (each column binds at most one), turned
 * straight into bound D1 statements so the Drizzle builders (several objects per value) do not stay
 * alive for the whole batch: at 30k rows they would not fit in a Worker's 128 MB.
 */
function inserts(
  out: Statement[] | null,
  db: DB,
  table: SQLiteTable,
  rows: Record<string, unknown>[],
) {
  if (!out || !rows.length) return;
  const per = Math.max(
    1,
    Math.floor(D1_MAX_PARAMS / Object.keys(getTableColumns(table)).length),
  );
  for (let i = 0; i < rows.length; i += per)
    out.push(
      bound(db, db.insert(table).values(rows.slice(i, i + per) as never)),
    );
}
function bound(db: DB, query: { toSQL(): { sql: string; params: unknown[] } }) {
  const { sql, params } = query.toSQL();
  return db.$client.prepare(sql).bind(...params);
}
/** Each backed-up entity's table, for counting the values a restore binds. */
const tables: Record<BackupEntity, SQLiteTable> = {
  accounts: s.accounts,
  transactions: s.transactions,
  sources: s.sources,
  budgets: s.budgets,
  rules: s.rules,
  people: s.people,
  participants: s.participants,
  refundLinks: s.refundLinks,
  goals: s.goals,
  preferences: s.preferences,
  snapshots: s.snapshots,
  imports: s.imports,
};
const columns = (entity: BackupEntity) =>
  Object.keys(getTableColumns(tables[entity])).length;
/**
 * The largest restore that runs as one atomic D1 batch with room to spare: 12,000 transactions with
 * one provenance record each, plus a small allowance for accounts, rules, budgets and the like.
 * The bound values, not the file size, decide the Worker's memory (about 125 bytes of heap per
 * value while the batch is built), so every record counts by its table's columns.
 */
export const RESTORE_MAX_TRANSACTIONS = 12_000;
export const RESTORE_MAX_VALUES =
  RESTORE_MAX_TRANSACTIONS * (columns("transactions") + columns("sources")) +
  20_000;
export class RestoreTooLarge extends Error {}
/** Refuses, before anything is read or written, a backup too large for one atomic batch. */
export function checkRestoreSize(backup: Backup) {
  const most = RESTORE_MAX_TRANSACTIONS.toLocaleString("en-US");
  if (backup.transactions.length > RESTORE_MAX_TRANSACTIONS)
    throw new RestoreTooLarge(
      `This backup has more than ${most} transactions, more than SpendLens can restore in one step. Nothing was changed.`,
    );
  let values = 0;
  for (const entity of backupEntities)
    values += backup[entity].length * columns(entity);
  if (values > RESTORE_MAX_VALUES)
    throw new RestoreTooLarge(
      `This backup has more records than SpendLens can restore in one step (up to ${most} transactions with their sources and other records). Nothing was changed.`,
    );
}
async function current(db: DB, uid: string) {
  const [
    accounts,
    transactions,
    sources,
    budgets,
    rules,
    people,
    participants,
    refundLinks,
    goals,
    preferences,
    snapshots,
    imports,
  ] = await Promise.all([
    db.select().from(s.accounts).where(eq(s.accounts.userId, uid)),
    db
      .select({
        id: s.transactions.id,
        accountId: s.transactions.accountId,
        date: s.transactions.date,
        amountCents: s.transactions.amountCents,
        direction: s.transactions.direction,
        description: s.transactions.description,
        sourceType: s.transactions.sourceType,
        sourceId: s.transactions.sourceId,
      })
      .from(s.transactions)
      .where(eq(s.transactions.userId, uid)),
    db
      .select({
        transactionId: s.sources.transactionId,
        sourceType: s.sources.sourceType,
        sourceId: s.sources.sourceId,
      })
      .from(s.sources)
      .where(eq(s.sources.userId, uid)),
    db.select().from(s.budgets).where(eq(s.budgets.userId, uid)),
    db.select().from(s.rules).where(eq(s.rules.userId, uid)),
    db.select().from(s.people).where(eq(s.people.userId, uid)),
    db.select().from(s.participants).where(eq(s.participants.userId, uid)),
    db.select().from(s.refundLinks).where(eq(s.refundLinks.userId, uid)),
    db.select().from(s.goals).where(eq(s.goals.userId, uid)),
    db.select().from(s.preferences).where(eq(s.preferences.userId, uid)),
    db
      .select({ id: s.snapshots.id, month: s.snapshots.month })
      .from(s.snapshots)
      .where(eq(s.snapshots.userId, uid)),
    db
      .select({ id: s.imports.id, hash: s.imports.hash })
      .from(s.imports)
      .where(eq(s.imports.userId, uid)),
  ]);
  return {
    accounts,
    transactions,
    sources,
    budgets,
    rules,
    people,
    participants,
    refundLinks,
    goals,
    preferences,
    snapshots,
    imports,
  };
}
type Current = Awaited<ReturnType<typeof current>>;
export interface RestorePlan {
  mode: RestoreMode;
  inserted: Counts;
  skipped: Counts;
  deleted: Counts;
  /** Bank-connected accounts in the backup that come back as plain accounts to reconnect. */
  reconnect: { name: string; institution: string }[];
  /** Bound statements in run order; empty when planned for a preview. */
  ops: Statement[];
}
/**
 * Builds every statement of a restore without running any, so preview and restore share one path
 * and the restore can run them as a single atomic D1 batch. Every id is new; every row belongs to
 * `uid`, never to anything the file says.
 */
export function planRestore(
  db: DB,
  uid: string,
  backup: Backup,
  mode: RestoreMode,
  have: Current,
  /** `false` counts without building statements (the preview needs only the numbers). */
  build = true,
): RestorePlan {
  const inserted = zero(),
    skipped = zero(),
    deleted = zero(),
    ops: Statement[] = [],
    out = build ? ops : null;
  // In replace mode only bank-connected accounts survive (their connection needs them); every
  // other ledger row is wiped below and does not count as existing.
  const kept =
    mode === "replace"
      ? {
          ...have,
          accounts: have.accounts.filter((a) => a.plaidItemId),
          transactions: [],
          sources: [],
          budgets: [],
          rules: [],
          people: [],
          participants: [],
          refundLinks: [],
          goals: [],
          preferences: [],
          snapshots: [],
          imports: [],
        }
      : have;
  if (mode === "replace") {
    for (const entity of backupEntities)
      deleted[entity] =
        entity === "accounts"
          ? have.accounts.length - kept.accounts.length
          : have[entity].length;
    // Children first, so foreign keys hold at every statement.
    if (out)
      for (const query of [
        db.delete(s.participants).where(eq(s.participants.userId, uid)),
        db.delete(s.refundLinks).where(eq(s.refundLinks.userId, uid)),
        db.delete(s.sources).where(eq(s.sources.userId, uid)),
        db.delete(s.transactions).where(eq(s.transactions.userId, uid)),
        db.delete(s.imports).where(eq(s.imports.userId, uid)),
        db.delete(s.rules).where(eq(s.rules.userId, uid)),
        db.delete(s.budgets).where(eq(s.budgets.userId, uid)),
        db.delete(s.people).where(eq(s.people.userId, uid)),
        db.delete(s.goals).where(eq(s.goals.userId, uid)),
        db.delete(s.preferences).where(eq(s.preferences.userId, uid)),
        db.delete(s.snapshots).where(eq(s.snapshots.userId, uid)),
        db
          .delete(s.accounts)
          .where(
            and(eq(s.accounts.userId, uid), isNull(s.accounts.plaidItemId)),
          ),
      ])
        out.push(bound(db, query));
  }
  const map = {
    accounts: new Map<string, string>(),
    transactions: new Map<string, string>(),
    imports: new Map<string, string>(),
    people: new Map<string, string>(),
  };
  // 1. Accounts: an account the user already has (same name, institution, type, mask, currency)
  //    is reused; others are created. No bank link is ever restored.
  const byKey = new Map(kept.accounts.map((a) => [accountKey(a), a.id]));
  const accountRows: (typeof s.accounts.$inferInsert)[] = [];
  const reconnect: RestorePlan["reconnect"] = [];
  for (const a of backup.accounts) {
    const existing = byKey.get(accountKey(a));
    if (existing) {
      map.accounts.set(a.id, existing);
      skipped.accounts++;
      continue;
    }
    const id = newId();
    map.accounts.set(a.id, id);
    byKey.set(accountKey(a), id);
    if (a.source === "plaid")
      reconnect.push({ name: a.name, institution: a.institution });
    accountRows.push({
      id,
      userId: uid,
      plaidItemId: null,
      plaidAccountId: null,
      name: a.name,
      institution: a.institution,
      type: a.type,
      mask: a.mask,
      currency: a.currency,
      active: a.active,
      excluded: a.excluded,
      source: a.source,
      createdAt: a.createdAt,
    });
  }
  inserted.accounts = accountRows.length;
  inserts(out, db, s.accounts, accountRows);
  // 2. Import metadata (before provenance, which references it). Older files lack the account:
  //    take it from the first transaction one of the import's sources points at.
  const importByHash = new Map(kept.imports.map((m) => [m.hash, m.id]));
  const txById = new Map(backup.transactions.map((t) => [t.id, t]));
  const importRows: (typeof s.imports.$inferInsert)[] = [];
  for (const m of backup.imports) {
    const existing = importByHash.get(m.hash);
    if (existing) {
      map.imports.set(m.id, existing);
      skipped.imports++;
      continue;
    }
    const firstSource = backup.sources.find((x) => x.importId === m.id);
    const fileAccount =
      m.accountId ??
      (firstSource ? txById.get(firstSource.transactionId)?.accountId : null);
    const accountId = fileAccount ? map.accounts.get(fileAccount) : undefined;
    if (!accountId) {
      skipped.imports++;
      continue;
    }
    const id = newId();
    map.imports.set(m.id, id);
    importRows.push({
      id,
      userId: uid,
      accountId,
      filename: m.filename,
      hash: m.hash,
      sourceType: m.sourceType ?? firstSource?.sourceType ?? "csv",
      status: m.status ?? "committed",
      rows: [],
      report: m.report,
      createdAt: m.createdAt,
    });
  }
  inserted.imports = importRows.length;
  inserts(out, db, s.imports, importRows);
  // 3. Transactions. Identity, strongest first: the row's own (source type, source id); any
  //    provenance record with that identity; for non-bank rows, the content fingerprint (each
  //    existing row can absorb only one backup row, so genuine same-day twins both survive).
  const identity = (type: string, id: string) => type + "\u0000" + id;
  const byIdentity = new Map<string, string>();
  for (const t of kept.transactions)
    byIdentity.set(identity(t.sourceType, t.sourceId ?? ""), t.id);
  for (const x of kept.sources)
    if (!byIdentity.has(identity(x.sourceType, x.sourceId)))
      byIdentity.set(identity(x.sourceType, x.sourceId), x.transactionId);
  const claimed = new Set<string>();
  const pending: Backup["transactions"] = [];
  for (const t of backup.transactions) {
    const existing = byIdentity.get(identity(t.sourceType, t.sourceId));
    if (existing) {
      map.transactions.set(t.id, existing);
      claimed.add(existing);
    } else pending.push(t);
  }
  const pool = new Map<string, string[]>();
  for (const t of kept.transactions) {
    if (claimed.has(t.id)) continue;
    const k = contentKey(t);
    pool.set(k, [...(pool.get(k) ?? []), t.id]);
  }
  const txRows: (typeof s.transactions.$inferInsert)[] = [];
  for (const t of pending) {
    const accountId = map.accounts.get(t.accountId)!;
    if (t.sourceType !== "plaid") {
      const match = pool.get(contentKey({ ...t, accountId }))?.shift();
      if (match) {
        map.transactions.set(t.id, match);
        continue;
      }
    }
    const id = newId();
    map.transactions.set(t.id, id);
    txRows.push({ ...t, id, userId: uid, accountId });
  }
  // Second pass: a duplicate may point at a row later in the file.
  for (const row of txRows)
    if (row.duplicateOf)
      row.duplicateOf = map.transactions.get(row.duplicateOf)!;
  inserted.transactions = txRows.length;
  skipped.transactions = backup.transactions.length - txRows.length;
  inserts(out, db, s.transactions, txRows);
  // 4. Provenance: a record whose identity the user already has is skipped.
  const sourceIds = new Set(
    kept.sources.map((x) => identity(x.sourceType, x.sourceId)),
  );
  const sourceRows: (typeof s.sources.$inferInsert)[] = [];
  for (const x of backup.sources) {
    const key = identity(x.sourceType, x.sourceId);
    if (sourceIds.has(key)) continue;
    sourceIds.add(key);
    sourceRows.push({
      ...x,
      id: newId(),
      userId: uid,
      transactionId: map.transactions.get(x.transactionId)!,
      importId: x.importId ? (map.imports.get(x.importId) ?? null) : null,
    });
  }
  inserted.sources = sourceRows.length;
  skipped.sources = backup.sources.length - sourceRows.length;
  inserts(out, db, s.sources, sourceRows);
  // 5. Rules: one per pattern and per merchant identity.
  const patterns = new Set(kept.rules.map((r) => r.pattern)),
    entities = new Set(
      kept.rules.map((r) => r.merchantEntityId).filter(Boolean),
    );
  const ruleRows = backup.rules
    .filter((r) => {
      if (
        patterns.has(r.pattern) ||
        (r.merchantEntityId && entities.has(r.merchantEntityId))
      )
        return false;
      patterns.add(r.pattern);
      if (r.merchantEntityId) entities.add(r.merchantEntityId);
      return true;
    })
    .map((r) => ({ ...r, id: newId(), userId: uid }));
  inserted.rules = ruleRows.length;
  skipped.rules = backup.rules.length - ruleRows.length;
  inserts(out, db, s.rules, ruleRows);
  // 6. Budgets: one per month and category; the user's own plan wins.
  const budgetKeys = new Set(
    kept.budgets.map((b) => b.month + "\u0000" + b.category),
  );
  const budgetRows = backup.budgets
    .filter((b) => !budgetKeys.has(b.month + "\u0000" + b.category))
    .map((b) => ({ ...b, id: newId(), userId: uid }));
  inserted.budgets = budgetRows.length;
  skipped.budgets = backup.budgets.length - budgetRows.length;
  inserts(out, db, s.budgets, budgetRows);
  // 7. People (same name, ignoring case, is the same person) and their shares.
  const personByName = new Map(
    kept.people.map((p) => [p.name.trim().toLowerCase(), p.id]),
  );
  const personRows: (typeof s.people.$inferInsert)[] = [];
  for (const p of backup.people) {
    const key = p.name.trim().toLowerCase(),
      existing = personByName.get(key);
    if (existing) {
      map.people.set(p.id, existing);
      continue;
    }
    const id = newId();
    map.people.set(p.id, id);
    personByName.set(key, id);
    personRows.push({ id, userId: uid, name: p.name });
  }
  inserted.people = personRows.length;
  skipped.people = backup.people.length - personRows.length;
  inserts(out, db, s.people, personRows);
  const shareKey = (p: {
    transactionId: string;
    personId: string;
    amountCents: number;
    direction: string;
  }) =>
    [p.transactionId, p.personId, p.amountCents, p.direction].join("\u0000");
  const shares = new Set(kept.participants.map(shareKey));
  const participantRows: (typeof s.participants.$inferInsert)[] = [];
  for (const p of backup.participants) {
    const row = {
      ...p,
      id: newId(),
      userId: uid,
      transactionId: map.transactions.get(p.transactionId)!,
      personId: map.people.get(p.personId)!,
      settlementId: p.settlementId
        ? map.transactions.get(p.settlementId)!
        : null,
    };
    if (shares.has(shareKey(row))) continue;
    shares.add(shareKey(row));
    participantRows.push(row);
  }
  inserted.participants = participantRows.length;
  skipped.participants = backup.participants.length - participantRows.length;
  inserts(out, db, s.participants, participantRows);
  // 8. Refund links: a refund links to one purchase.
  const linkedRefunds = new Set(kept.refundLinks.map((l) => l.refundId));
  const refundRows: (typeof s.refundLinks.$inferInsert)[] = [];
  for (const l of backup.refundLinks) {
    const refundId = map.transactions.get(l.refundId)!,
      purchaseId = map.transactions.get(l.purchaseId)!;
    if (linkedRefunds.has(refundId) || refundId === purchaseId) continue;
    linkedRefunds.add(refundId);
    refundRows.push({ id: newId(), userId: uid, refundId, purchaseId });
  }
  inserted.refundLinks = refundRows.length;
  skipped.refundLinks = backup.refundLinks.length - refundRows.length;
  inserts(out, db, s.refundLinks, refundRows);
  // 9. Goals: same name, category and month is the same goal.
  const goalKey = (g: { name: string; category: string; month: string }) =>
    [g.name.trim().toLowerCase(), g.category, g.month].join("\u0000");
  const goalKeys = new Set(kept.goals.map(goalKey));
  const goalRows = backup.goals
    .filter((g) => {
      if (goalKeys.has(goalKey(g))) return false;
      goalKeys.add(goalKey(g));
      return true;
    })
    .map((g) => ({ ...g, id: newId(), userId: uid }));
  inserted.goals = goalRows.length;
  skipped.goals = backup.goals.length - goalRows.length;
  inserts(out, db, s.goals, goalRows);
  // 10. Preferences (the user's current ones win in a merge), snapshots (one per month in a
  //     merge; all are marked stale below) and nothing else.
  const preferenceRows = kept.preferences.length
    ? []
    : backup.preferences.slice(0, 1).map((p) => ({ ...p, userId: uid }));
  inserted.preferences = preferenceRows.length;
  skipped.preferences = backup.preferences.length - preferenceRows.length;
  inserts(out, db, s.preferences, preferenceRows);
  const months = new Set(kept.snapshots.map((x) => x.month));
  const snapshotRows = backup.snapshots
    .filter((x) => !months.has(x.month))
    .map((x) => ({ ...x, id: newId(), userId: uid }));
  inserted.snapshots = snapshotRows.length;
  skipped.snapshots = backup.snapshots.length - snapshotRows.length;
  inserts(out, db, s.snapshots, snapshotRows);
  return { mode, inserted, skipped, deleted, reconnect, ops };
}
/** Reads the backup from a JSON body `{ mode?, backup }` or a multipart form (`file`, `mode`). */
async function readRequest(c: {
  req: {
    header: (name: string) => string | undefined;
    text: () => Promise<string>;
    formData: () => Promise<FormData>;
  };
}): Promise<{ mode: unknown; backup: unknown }> {
  const type = c.req.header("Content-Type") ?? "";
  if (type.startsWith("multipart/form-data")) {
    const form = await c.req.formData(),
      file = form.get("file");
    if (!file || typeof file === "string")
      throw new BackupError("Choose a SpendLens backup file to restore.");
    if (file.size > BACKUP_MAX_BYTES)
      throw new BackupError("The backup file is larger than 10 MB. Nothing was changed.");
    return {
      mode: form.get("mode") ?? undefined,
      backup: parseBackupText(await file.text()),
    };
  }
  const body = parseBackupText(await c.req.text());
  if (!body || typeof body !== "object" || !("backup" in body))
    throw new BackupError("Choose a SpendLens backup file to restore.");
  const { mode, backup } = body as { mode?: unknown; backup: unknown };
  return { mode, backup };
}
const modeSchema = z.enum(["replace", "merge"], {
  error: 'Choose "replace" or "merge".',
});
function summary(backup: Backup) {
  const counts = zero();
  for (const entity of backupEntities) counts[entity] = backup[entity].length;
  const dates = backup.transactions.map((t) => t.date).sort();
  return {
    format: backup.format,
    version: backup.version,
    exportedAt: backup.exportedAt ?? null,
    counts,
    dateRange: dates.length
      ? { from: dates[0], to: dates[dates.length - 1] }
      : null,
  };
}
const plain = (plan: RestorePlan) => ({
  inserted: plan.inserted,
  skipped: plan.skipped,
  deleted: plan.deleted,
});
/** Per-mode preview: the counts and the banks that mode would leave to reconnect. */
const choice = (plan: RestorePlan) => ({
  ...plain(plan),
  reconnect: plan.reconnect,
});
export function registerRestore(app: App, limit: Limit) {
  const size = bodyLimit({
    // Room for multipart framing around a 10 MB file.
    maxSize: BACKUP_MAX_BYTES + 64 * 1024,
    onError: (c) =>
      c.json({ error: "The backup file is larger than 10 MB. Nothing was changed." }, 413),
  });
  const invalid = (error: unknown) => {
    if (error instanceof BackupError)
      return {
        error: error.message,
        ...(error.details.length ? { details: error.details } : {}),
      };
    throw error;
  };
  app.post("/api/restore/preview", size, async (c) => {
    const uid = c.get("userId");
    await limit(c.env, `restore-preview:${uid}`, 30, 3600);
    let backup: Backup;
    try {
      backup = validateBackup((await readRequest(c)).backup);
      checkRestoreSize(backup);
    } catch (error) {
      if (error instanceof RestoreTooLarge)
        return c.json({ error: error.message }, 413);
      return c.json(invalid(error), 400);
    }
    const db = database(c.env.DB),
      have = await current(db, uid);
    const existing = zero();
    for (const entity of backupEntities) existing[entity] = have[entity].length;
    const merge = planRestore(db, uid, backup, "merge", have, false),
      replace = planRestore(db, uid, backup, "replace", have, false);
    return c.json({
      valid: true,
      ...summary(backup),
      existing,
      // Kept for older clients; each mode now carries its own list.
      reconnect: replace.reconnect,
      merge: choice(merge),
      replace: choice(replace),
    });
  });
  app.post("/api/restore", size, async (c) => {
    const uid = c.get("userId");
    await limit(c.env, `restore:${uid}`, 10, 3600);
    let backup: Backup, mode: RestoreMode;
    try {
      const request = await readRequest(c);
      const parsedMode = modeSchema.safeParse(request.mode);
      if (!parsedMode.success)
        throw new BackupError('Choose "replace" or "merge".');
      mode = parsedMode.data;
      backup = validateBackup(request.backup);
      checkRestoreSize(backup);
    } catch (error) {
      if (error instanceof RestoreTooLarge)
        return c.json({ error: error.message }, 413);
      return c.json(invalid(error), 400);
    }
    const db = database(c.env.DB),
      plan = planRestore(db, uid, backup, mode, await current(db, uid));
    const restoreId = newId();
    // One batch: D1 runs it as a single transaction, so any failure leaves nothing changed.
    plan.ops.push(
      bound(
        db,
        auditOp(db, uid, "backup.restored", restoreId, {
          mode,
          exportedAt: backup.exportedAt ?? null,
          inserted: plan.inserted,
          skipped: plan.skipped,
          deleted: plan.deleted,
          reconnect: plan.reconnect.length,
          at: now(),
        }),
      ),
      bound(db, invalidateOp(db, uid)),
    );
    await db.$client.batch(plan.ops);
    return c.json({
      restored: true,
      mode,
      ...summary(backup),
      ...plain(plan),
      reconnect: plan.reconnect,
    });
  });
}
