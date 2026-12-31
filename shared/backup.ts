import { z } from "zod";
import {
  categorySchema,
  centsSchema,
  dateSchema,
  monthSchema,
  sourceSchema,
  splitSchema,
  typeSchema,
} from "./types";
/**
 * Version-1 JSON backup (what `GET /api/export` writes) and the checks a restore runs before it
 * touches the database. Every object schema strips keys it does not know, so a file can never set
 * `userId`, provider tokens or anything else the restore does not copy on purpose.
 */
export const BACKUP_MAX_BYTES = 10 * 1024 * 1024;
/** Free-form JSON (snapshot facts, import reports) per record; a D1 row holds at most 2 MB. */
export const BACKUP_MAX_RECORD_BYTES = 1_000_000;
export const backupLimits = {
  accounts: 500,
  transactions: 50_000,
  sources: 100_000,
  budgets: 10_000,
  rules: 10_000,
  people: 1_000,
  participants: 50_000,
  refundLinks: 50_000,
  goals: 5_000,
  preferences: 1,
  snapshots: 2_000,
  imports: 5_000,
} as const;
export type BackupEntity = keyof typeof backupLimits;
export const backupEntities = Object.keys(backupLimits) as BackupEntity[];
export class BackupError extends Error {
  constructor(
    message: string,
    public details: { path: string; message: string }[] = [],
  ) {
    super(message);
  }
}
/** Keys that only appear in credential or provider-token storage, never in a ledger backup. */
const secretKeys = new Set([
  "accesstoken",
  "access_token",
  "encryptedtoken",
  "encrypted_token",
  "refreshtoken",
  "refresh_token",
  "idtoken",
  "id_token",
  "password",
  "secret",
  "plaiditems",
  "plaid_items",
]);
const pollutingKeys = new Set(["__proto__", "constructor", "prototype"]);
/** Plaid access/public tokens look like `access-sandbox-…`, `public-production-…`. */
const tokenValue = /^(access|public|link)-(sandbox|development|production)-/i;
/**
 * Parses backup text without letting it reach object prototypes, and refuses any file that carries
 * credentials or bank tokens (a restore never imports them; their presence means a wrong or
 * tampered file).
 */
export function parseBackupText(text: string): unknown {
  if (text.length > BACKUP_MAX_BYTES)
    throw new BackupError("The backup file is larger than 10 MB. Nothing was changed.");
  try {
    return JSON.parse(text, function (key, value) {
      if (pollutingKeys.has(key))
        throw new BackupError("The backup file contains a disallowed key.");
      if (secretKeys.has(key.toLowerCase()))
        throw new BackupError(
          "The backup file contains passwords or bank tokens. SpendLens backups never include them, so this file can't be restored.",
        );
      if (typeof value === "string" && tokenValue.test(value))
        throw new BackupError(
          "The backup file contains passwords or bank tokens. SpendLens backups never include them, so this file can't be restored.",
        );
      return value;
    });
  } catch (error) {
    if (error instanceof BackupError) throw error;
    throw new BackupError("The file is not valid JSON.");
  }
}
const idSchema = z.string().min(1).max(100);
const text = (max: number) => z.string().max(max);
const signedCents = z.number().int().min(-100_000_000_00).max(100_000_000_00);
const stamp = z.string().max(40);
const jsonRecord = z.record(z.string(), z.unknown());
const account = z.object({
  id: idSchema,
  name: text(200).min(1),
  institution: text(200),
  type: text(50).min(1),
  mask: text(20).nullable().default(null),
  currency: z.literal("USD").default("USD"),
  active: z.boolean().default(true),
  excluded: z.boolean().default(false),
  source: text(30).min(1),
  createdAt: stamp,
  // The export blanks these. A value here means a raw database copy, not a SpendLens backup.
  plaidItemId: z.null().optional(),
  plaidAccountId: z.null().optional(),
});
const transaction = z.object({
  id: idSchema,
  accountId: idSchema,
  date: dateSchema,
  postedDate: dateSchema.nullable().default(null),
  description: text(500).min(1),
  merchant: text(200).min(1),
  merchantEntityId: text(200).nullable().default(null),
  amountCents: centsSchema,
  personalCents: signedCents,
  currency: z.literal("USD").default("USD"),
  direction: z.enum(["debit", "credit"]),
  type: typeSchema,
  category: categorySchema,
  pending: z.boolean().default(false),
  excluded: z.boolean().default(false),
  removed: z.boolean().default(false),
  review: z.boolean().default(false),
  reviewReason: text(500).nullable().default(null),
  duplicateOf: idSchema.nullable().default(null),
  confidence: z.number().min(0).max(1),
  classificationSource: text(50).min(1),
  bankCategory: text(100).nullable().default(null),
  sourceType: sourceSchema,
  sourceId: text(200).min(1),
  notes: text(2000).default(""),
  tags: z.array(text(40).min(1)).max(15).default([]),
  split: splitSchema,
  recurring: z.boolean().default(false),
  createdAt: stamp,
  updatedAt: stamp,
});
const source = z.object({
  id: idSchema,
  transactionId: idSchema,
  sourceType: sourceSchema,
  sourceId: text(200).min(1),
  importId: idSchema.nullable().default(null),
  filename: text(300).nullable().default(null),
  page: z.number().int().positive().nullable().default(null),
  confidence: z.number().min(0).max(1),
});
const budget = z.object({
  id: idSchema,
  month: monthSchema,
  category: z.union([categorySchema, z.literal("Overall")]),
  amountCents: centsSchema,
  fixed: z.boolean().default(false),
});
const rule = z.object({
  id: idSchema,
  pattern: text(200).min(1),
  merchant: text(200).min(1),
  merchantEntityId: text(200).nullable().default(null),
  category: categorySchema,
  active: z.boolean().default(true),
  timesApplied: z.number().int().min(0).default(0),
});
const person = z.object({ id: idSchema, name: text(100).trim().min(1) });
const participant = z.object({
  id: idSchema,
  transactionId: idSchema,
  personId: idSchema,
  amountCents: centsSchema,
  direction: z.enum(["owed_to_me", "i_owe"]).default("owed_to_me"),
  settled: z.boolean().default(false),
  settlementId: idSchema.nullable().default(null),
});
const refundLink = z.object({
  id: idSchema,
  refundId: idSchema,
  purchaseId: idSchema,
});
const goal = z.object({
  id: idSchema,
  name: text(100).min(1),
  category: z.union([categorySchema, z.literal("Overall")]),
  targetCents: centsSchema,
  month: monthSchema,
});
const preference = z.object({
  weekStart: z.number().int().min(0).max(6).default(1),
  excludeFixedNoSpend: z.boolean().default(false),
  onboarded: z.boolean().default(false),
});
const snapshot = z.object({
  id: idSchema,
  month: monthSchema,
  facts: jsonRecord,
  createdAt: stamp,
  stale: z.boolean().default(false),
});
const importMeta = z.object({
  id: idSchema,
  // Older version-1 files lack these three; the restore derives them from the import's sources.
  accountId: idSchema.optional(),
  sourceType: sourceSchema.optional(),
  status: text(30).optional(),
  filename: text(300).min(1),
  hash: text(200).min(1),
  report: jsonRecord.nullable().default(null),
  createdAt: stamp,
});
const list = <T extends z.ZodType>(item: T, max: number) =>
  z.array(item).max(max).default([]);
export const backupSchema = z.object({
  format: z.literal("spendlens"),
  version: z.literal(1),
  exportedAt: stamp.optional(),
  accounts: list(account, backupLimits.accounts),
  transactions: list(transaction, backupLimits.transactions),
  sources: list(source, backupLimits.sources),
  budgets: list(budget, backupLimits.budgets),
  rules: list(rule, backupLimits.rules),
  people: list(person, backupLimits.people),
  participants: list(participant, backupLimits.participants),
  refundLinks: list(refundLink, backupLimits.refundLinks),
  goals: list(goal, backupLimits.goals),
  preferences: list(preference, backupLimits.preferences),
  snapshots: list(snapshot, backupLimits.snapshots),
  imports: list(importMeta, backupLimits.imports),
});
export type Backup = z.infer<typeof backupSchema>;
/**
 * Validates a parsed backup: the version, every row's shape, unique ids and source identities, and
 * that every reference points at a row in the same file.
 */
export function validateBackup(raw: unknown): Backup {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new BackupError("This file is not a SpendLens backup.");
  const head = raw as { format?: unknown; version?: unknown };
  if (head.format !== "spendlens")
    throw new BackupError("This file is not a SpendLens backup.");
  if (head.version !== 1)
    throw new BackupError(
      `This backup uses version ${JSON.stringify(head.version ?? null)}, which this SpendLens can't restore. Only version 1 backups are supported.`,
    );
  const parsed = backupSchema.safeParse(raw);
  if (!parsed.success)
    throw new BackupError(
      "This backup has missing or invalid values.",
      parsed.error.issues.slice(0, 20).map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
  const backup = parsed.data,
    problems: { path: string; message: string }[] = [];
  const encoder = new TextEncoder(),
    large: { path: string; message: string }[] = [];
  const bounded = (path: string, value: unknown) => {
    if (
      value &&
      encoder.encode(JSON.stringify(value)).length > BACKUP_MAX_RECORD_BYTES
    )
      large.push({ path, message: "Larger than 1 MB" });
  };
  backup.snapshots.forEach((x, i) => bounded(`snapshots.${i}.facts`, x.facts));
  backup.imports.forEach((m, i) => bounded(`imports.${i}.report`, m.report));
  if (large.length)
    throw new BackupError(
      "A record in this backup is larger than SpendLens can store (1 MB).",
      large.slice(0, 20),
    );
  const ids = (entity: BackupEntity, rows: { id: string }[]) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.id))
        problems.push({ path: `${entity}.${i}.id`, message: "Duplicate id" });
      seen.add(row.id);
    });
    return seen;
  };
  const unique = <T>(
    entity: BackupEntity,
    rows: T[],
    key: (row: T) => string | null,
    message: string,
  ) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      const k = key(row);
      if (k === null) return;
      if (seen.has(k)) problems.push({ path: `${entity}.${i}`, message });
      seen.add(k);
    });
  };
  const ref = (
    path: string,
    value: string | null,
    set: Set<string>,
    what: string,
  ) => {
    if (value !== null && !set.has(value))
      problems.push({ path, message: `Refers to ${what} not in the backup` });
  };
  const accountIds = ids("accounts", backup.accounts),
    txIds = ids("transactions", backup.transactions),
    importIds = ids("imports", backup.imports),
    personIds = ids("people", backup.people);
  for (const entity of [
    "sources",
    "budgets",
    "rules",
    "participants",
    "refundLinks",
    "goals",
    "snapshots",
  ] as const)
    ids(entity, backup[entity]);
  backup.transactions.forEach((t, i) => {
    ref(`transactions.${i}.accountId`, t.accountId, accountIds, "an account");
    ref(`transactions.${i}.duplicateOf`, t.duplicateOf, txIds, "a transaction");
  });
  backup.sources.forEach((x, i) => {
    ref(`sources.${i}.transactionId`, x.transactionId, txIds, "a transaction");
    ref(`sources.${i}.importId`, x.importId, importIds, "an import");
  });
  backup.participants.forEach((p, i) => {
    ref(
      `participants.${i}.transactionId`,
      p.transactionId,
      txIds,
      "a transaction",
    );
    ref(`participants.${i}.personId`, p.personId, personIds, "a person");
    ref(
      `participants.${i}.settlementId`,
      p.settlementId,
      txIds,
      "a transaction",
    );
  });
  backup.refundLinks.forEach((l, i) => {
    ref(`refundLinks.${i}.refundId`, l.refundId, txIds, "a transaction");
    ref(`refundLinks.${i}.purchaseId`, l.purchaseId, txIds, "a transaction");
  });
  backup.imports.forEach((m, i) => {
    if (m.accountId)
      ref(`imports.${i}.accountId`, m.accountId, accountIds, "an account");
  });
  unique(
    "transactions",
    backup.transactions,
    (t) => t.sourceType + "\u0000" + t.sourceId,
    "Duplicate transaction source",
  );
  unique(
    "sources",
    backup.sources,
    (x) => x.sourceType + "\u0000" + x.sourceId,
    "Duplicate source record",
  );
  unique("rules", backup.rules, (r) => r.pattern, "Duplicate rule pattern");
  unique(
    "rules",
    backup.rules,
    (r) => r.merchantEntityId,
    "Duplicate rule merchant identity",
  );
  unique(
    "budgets",
    backup.budgets,
    (b) => b.month + "\u0000" + b.category,
    "Duplicate budget month and category",
  );
  unique("imports", backup.imports, (m) => m.hash, "Duplicate import file");
  unique(
    "refundLinks",
    backup.refundLinks,
    (l) => l.refundId,
    "Refund linked twice",
  );
  if (problems.length)
    throw new BackupError(
      "This backup's records don't fit together.",
      problems.slice(0, 20),
    );
  return backup;
}
/**
 * Content fingerprint used by a merge restore to recognize a manual or imported row that already
 * exists under a different source id: same account, date, amount, direction and description.
 */
export function contentKey(t: {
  accountId: string;
  date: string;
  amountCents: number;
  direction: string;
  description: string;
}) {
  return [
    t.accountId,
    t.date,
    t.amountCents,
    t.direction,
    t.description.trim().toLowerCase(),
  ].join("\u0000");
}
/** The account fields a restore uses to recognize an account the user already has. */
export function accountKey(a: {
  name: string;
  institution: string;
  type: string;
  mask: string | null;
  currency: string;
}) {
  return [a.name, a.institution, a.type, a.mask ?? "", a.currency]
    .map((v) => v.trim().toLowerCase())
    .join("\u0000");
}
