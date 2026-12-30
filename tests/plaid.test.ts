import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import { PlaidProvider, syncItem } from "../worker/plaid";
import type { Env } from "../worker/env";
import { sha256 } from "../shared/imports";
import { testDatabase } from "./d1";
import { database } from "../worker/store";
import * as s from "../worker/schema";
import { encryptToken } from "../worker/crypto";
import { eq } from "drizzle-orm";
import { readFileSync } from "node:fs";
const envBase = {
  PLAID_ENV: "sandbox",
  PLAID_CLIENT_ID: "fixture-client",
  PLAID_SECRET: "fixture-secret",
  TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 2).toString("base64"),
} as Env;
const response = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
const transaction = (
  id: string,
  amount = 10,
  pending = false,
  pendingId: string | null = null,
) => ({
  transaction_id: id,
  account_id: "plaid-account",
  pending_transaction_id: pendingId,
  date: "2026-09-18",
  name: "PATEL BROS 1234",
  merchant_name: "Patel Brothers",
  amount,
  iso_currency_code: "USD",
  pending,
  personal_finance_category: {
    primary: "FOOD_AND_DRINK",
    detailed: "FOOD_AND_DRINK_GROCERIES",
    confidence_level: "HIGH",
  },
});
const account = {
  account_id: "plaid-account",
  name: "Card",
  type: "credit",
  mask: "1234",
  balances: { iso_currency_code: "USD" },
};
describe("Plaid pagination and authenticated webhooks", () => {
  it("restarts the entire pagination series from its initial cursor after mutation", async () => {
    const cursors: unknown[] = [];
    let call = 0;
    const transport = async (_url: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      cursors.push(body.cursor);
      call++;
      if (call === 1)
        return response({
          added: [transaction("discarded")],
          modified: [],
          removed: [],
          next_cursor: "page-2",
          has_more: true,
        });
      if (call === 2)
        return response(
          { error_code: "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" },
          400,
        );
      return response({
        added: [transaction("good")],
        modified: [],
        removed: [],
        next_cursor: "final",
        has_more: false,
      });
    };
    const result = await new PlaidProvider(
      envBase,
      transport as typeof fetch,
    ).syncTransactions("access", "original");
    expect(cursors).toEqual(["original", "page-2", "original"]);
    expect(result.added.map((t) => t.transaction_id)).toEqual(["good"]);
    expect(result.cursor).toBe("final");
  });
  it("verifies ES256 signatures, recent issuance and exact raw body hashes", async () => {
    const { privateKey, publicKey } = await generateKeyPair("ES256"),
      jwk = await exportJWK(publicKey);
    const provider = new PlaidProvider(envBase, (async () =>
        response({
          key: { ...jwk, alg: "ES256", expired_at: null },
        })) as typeof fetch),
      body = '{"item_id":"item","webhook_code":"SYNC_UPDATES_AVAILABLE"}';
    const jwt = await new SignJWT({ request_body_sha256: await sha256(body) })
      .setProtectedHeader({ alg: "ES256", kid: "key" })
      .setIssuedAt()
      .sign(privateKey);
    await expect(provider.handleWebhook(body, jwt)).resolves.toBeUndefined();
    await expect(provider.handleWebhook(body + " ", jwt)).rejects.toThrow();
    const old = await new SignJWT({ request_body_sha256: await sha256(body) })
      .setProtectedHeader({ alg: "ES256", kid: "key" })
      .setIssuedAt(Math.floor(Date.now() / 1000) - 400)
      .sign(privateKey);
    await expect(provider.handleWebhook(body, old)).rejects.toThrow();
  });
});
describe("Plaid synchronization against SQLite", () => {
  let fixture: ReturnType<typeof testDatabase>;
  let env: Env;
  beforeEach(async () => {
    fixture = testDatabase();
    env = { ...envBase, DB: fixture.binding };
    const db = database(env.DB);
    await db.insert(s.user).values({
      id: "user",
      name: "Alex",
      email: "sync@example.test",
      emailVerified: false,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    await db.insert(s.plaidItems).values({
      id: "item",
      userId: "user",
      providerId: "remote-item",
      encryptedToken: await encryptToken(
        "access",
        env.TOKEN_ENCRYPTION_KEY,
        "user",
      ),
      institution: "Test bank",
      createdAt: "",
    });
  });
  afterEach(() => fixture.close());
  it("adds, modifies, replaces pending, removes, and advances the cursor", async () => {
    let step = 0;
    const provider = new PlaidProvider(env, (async (url) => {
      if (String(url).endsWith("/accounts/get"))
        return response({ accounts: [account] });
      step++;
      return response({
        added:
          step === 1
            ? [transaction("pending", 10, true)]
            : step === 2
              ? [transaction("posted", 12, false, "pending")]
              : [],
        modified: step === 3 ? [transaction("posted", 14)] : [],
        removed:
          step === 2
            ? [{ transaction_id: "pending" }]
            : step === 4
              ? [{ transaction_id: "posted" }]
              : [],
        next_cursor: "cursor-" + step,
        has_more: false,
      });
    }) as typeof fetch);
    await syncItem(env, "user", "item", provider);
    let rows = await database(env.DB).select().from(s.transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].pending).toBe(true);
    // Plaid said groceries; the Patel Brothers keyword agrees within the food family.
    expect(rows[0].classificationSource).toBe("keyword");
    expect(rows[0].category).toBe("Groceries");
    expect(rows[0].bankCategory).toBe("FOOD_AND_DRINK_GROCERIES");
    await syncItem(env, "user", "item", provider);
    rows = await database(env.DB).select().from(s.transactions);
    expect(rows).toHaveLength(1);
    expect(rows[0].amountCents).toBe(1200);
    expect(rows[0].removed).toBe(false);
    await syncItem(env, "user", "item", provider);
    expect(
      (await database(env.DB).select().from(s.transactions))[0].amountCents,
    ).toBe(1400);
    await syncItem(env, "user", "item", provider);
    expect(
      (await database(env.DB).select().from(s.transactions))[0].removed,
    ).toBe(true);
    const item = await database(env.DB)
      .select()
      .from(s.plaidItems)
      .where(eq(s.plaidItems.id, "item"))
      .get();
    expect(item?.cursor).toBe("cursor-4");
  });
  it("stores Plaid's merchant identity from a Sandbox-shaped page, and backfills it on a modified row", async () => {
    const page = JSON.parse(
      readFileSync("tests/fixtures/plaid-sandbox-sync.json", "utf8"),
    );
    // An older row synced before the column existed: same Plaid id, no entity yet.
    const legacy = { ...transaction("old-row"), merchant_entity_id: undefined };
    let step = 0;
    const provider = new PlaidProvider(env, (async (url) => {
      if (String(url).endsWith("/accounts/get"))
        return response({ accounts: [{ ...account, type: "depository" }] });
      step++;
      if (step === 1)
        return response({ ...page, added: [...page.added, legacy] });
      return response({
        added: [],
        modified: [
          { ...legacy, merchant_entity_id: "patel-entity", amount: 11 },
        ],
        removed: [],
        next_cursor: "sandbox-cursor-2",
        has_more: false,
      });
    }) as typeof fetch);
    await syncItem(env, "user", "item", provider);
    const db = database(env.DB);
    const byId = async () =>
      new Map(
        (await db.select().from(s.transactions)).map((r) => [r.sourceId, r]),
      );
    let rows = await byId();
    expect(rows.get("sbx-amzn-1")?.merchantEntityId).toBe(
      "Bk6sJ4m4gVWQ1YtZo2yYqGFgdLSfQHrxPqzC",
    );
    expect(rows.get("sbx-amzn-2")?.merchantEntityId).toBe(
      rows.get("sbx-amzn-1")?.merchantEntityId,
    );
    expect(rows.get("sbx-uber-1")?.merchantEntityId).toBe(
      rows.get("sbx-uber-2")?.merchantEntityId,
    );
    expect(rows.get("sbx-cd-1")?.merchantEntityId).toBeNull();
    expect(rows.get("old-row")?.merchantEntityId).toBeNull();
    // Plaid resends a modified row in full, so the identity arrives with it.
    await syncItem(env, "user", "item", provider);
    rows = await byId();
    expect(rows.get("old-row")?.merchantEntityId).toBe("patel-entity");
    expect(rows.get("old-row")?.amountCents).toBe(1100);
  });
  it("reuses kept history when a disconnected bank is connected again", async () => {
    const db = database(env.DB),
      feed = (accountId: string, ids: string[]) =>
        new PlaidProvider(env, (async (url) =>
          String(url).endsWith("/accounts/get")
            ? response({ accounts: [{ ...account, account_id: accountId }] })
            : response({
                added: ids.map((id) => ({
                  ...transaction(id),
                  account_id: accountId,
                })),
                modified: [],
                removed: [],
                next_cursor: "c",
                has_more: false,
              })) as typeof fetch);
    await syncItem(env, "user", "item", feed("plaid-account", ["a1", "a2"]));
    await db
      .update(s.transactions)
      .set({ notes: "kept note" })
      .where(eq(s.transactions.sourceId, "a1"));
    // Disconnect while keeping history, as the disconnect endpoint does.
    await db
      .update(s.plaidItems)
      .set({ encryptedToken: null, status: "disconnected", cursor: null });
    await db.update(s.accounts).set({ active: false });
    await db.insert(s.plaidItems).values({
      id: "item2",
      userId: "user",
      providerId: "remote-item-2",
      encryptedToken: await encryptToken(
        "access",
        env.TOKEN_ENCRYPTION_KEY,
        "user",
      ),
      institution: "Test bank",
      createdAt: "",
    });
    const again = feed("plaid-account-2", ["b1", "b2", "b3"]);
    await syncItem(env, "user", "item2", again);
    await syncItem(env, "user", "item2", again);
    const accounts = await db.select().from(s.accounts),
      rows = await db.select().from(s.transactions);
    expect(accounts).toHaveLength(1);
    expect(accounts[0].active).toBe(true);
    expect(accounts[0].plaidItemId).toBe("item2");
    // Two identical kept purchases match one-to-one; the third is new.
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.sourceId).sort()).toEqual(["b1", "b2", "b3"]);
    expect(rows.filter((r) => r.notes === "kept note")).toHaveLength(1);
  });
  it("does not advance a cursor when normalized financial data fails validation", async () => {
    const provider = new PlaidProvider(env, (async (url) =>
      String(url).endsWith("/accounts/get")
        ? response({ accounts: [account] })
        : response({
            added: [transaction("bad", 1.001)],
            modified: [],
            removed: [],
            next_cursor: "bad-cursor",
            has_more: false,
          })) as typeof fetch);
    await expect(syncItem(env, "user", "item", provider)).rejects.toThrow();
    const item = await database(env.DB)
      .select()
      .from(s.plaidItems)
      .where(eq(s.plaidItems.id, "item"))
      .get();
    expect(item?.cursor).toBeNull();
    expect(item?.syncError).toBe("SYNC_FAILED");
  });
});
describe("default Plaid transport", () => {
  it("calls the global fetch unbound, as Workers require", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = function (this: unknown) {
      if (this !== undefined && this !== globalThis)
        throw new TypeError("Illegal invocation");
      return Promise.resolve(response({ link_token: "link-sandbox-1" }));
    } as typeof fetch;
    try {
      await expect(
        new PlaidProvider(envBase).createConnectionSession("user"),
      ).resolves.toEqual({ link_token: "link-sandbox-1" });
    } finally {
      globalThis.fetch = original;
    }
  });
});
