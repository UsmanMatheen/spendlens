import { beforeEach, afterEach, describe, it, expect } from "vitest";
import { eq, getTableColumns, getTableName } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { testDatabase } from "./d1";
import { database, ingest, linkRefund } from "../worker/store";
import * as s from "../worker/schema";
import { app } from "../worker/index";
import type { Env } from "../worker/env";
import { transactionInput } from "../shared/types";
import { fakeBackup } from "./fake-backup";
import { PlaidProvider, syncItem } from "../worker/plaid";
import { encryptToken } from "../worker/crypto";
import {
  D1_MAX_PARAMS,
  D1_MAX_SQL_BYTES,
  RESTORE_MAX_TRANSACTIONS,
} from "../worker/restore";
let fixture: ReturnType<typeof testDatabase>;
let env: Env;
const users = ["u", "v", "w"];
beforeEach(async () => {
  fixture = testDatabase();
  env = {
    DB: fixture.binding,
    APP_URL: "http://localhost:5173",
    BETTER_AUTH_SECRET: "test-secret-with-at-least-thirty-two-characters",
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    PLAID_ENV: "sandbox",
    AI_ENABLED: "false",
    DEMO_ENABLED: "false",
    AI_TEXT_MODEL: "text",
    AI_VISION_MODEL: "vision",
    AI_EMBEDDING_MODEL: "embedding",
    INTERNAL_USER: "u",
  } as Env;
  await database(env.DB)
    .insert(s.user)
    .values(
      users.map((id) => ({
        id,
        name: "Test " + id,
        email: id + "@example.test",
        emailVerified: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    );
});
afterEach(() => fixture.close());
const as = (user: string) => {
  env.INTERNAL_USER = user;
};
const req = (path: string, method = "GET", body?: unknown) =>
  app.request(
    "http://localhost:5173/api" + path,
    {
      method,
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:5173",
      },
      ...(body !== undefined
        ? { body: typeof body === "string" ? body : JSON.stringify(body) }
        : {}),
    },
    env,
  );
type BackupJson = Record<string, Record<string, unknown>[]> & {
  exportedAt?: string;
};
const exportBackup = async () =>
  (await (await req("/export")).json()) as BackupJson;
/** A ledger that touches every backed-up table, for fake user `u`. */
async function seedLedger() {
  const db = database(env.DB);
  await db.insert(s.plaidItems).values({
    id: "item",
    userId: "u",
    providerId: "provider-item",
    encryptedToken: "ciphertext",
    institution: "Plaid Bank",
    createdAt: "2026-01-01T00:00:00.000Z",
  });
  await db.insert(s.accounts).values([
    {
      id: "card",
      userId: "u",
      name: "Everyday Card",
      institution: "Test Bank",
      type: "credit",
      mask: "1111",
      source: "manual",
      createdAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "checking",
      userId: "u",
      plaidItemId: "item",
      plaidAccountId: "plaid-acct-1",
      name: "Plaid Checking",
      institution: "Plaid Bank",
      type: "depository",
      mask: "0000",
      source: "plaid",
      createdAt: "2026-01-02T00:00:00.000Z",
    },
  ]);
  await db.insert(s.imports).values({
    id: "imp",
    userId: "u",
    accountId: "card",
    filename: "march.csv",
    hash: "file-hash",
    sourceType: "csv",
    status: "committed",
    rows: [],
    report: { added: 1 },
    createdAt: "2026-03-05T00:00:00.000Z",
  });
  const tx = (extra: Record<string, unknown>) =>
    transactionInput.parse({
      accountId: "card",
      date: "2026-03-01",
      description: "COFFEE SHOP",
      amountCents: 450,
      sourceType: "manual",
      ...extra,
    });
  const coffee1 = await ingest(db, "u", tx({}));
  const coffee2 = await ingest(db, "u", tx({ notes: "second cup" }));
  const groceries = await ingest(
    db,
    "u",
    tx({ description: "PATEL BROS", amountCents: 7532, sourceType: "csv" }),
    { importId: "imp", filename: "march.csv" },
  );
  const bank = await ingest(
    db,
    "u",
    tx({
      accountId: "checking",
      description: "AMZN MKTP",
      amountCents: 2599,
      sourceType: "plaid",
      sourceId: "plaid-tx-1",
      merchantEntityId: "entity-amazon",
    }),
  );
  const refund = await ingest(
    db,
    "u",
    tx({
      accountId: "checking",
      date: "2026-03-04",
      description: "AMZN MKTP",
      amountCents: 599,
      direction: "credit",
      type: "refund",
      sourceType: "plaid",
      sourceId: "plaid-tx-2",
    }),
  );
  if (!(await db.select().from(s.refundLinks)).length)
    await linkRefund(db, "u", refund.id, bank.id);
  await db
    .update(s.transactions)
    .set({ tags: ["trip"], duplicateOf: coffee1.id })
    .where(eq(s.transactions.id, coffee2.id));
  await db.insert(s.rules).values({
    id: "rule",
    userId: "u",
    pattern: "patel bros",
    merchant: "Patel Brothers",
    category: "Groceries",
    timesApplied: 2,
  });
  await db.insert(s.budgets).values({
    id: "budget",
    userId: "u",
    month: "2026-03",
    category: "Groceries",
    amountCents: 40000,
  });
  await db.insert(s.people).values({ id: "sam", userId: "u", name: "Sam" });
  await db.insert(s.participants).values({
    id: "share",
    userId: "u",
    transactionId: groceries.id,
    personId: "sam",
    amountCents: 3766,
    settled: true,
    settlementId: refund.id,
  });
  await db.insert(s.goals).values({
    id: "goal",
    userId: "u",
    name: "Eat in",
    category: "Restaurants",
    targetCents: 20000,
    month: "2026-03",
  });
  await db
    .insert(s.preferences)
    .values({ userId: "u", weekStart: 0, onboarded: true });
  await db.insert(s.snapshots).values({
    id: "snap",
    userId: "u",
    month: "2026-02",
    facts: { spentCents: 1234 },
    createdAt: "2026-03-01T00:00:00.000Z",
  });
}
/** A backup with ids replaced by each referenced row's natural key, so two exports compare. */
function canonical(backup: BackupJson) {
  const key = {
    accounts: (a: Record<string, unknown>) => `${a.name}|${a.institution}`,
    transactions: (t: Record<string, unknown>) =>
      `${t.sourceType}|${t.sourceId}`,
    imports: (m: Record<string, unknown>) => String(m.hash),
    people: (p: Record<string, unknown>) => String(p.name),
  };
  const lookup = (entity: keyof typeof key) =>
    new Map(backup[entity].map((row) => [row.id, key[entity](row)]));
  const accounts = lookup("accounts"),
    txs = lookup("transactions"),
    imports = lookup("imports"),
    people = lookup("people");
  const strip = (
    rows: Record<string, unknown>[],
    refs: Record<string, Map<unknown, string>> = {},
  ) =>
    rows
      .map((row) => {
        const out: Record<string, unknown> = { ...row };
        delete out.id;
        delete out.userId;
        delete out.stale; // a restore marks every snapshot stale
        for (const [field, map] of Object.entries(refs))
          if (out[field] != null) out[field] = map.get(out[field]);
        return out;
      })
      .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
  return {
    accounts: strip(backup.accounts),
    transactions: strip(backup.transactions, {
      accountId: accounts,
      duplicateOf: txs,
    }),
    sources: strip(backup.sources, { transactionId: txs, importId: imports }),
    budgets: strip(backup.budgets),
    rules: strip(backup.rules),
    people: strip(backup.people),
    participants: strip(backup.participants, {
      transactionId: txs,
      personId: people,
      settlementId: txs,
    }),
    refundLinks: strip(backup.refundLinks, {
      refundId: txs,
      purchaseId: txs,
    }),
    goals: strip(backup.goals),
    preferences: strip(backup.preferences),
    snapshots: strip(backup.snapshots),
    imports: strip(backup.imports, { accountId: accounts }),
  };
}
const ledgerState = async () => {
  const db = database(env.DB),
    tables = [
      s.accounts,
      s.transactions,
      s.sources,
      s.budgets,
      s.rules,
      s.people,
      s.participants,
      s.refundLinks,
      s.goals,
      s.preferences,
      s.snapshots,
      s.imports,
      s.audit,
      s.plaidItems,
    ];
  return Promise.all(tables.map((t) => db.select().from(t)));
};
describe("backup restore", () => {
  it("round-trips: export, replace into a fresh user, export again equals the original", async () => {
    await seedLedger();
    const original = await exportBackup();
    expect(original.transactions).toHaveLength(5);
    as("w");
    const response = await req("/restore", "POST", {
      mode: "replace",
      backup: original,
    });
    expect(response.status).toBe(200);
    const result = (await response.json()) as {
      inserted: Record<string, number>;
      reconnect: unknown[];
    };
    expect(result.inserted).toMatchObject({
      accounts: 2,
      transactions: 5,
      rules: 1,
      budgets: 1,
      people: 1,
      participants: 1,
      refundLinks: 1,
      goals: 1,
      preferences: 1,
      snapshots: 1,
      imports: 1,
    });
    expect(result.reconnect).toEqual([
      { name: "Plaid Checking", institution: "Plaid Bank" },
    ]);
    const restored = await exportBackup();
    expect(canonical(restored)).toEqual(canonical(original));
    // Fresh ids everywhere, all owned by the session user, no bank link.
    const db = database(env.DB);
    const mine = await db
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.userId, "w"));
    expect(mine).toHaveLength(5);
    const originalIds = new Set(original.transactions.map((t) => t.id));
    expect(mine.some((t) => originalIds.has(t.id))).toBe(false);
    const accounts = await db
      .select()
      .from(s.accounts)
      .where(eq(s.accounts.userId, "w"));
    expect(accounts.every((a) => !a.plaidItemId && !a.plaidAccountId)).toBe(
      true,
    );
    expect(
      await db.select().from(s.plaidItems).where(eq(s.plaidItems.userId, "w")),
    ).toHaveLength(0);
    const [entry] = await db
      .select()
      .from(s.audit)
      .where(eq(s.audit.userId, "w"));
    expect(entry.action).toBe("backup.restored");
    expect(entry.details).toMatchObject({ mode: "replace" });
    const snaps = await db
      .select()
      .from(s.snapshots)
      .where(eq(s.snapshots.userId, "w"));
    expect(snaps.every((x) => x.stale)).toBe(true);
    // The original user's ledger is untouched.
    as("u");
    expect(canonical(await exportBackup())).toEqual(canonical(original));
  });
  it("replace wipes ledger data but keeps bank connections and their accounts", async () => {
    await seedLedger();
    const backup = await exportBackup();
    // Shrink the backup to one manual account and one transaction.
    const small = {
      ...backup,
      accounts: backup.accounts.filter((a) => a.source === "manual"),
      transactions: backup.transactions
        .filter((t) => t.sourceType === "csv")
        .map((t) => ({ ...t, duplicateOf: null })),
      sources: [],
      participants: [],
      refundLinks: [],
      people: [],
      imports: [],
    };
    const response = await req("/restore", "POST", {
      mode: "replace",
      backup: small,
    });
    expect(response.status).toBe(200);
    expect(
      ((await response.json()) as { deleted: Record<string, number> }).deleted,
    ).toMatchObject({ accounts: 1, transactions: 5, rules: 1 });
    const db = database(env.DB);
    const accounts = await db
      .select()
      .from(s.accounts)
      .where(eq(s.accounts.userId, "u"));
    expect(accounts.map((a) => a.name).sort()).toEqual([
      "Everyday Card",
      "Plaid Checking",
    ]);
    expect(accounts.find((a) => a.name === "Plaid Checking")?.plaidItemId).toBe(
      "item",
    );
    const [item] = await db.select().from(s.plaidItems);
    expect(item.encryptedToken).toBe("ciphertext");
    expect(
      await db
        .select()
        .from(s.transactions)
        .where(eq(s.transactions.userId, "u")),
    ).toHaveLength(1);
  });
  it("merge skips what already exists, so merging twice changes nothing the second time", async () => {
    await seedLedger();
    const backup = await exportBackup();
    as("w");
    const first = (await (
      await req("/restore", "POST", { mode: "merge", backup })
    ).json()) as { inserted: Record<string, number> };
    expect(first.inserted.transactions).toBe(5);
    const afterFirst = await exportBackup();
    const second = (await (
      await req("/restore", "POST", { mode: "merge", backup })
    ).json()) as {
      inserted: Record<string, number>;
      skipped: Record<string, number>;
    };
    expect(Object.values(second.inserted).every((n) => n === 0)).toBe(true);
    expect(second.skipped).toMatchObject({
      accounts: 2,
      transactions: 5,
      sources: backup.sources.length,
      rules: 1,
      budgets: 1,
      people: 1,
      participants: 1,
      refundLinks: 1,
      goals: 1,
      preferences: 1,
      snapshots: 1,
      imports: 1,
    });
    expect(canonical(await exportBackup())).toEqual(canonical(afterFirst));
    // Restoring into the original owner is also a no-op.
    as("u");
    const onto = (await (
      await req("/restore", "POST", { mode: "merge", backup })
    ).json()) as { inserted: Record<string, number> };
    expect(onto.inserted.transactions).toBe(0);
  });
  it("merge recognizes a hand-entered row by content even with a different source id, keeping same-day twins", async () => {
    await seedLedger();
    const backup = await exportBackup();
    as("w");
    await req("/accounts", "POST", {
      name: "Everyday Card",
      institution: "Test Bank",
      type: "credit",
      mask: "1111",
    });
    const db = database(env.DB);
    const [card] = await db
      .select()
      .from(s.accounts)
      .where(eq(s.accounts.userId, "w"));
    // One of the two identical coffees already exists here, entered by hand.
    await ingest(
      db,
      "w",
      transactionInput.parse({
        accountId: card.id,
        date: "2026-03-01",
        description: "Coffee Shop",
        amountCents: 450,
      }),
    );
    const result = (await (
      await req("/restore", "POST", { mode: "merge", backup })
    ).json()) as {
      inserted: Record<string, number>;
      skipped: Record<string, number>;
    };
    expect(result.skipped.accounts).toBe(1);
    expect(result.skipped.transactions).toBe(1);
    expect(result.inserted.transactions).toBe(4);
    const coffees = await db
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.amountCents, 450));
    expect(coffees.filter((t) => t.userId === "w")).toHaveLength(2);
  });
  it("previews counts, date range and conflicts without writing", async () => {
    await seedLedger();
    const backup = await exportBackup();
    const before = await ledgerState();
    const response = await req("/restore/preview", "POST", { backup });
    expect(response.status).toBe(200);
    const preview = (await response.json()) as Record<string, never>;
    expect(preview).toMatchObject({
      valid: true,
      version: 1,
      dateRange: { from: "2026-03-01", to: "2026-03-04" },
      counts: { accounts: 2, transactions: 5, rules: 1 },
      existing: { accounts: 2, transactions: 5 },
      merge: {
        inserted: { transactions: 0 },
        skipped: { transactions: 5, accounts: 2 },
      },
      replace: {
        deleted: { transactions: 5, accounts: 1 },
        // The bank account survives a replace and absorbs its own history.
        inserted: { transactions: 5, accounts: 1 },
      },
      reconnect: [],
    });
    // Preview is a POST, but it never writes.
    expect(await ledgerState()).toEqual(before);
  });
  it("previews the banks to reconnect for merge as well as replace", async () => {
    await seedLedger();
    const backup = await exportBackup();
    as("w");
    const preview = (await (
      await req("/restore/preview", "POST", { backup })
    ).json()) as Record<string, { reconnect: unknown[] }>;
    const bank = [{ name: "Plaid Checking", institution: "Plaid Bank" }];
    expect(preview.merge.reconnect).toEqual(bank);
    expect(preview.replace.reconnect).toEqual(bank);
  });
  it("reconnecting a restored bank reuses its account and does not count history twice", async () => {
    const plaidEnv = {
      ...env,
      PLAID_CLIENT_ID: "fixture-client",
      PLAID_SECRET: "fixture-secret",
    } as Env;
    const feed = (accountId: string, ids: string[]) =>
      new PlaidProvider(plaidEnv, (async (url: RequestInfo | URL) =>
        Response.json(
          String(url).endsWith("/accounts/get")
            ? {
                accounts: [
                  {
                    account_id: accountId,
                    name: "Card",
                    type: "credit",
                    mask: "1234",
                    balances: { iso_currency_code: "USD" },
                  },
                ],
              }
            : {
                added: ids.map((id) => ({
                  transaction_id: id,
                  account_id: accountId,
                  pending_transaction_id: null,
                  date: "2026-09-18",
                  name: "PATEL BROS 1234",
                  merchant_name: "Patel Brothers",
                  amount: 10,
                  iso_currency_code: "USD",
                  pending: false,
                  personal_finance_category: {
                    primary: "FOOD_AND_DRINK",
                    detailed: "FOOD_AND_DRINK_GROCERIES",
                    confidence_level: "HIGH",
                  },
                })),
                modified: [],
                removed: [],
                next_cursor: "c",
                has_more: false,
              },
        )) as typeof fetch);
    const db = database(env.DB),
      item = async (id: string, userId: string) =>
        db.insert(s.plaidItems).values({
          id,
          userId,
          providerId: "remote-" + id,
          encryptedToken: await encryptToken(
            "access",
            env.TOKEN_ENCRYPTION_KEY,
            userId,
          ),
          institution: "Test bank",
          createdAt: "",
        });
    // User u has two identical purchases from a connected bank, then restores them as user w.
    await item("item-u", "u");
    await syncItem(plaidEnv, "u", "item-u", feed("acct-u", ["a1", "a2"]));
    const backup = await exportBackup();
    as("w");
    const restored = (await (
      await req("/restore", "POST", { mode: "replace", backup })
    ).json()) as { reconnect: unknown[] };
    expect(restored.reconnect).toEqual([
      { name: "Card", institution: "Test bank" },
    ]);
    // Reconnecting issues new provider ids: two match the restored rows, the third is new.
    await item("item-w", "w");
    const again = feed("acct-w", ["b1", "b2", "b3"]);
    await syncItem(plaidEnv, "w", "item-w", again);
    await syncItem(plaidEnv, "w", "item-w", again);
    const accounts = await db
      .select()
      .from(s.accounts)
      .where(eq(s.accounts.userId, "w"));
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      plaidItemId: "item-w",
      plaidAccountId: "acct-w",
      active: true,
    });
    const rows = await db
      .select()
      .from(s.transactions)
      .where(eq(s.transactions.userId, "w"));
    expect(rows.map((r) => r.sourceId).sort()).toEqual(["b1", "b2", "b3"]);
    const provenance = await db
      .select()
      .from(s.sources)
      .where(eq(s.sources.userId, "w"));
    expect(provenance.filter((p) => p.sourceId.startsWith("b"))).toHaveLength(
      3,
    );
  });
  it("accepts a multipart upload", async () => {
    await seedLedger();
    const backup = await exportBackup();
    as("w");
    const form = new FormData();
    form.set(
      "file",
      new File([JSON.stringify(backup)], "spendlens-backup.json", {
        type: "application/json",
      }),
    );
    form.set("mode", "merge");
    const response = await app.request(
      "http://localhost:5173/api/restore",
      {
        method: "POST",
        headers: { Origin: "http://localhost:5173" },
        body: form,
      },
      env,
    );
    expect(response.status).toBe(200);
    expect(
      ((await response.json()) as { inserted: Record<string, number> }).inserted
        .transactions,
    ).toBe(5);
  });
  it("rejects corrupt, foreign and tampered files and changes nothing", async () => {
    await seedLedger();
    const backup = await exportBackup();
    const before = await ledgerState();
    const tx0 = backup.transactions[0];
    const cases: [unknown, RegExp][] = [
      ["{not json", /not valid JSON/],
      [{ format: "other", version: 1 }, /not a SpendLens backup/],
      [{ ...backup, version: 2 }, /version 2/],
      [
        {
          ...backup,
          transactions: [{ ...tx0, amountCents: "12.00" }],
        },
        /missing or invalid/,
      ],
      [
        { ...backup, transactions: [{ ...tx0, accountId: "nowhere" }] },
        /don't fit together/,
      ],
      [
        {
          ...backup,
          participants: [{ ...backup.participants[0], personId: "ghost" }],
        },
        /don't fit together/,
      ],
      [
        { ...backup, accounts: [{ ...backup.accounts[0], plaidItemId: "x" }] },
        /missing or invalid/,
      ],
      [
        {
          ...backup,
          plaidItems: [{ accessToken: "access-sandbox-123" }],
        },
        /bank tokens/,
      ],
      [
        { ...backup, transactions: [{ ...tx0, notes: "access-sandbox-abc" }] },
        /bank tokens/,
      ],
    ];
    for (const [file, message] of cases) {
      const body =
        typeof file === "string"
          ? `{"mode":"replace","backup":${file}}`
          : { mode: "replace", backup: file };
      for (const path of ["/restore", "/restore/preview"]) {
        const response = await req(path, "POST", body);
        expect(response.status, String(message)).toBe(400);
        expect(((await response.json()) as { error: string }).error).toMatch(
          message,
        );
      }
    }
    // Prototype pollution: the key is refused before any object is built.
    const polluted = await req(
      "/restore",
      "POST",
      `{"mode":"merge","backup":{"format":"spendlens","version":1,"__proto__":{"admin":true}}}`,
    );
    expect(polluted.status).toBe(400);
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
    // Rejected files count against the hourly restore allowance, so use another user.
    as("v");
    const badMode = await req("/restore", "POST", { mode: "wipe", backup });
    expect(badMode.status).toBe(400);
    expect(await badMode.json()).toMatchObject({
      error: 'Choose "replace" or "merge".',
    });
    expect(await ledgerState()).toEqual(before);
  });
  it("never trusts user ids in the file", async () => {
    await seedLedger();
    const backup = await exportBackup();
    const forged = {
      ...backup,
      transactions: backup.transactions.map((t) => ({ ...t, userId: "v" })),
      accounts: backup.accounts.map((a) => ({ ...a, userId: "v" })),
    };
    as("w");
    expect(
      (await req("/restore", "POST", { mode: "merge", backup: forged })).status,
    ).toBe(200);
    const db = database(env.DB);
    expect(
      await db
        .select()
        .from(s.transactions)
        .where(eq(s.transactions.userId, "v")),
    ).toHaveLength(0);
    expect(
      await db
        .select()
        .from(s.transactions)
        .where(eq(s.transactions.userId, "w")),
    ).toHaveLength(5);
  });
  it("is atomic: a failure inside the batch leaves the ledger exactly as it was", async () => {
    await seedLedger();
    const backup = await exportBackup();
    const before = await ledgerState();
    const binding = fixture.binding as unknown as {
      batch: (statements: unknown[]) => Promise<unknown>;
      prepare: (query: string) => unknown;
    };
    const original = binding.batch;
    // Fail after every restore statement has run (the last write is the cache invalidation).
    binding.batch = (statements) =>
      original([
        ...statements,
        binding.prepare("INSERT INTO accounts (id) VALUES (NULL)"),
      ]);
    const response = await req("/restore", "POST", { mode: "replace", backup });
    binding.batch = original;
    expect(response.status).toBe(500);
    expect(await ledgerState()).toEqual(before);
  });
  it("rate-limits restores and enforces the size limit", async () => {
    const empty = { format: "spendlens", version: 1 };
    as("w");
    for (let i = 0; i < 10; i++)
      expect(
        (await req("/restore", "POST", { mode: "merge", backup: empty }))
          .status,
      ).toBe(200);
    expect(
      (await req("/restore", "POST", { mode: "merge", backup: empty })).status,
    ).toBe(429);
    const huge = JSON.stringify({
      mode: "merge",
      backup: { ...empty, padding: "x".repeat(10 * 1024 * 1024 + 70_000) },
    });
    expect((await req("/restore/preview", "POST", huge)).status).toBe(413);
  });
  it("requires an allowed origin like every other write", async () => {
    const response = await app.request(
      "http://localhost:5173/api/restore",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://evil.example",
        },
        body: JSON.stringify({ mode: "merge", backup: {} }),
      },
      { ...env, INTERNAL_USER: undefined } as unknown as Env,
    );
    expect(response.status).toBe(403);
  });
});
describe("backup restore at scale", () => {
  type Captured = { query: string; args: unknown[] };
  const capture = () => {
    const binding = fixture.binding as unknown as {
      batch: (statements: Captured[]) => Promise<unknown>;
    };
    const original = binding.batch.bind(binding),
      batches: Captured[][] = [];
    binding.batch = (statements) => {
      batches.push(statements);
      return original(statements);
    };
    return batches;
  };
  it(`restores ${RESTORE_MAX_TRANSACTIONS.toLocaleString("en-US")} transactions in one batch whose every statement fits D1's limits`, async () => {
    const batches = capture();
    const response = await req("/restore", "POST", {
      mode: "replace",
      backup: fakeBackup(RESTORE_MAX_TRANSACTIONS),
    });
    expect(response.status).toBe(200);
    const restore = batches.at(-1)!;
    expect(batches).toHaveLength(1);
    for (const statement of restore) {
      expect(statement.args.length).toBeLessThanOrEqual(D1_MAX_PARAMS);
      expect(new TextEncoder().encode(statement.query).length).toBeLessThan(
        D1_MAX_SQL_BYTES,
      );
    }
    // Multi-row inserts packed up to the parameter limit (one value per column per row).
    const statements = (table: SQLiteTable) =>
      restore.filter((x) =>
        x.query.startsWith(`insert into "${getTableName(table)}"`),
      ).length;
    const packed = (table: SQLiteTable) =>
      Math.ceil(
        RESTORE_MAX_TRANSACTIONS /
          Math.floor(
            D1_MAX_PARAMS / Object.keys(getTableColumns(table)).length,
          ),
      );
    expect(statements(s.transactions)).toBe(packed(s.transactions));
    expect(statements(s.sources)).toBe(packed(s.sources));
    expect(packed(s.transactions)).toBeLessThanOrEqual(
      RESTORE_MAX_TRANSACTIONS / 3,
    );
    const [{ n }] = (await fixture.sqlite
      .prepare("SELECT count(*) AS n FROM transactions WHERE user_id = 'u'")
      .all()) as { n: number }[];
    expect(n).toBe(RESTORE_MAX_TRANSACTIONS);
  });
  it("refuses a larger backup with a clear message before writing anything", async () => {
    await seedLedger();
    const before = await ledgerState();
    const backup = fakeBackup(RESTORE_MAX_TRANSACTIONS + 1);
    for (const [path, body] of [
      ["/restore/preview", { backup }],
      ["/restore", { mode: "replace", backup }],
    ] as const) {
      const response = await req(path, "POST", body);
      expect(response.status).toBe(413);
      expect(((await response.json()) as { error: string }).error).toMatch(
        /more than 12,000 transactions/,
      );
    }
    expect(await ledgerState()).toEqual(before);
  });
  it("counts sources, shares and other records toward the limit", async () => {
    // Fewer transactions, but three provenance records each: more data than the limit allows.
    const response = await req("/restore/preview", "POST", {
      backup: fakeBackup(Math.ceil(RESTORE_MAX_TRANSACTIONS * 0.8), 3),
    });
    expect(response.status).toBe(413);
  });
  it("refuses a record larger than a D1 row can hold", async () => {
    const backup: Record<string, unknown> = fakeBackup(1);
    backup.snapshots = [
      {
        id: "snap",
        month: "2026-01",
        facts: { blob: "x".repeat(1_100_000) },
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ];
    const response = await req("/restore", "POST", {
      mode: "merge",
      backup,
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as {
      details: { path: string; message: string }[];
    };
    expect(body.details).toContainEqual({
      path: "snapshots.0.facts",
      message: "Larger than 1 MB",
    });
  });
});
