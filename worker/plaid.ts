import { z } from "zod";
import { decodeProtectedHeader, importJWK, jwtVerify } from "jose";
import { and, eq, sql } from "drizzle-orm";
import type { Env } from "./env";
import {
  database,
  ingest,
  newId,
  now,
  batch,
  auditOp,
  removePlaidRows,
  ingestionContext,
  flushIngestion,
  invalidateOp,
} from "./store";
import * as s from "./schema";
import { encryptToken, decryptToken } from "./crypto";
import { sha256, redact } from "../shared/imports";
import { cents } from "../shared/money";
import { transactionInput } from "../shared/types";
import { fromPlaid, plaidType } from "../shared/categories";
const LEGACY = "legacy:";
const plaidAccount = z.object({
  account_id: z.string(),
  name: z.string(),
  official_name: z.string().nullable().optional(),
  type: z.string(),
  subtype: z.string().nullable().optional(),
  mask: z.string().nullable(),
  balances: z.object({ iso_currency_code: z.string().nullable() }),
});
const plaidTransaction = z.object({
  transaction_id: z.string(),
  account_id: z.string(),
  pending_transaction_id: z.string().nullable(),
  date: z.string(),
  authorized_date: z.string().nullable().optional(),
  name: z.string(),
  merchant_name: z.string().nullable(),
  // Plaid's merchant identity: stable across name variants. Absent or null for many rows.
  merchant_entity_id: z.string().nullable().optional(),
  amount: z.number().finite(),
  iso_currency_code: z.string().nullable(),
  pending: z.boolean(),
  personal_finance_category: z
    .object({
      primary: z.string(),
      detailed: z.string(),
      confidence_level: z.string().nullable().optional(),
    })
    .nullable()
    .optional(),
});
export const syncPageSchema = z.object({
  added: z.array(plaidTransaction),
  modified: z.array(plaidTransaction),
  removed: z.array(z.object({ transaction_id: z.string() })),
  next_cursor: z.string(),
  has_more: z.boolean(),
  accounts: z.array(plaidAccount).optional(),
});
type SyncPage = z.infer<typeof syncPageSchema>;
export class ProviderError extends Error {
  constructor(public code: string) {
    super(code);
  }
}
export interface AccountDataProvider {
  createConnectionSession(
    userId: string,
    accessToken?: string,
  ): Promise<{ link_token: string }>;
  exchangeConnectionToken(
    token: string,
  ): Promise<{ access_token: string; item_id: string }>;
  syncTransactions(
    token: string,
    cursor: string | null,
  ): Promise<{
    added: SyncPage["added"];
    modified: SyncPage["modified"];
    removed: SyncPage["removed"];
    cursor: string;
  }>;
  getAccounts(token: string): Promise<z.infer<typeof plaidAccount>[]>;
  refreshConnection(token: string): Promise<void>;
  disconnectConnection(token: string): Promise<void>;
  handleWebhook(body: string, jwt: string): Promise<void>;
}
export class PlaidProvider implements AccountDataProvider {
  constructor(
    private env: Env,
    // Calling the global fetch as a method throws "Illegal invocation" on Workers.
    private transport: typeof fetch = (input, init) => fetch(input, init),
  ) {}
  async request(
    path: string,
    payload: Record<string, unknown>,
  ): Promise<unknown> {
    if (!this.env.PLAID_CLIENT_ID || !this.env.PLAID_SECRET)
      throw new ProviderError("PLAID_NOT_CONFIGURED");
    // Trial real-account access uses production. Deprecated development is intentionally not offered.
    if (!["sandbox", "production"].includes(this.env.PLAID_ENV))
      throw new ProviderError("INVALID_PLAID_ENV");
    const response = await this.transport(
      `https://${this.env.PLAID_ENV}.plaid.com${path}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Plaid-Version": "2020-09-14",
        },
        body: JSON.stringify({
          client_id: this.env.PLAID_CLIENT_ID,
          secret: this.env.PLAID_SECRET,
          ...payload,
        }),
        signal: AbortSignal.timeout(15000),
      },
    );
    const json: unknown = await response.json();
    if (!response.ok)
      throw new ProviderError(
        z.object({ error_code: z.string() }).safeParse(json).data?.error_code ??
          "PLAID_UNAVAILABLE",
      );
    return json;
  }
  async createConnectionSession(userId: string, accessToken?: string) {
    return z.object({ link_token: z.string() }).parse(
      await this.request("/link/token/create", {
        user: { client_user_id: userId },
        client_name: "SpendLens",
        country_codes: ["US"],
        language: "en",
        ...(accessToken
          ? { access_token: accessToken }
          : { products: ["transactions"] }),
        ...(this.env.PLAID_WEBHOOK_URL
          ? { webhook: this.env.PLAID_WEBHOOK_URL }
          : {}),
      }),
    );
  }
  async exchangeConnectionToken(token: string) {
    return z.object({ access_token: z.string(), item_id: z.string() }).parse(
      await this.request("/item/public_token/exchange", {
        public_token: token,
      }),
    );
  }
  async getAccounts(token: string) {
    return z
      .object({ accounts: z.array(plaidAccount) })
      .parse(await this.request("/accounts/get", { access_token: token }))
      .accounts;
  }
  async getItem(token: string) {
    return z
      .object({
        item: z.object({
          institution_id: z.string().nullable(),
          consent_expiration_time: z.string().nullable().optional(),
        }),
      })
      .parse(await this.request("/item/get", { access_token: token })).item;
  }
  async syncTransactions(token: string, initialCursor: string | null) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const added: SyncPage["added"] = [],
        modified: SyncPage["modified"] = [],
        removed: SyncPage["removed"] = [];
      let cursor = initialCursor;
      try {
        for (let page = 0; page < 200; page++) {
          const response = syncPageSchema.parse(
            await this.request("/transactions/sync", {
              access_token: token,
              ...(cursor ? { cursor } : {}),
              count: 500,
              // Pin the category taxonomy that shared/categories.ts maps.
              options: { personal_finance_category_version: "v2" },
            }),
          );
          added.push(...response.added);
          modified.push(...response.modified);
          removed.push(...response.removed);
          cursor = response.next_cursor;
          if (!response.has_more) return { added, modified, removed, cursor };
        }
        throw new ProviderError("SYNC_PAGE_LIMIT");
      } catch (e) {
        if (
          e instanceof ProviderError &&
          e.code === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" &&
          attempt < 2
        )
          continue;
        throw e;
      }
    }
    throw new ProviderError("SYNC_RETRY_LIMIT");
  }
  async refreshConnection(token: string) {
    await this.request("/transactions/refresh", { access_token: token });
  }
  async disconnectConnection(token: string) {
    await this.request("/item/remove", { access_token: token });
  }
  async handleWebhook(body: string, jwt: string) {
    const header = decodeProtectedHeader(jwt);
    if (header.alg !== "ES256" || !header.kid)
      throw new ProviderError("INVALID_WEBHOOK");
    const keyResponse = z
      .object({
        key: z.object({
          alg: z.literal("ES256"),
          crv: z.literal("P-256"),
          kty: z.literal("EC"),
          x: z.string(),
          y: z.string(),
          expired_at: z.number().nullable().optional(),
        }),
      })
      .parse(
        await this.request("/webhook_verification_key/get", {
          key_id: header.kid,
        }),
      );
    if (
      keyResponse.key.expired_at &&
      keyResponse.key.expired_at < Date.now() / 1000
    )
      throw new ProviderError("EXPIRED_WEBHOOK_KEY");
    const key = await importJWK(keyResponse.key, "ES256");
    const { payload } = await jwtVerify(jwt, key, {
      algorithms: ["ES256"],
      maxTokenAge: "5 minutes",
      clockTolerance: 5,
    });
    if (
      typeof payload.iat !== "number" ||
      payload.iat > Date.now() / 1000 + 5 ||
      payload.request_body_sha256 !== (await sha256(body))
    )
      throw new ProviderError("INVALID_WEBHOOK");
  }
}
export async function syncItem(
  env: Env,
  userId: string,
  itemId: string,
  provider = new PlaidProvider(env),
) {
  const db = database(env.DB),
    item = await db
      .select()
      .from(s.plaidItems)
      .where(and(eq(s.plaidItems.id, itemId), eq(s.plaidItems.userId, userId)))
      .get();
  if (!item?.encryptedToken) throw new ProviderError("ITEM_NOT_CONNECTED");
  try {
    const token = await decryptToken(
      item.encryptedToken,
      env.TOKEN_ENCRYPTION_KEY,
      userId,
    );
    const providerAccounts = await provider.getAccounts(token);
    const known = await db
        .select()
        .from(s.accounts)
        .where(eq(s.accounts.userId, userId)),
      disconnected = new Set(
        (
          await db
            .select({ id: s.plaidItems.id })
            .from(s.plaidItems)
            .where(
              and(
                eq(s.plaidItems.userId, userId),
                eq(s.plaidItems.status, "disconnected"),
              ),
            )
        ).map((i) => i.id),
      );
    for (const a of providerAccounts) {
      if (a.balances.iso_currency_code !== "USD") continue;
      // Reconnecting a bank issues new provider IDs. Reuse the kept account so its history is not
      // counted twice: one kept from a disconnected connection, or one a backup restore brought back
      // as a plain bank account (no connection; restores never carry provider links).
      const previous = known.filter(
        (k) =>
          k.source === "plaid" &&
          ((!k.active && !!k.plaidItemId && disconnected.has(k.plaidItemId)) ||
            (!k.plaidItemId && !k.plaidAccountId)) &&
          !!a.mask &&
          k.mask === a.mask &&
          k.type === a.type &&
          k.institution === item.institution,
      );
      if (
        !known.some((k) => k.plaidAccountId === a.account_id) &&
        previous.length === 1
      ) {
        const old = previous[0],
          inAccount = sql`(select id from transactions where account_id = ${old.id} and user_id = ${userId})`;
        await batch(db, [
          db
            .update(s.sources)
            .set({ sourceId: sql`${LEGACY} || ${s.sources.sourceId}` })
            .where(
              and(
                eq(s.sources.userId, userId),
                eq(s.sources.sourceType, "plaid"),
                sql`${s.sources.transactionId} in ${inAccount}`,
                sql`${s.sources.sourceId} not like ${LEGACY + "%"}`,
              ),
            ),
          db
            .update(s.transactions)
            .set({ sourceId: sql`${LEGACY} || ${s.transactions.sourceId}` })
            .where(
              and(
                eq(s.transactions.userId, userId),
                eq(s.transactions.accountId, old.id),
                eq(s.transactions.sourceType, "plaid"),
                sql`${s.transactions.sourceId} not like ${LEGACY + "%"}`,
              ),
            ),
          db
            .update(s.accounts)
            .set({
              plaidItemId: item.id,
              plaidAccountId: a.account_id,
              name: a.name,
              active: true,
            })
            .where(eq(s.accounts.id, old.id)),
        ]);
        old.active = true;
        continue;
      }
      await db
        .insert(s.accounts)
        .values({
          id: newId(),
          userId,
          plaidItemId: item.id,
          plaidAccountId: a.account_id,
          name: a.name,
          institution: item.institution,
          type: a.type,
          mask: a.mask,
          currency: "USD",
          source: "plaid",
          createdAt: now(),
        })
        .onConflictDoUpdate({
          target: s.accounts.plaidAccountId,
          set: { active: true },
        });
    }
    const accounts = await db
      .select()
      .from(s.accounts)
      .where(
        and(eq(s.accounts.userId, userId), eq(s.accounts.plaidItemId, item.id)),
      );
    for (const a of accounts)
      if (!providerAccounts.some((pa) => pa.account_id === a.plaidAccountId))
        await db
          .update(s.accounts)
          .set({ active: false })
          .where(eq(s.accounts.id, a.id));
    const changes = await provider.syncTransactions(token, item.cursor);
    const context = await ingestionContext(db, userId);
    const legacyClaimed = new Set<string>();
    for (const t of [...changes.added, ...changes.modified]) {
      const account = accounts.find((a) => a.plaidAccountId === t.account_id);
      if (!account || t.iso_currency_code !== "USD") continue;
      // A row kept from the previous connection is the same purchase under an old provider ID.
      const legacy =
        t.pending_transaction_id ||
        context.sources.some(
          (p) => p.sourceType === "plaid" && p.sourceId === t.transaction_id,
        )
          ? undefined
          : context.transactions.find(
              (x) =>
                x.accountId === account.id &&
                x.sourceType === "plaid" &&
                !!x.sourceId?.startsWith(LEGACY) &&
                !legacyClaimed.has(x.id) &&
                !x.removed &&
                !x.duplicateOf &&
                x.date === t.date &&
                x.pending === t.pending &&
                x.amountCents === Math.abs(cents(String(t.amount))) &&
                x.direction === (t.amount < 0 ? "credit" : "debit") &&
                x.description === redact(t.name),
            );
      if (legacy) legacyClaimed.add(legacy.id);
      await ingest(
        db,
        userId,
        transactionInput.parse({
          accountId: account.id,
          date: t.date,
          postedDate: t.pending ? null : t.date,
          description: t.name,
          merchant: t.merchant_name ?? undefined,
          merchantEntityId: t.merchant_entity_id || undefined,
          amountCents: Math.abs(cents(String(t.amount))),
          direction: t.amount < 0 ? "credit" : "debit",
          type: plaidType(t.personal_finance_category),
          bankCategory: fromPlaid(t.personal_finance_category),
          pending: t.pending,
          sourceType: "plaid",
          sourceId: t.transaction_id,
          confidence: 1,
        }),
        {
          pendingId: t.pending_transaction_id ?? legacy?.sourceId ?? undefined,
          context,
        },
      );
    }
    await flushIngestion(db, context);
    await removePlaidRows(
      db,
      userId,
      changes.removed.map((r) => r.transaction_id),
    );
    // Cursor only advances after every idempotent ledger mutation succeeds.
    await batch(db, [
      invalidateOp(db, userId),
      db
        .update(s.plaidItems)
        .set({
          cursor: changes.cursor,
          lastSync: now(),
          lastSuccess: now(),
          syncError: null,
          status: "connected",
        })
        .where(eq(s.plaidItems.id, item.id)),
      auditOp(db, userId, "plaid.synced", item.id, {
        added: changes.added.length,
        modified: changes.modified.length,
        removed: changes.removed.length,
      }),
    ]);
    return {
      added: changes.added.length,
      modified: changes.modified.length,
      removed: changes.removed.length,
    };
  } catch (e) {
    const code = e instanceof ProviderError ? e.code : "SYNC_FAILED";
    await db
      .update(s.plaidItems)
      .set({
        lastSync: now(),
        syncError: code,
        status: [
          "ITEM_LOGIN_REQUIRED",
          "INVALID_ACCESS_TOKEN",
          "ITEM_NOT_FOUND",
        ].includes(code)
          ? "reconnect"
          : "error",
      })
      .where(eq(s.plaidItems.id, item.id));
    throw e;
  }
}
export async function connectItem(
  env: Env,
  userId: string,
  publicToken: string,
  institution: string,
) {
  const provider = new PlaidProvider(env),
    exchanged = await provider.exchangeConnectionToken(publicToken),
    db = database(env.DB);
  const existing = await db
    .select()
    .from(s.plaidItems)
    .where(eq(s.plaidItems.providerId, exchanged.item_id))
    .get();
  if (existing && existing.userId !== userId)
    throw new ProviderError("ITEM_ALREADY_CONNECTED");
  const id = existing?.id ?? newId(),
    encryptedToken = await encryptToken(
      exchanged.access_token,
      env.TOKEN_ENCRYPTION_KEY,
      userId,
    );
  await db
    .insert(s.plaidItems)
    .values({
      id,
      userId,
      providerId: exchanged.item_id,
      encryptedToken,
      institution,
      createdAt: now(),
    })
    .onConflictDoUpdate({
      target: s.plaidItems.providerId,
      set: { encryptedToken, status: "connected", syncError: null },
    });
  await db
    .insert(s.preferences)
    .values({ userId, onboarded: true })
    .onConflictDoUpdate({
      target: s.preferences.userId,
      set: { onboarded: true },
    });
  await syncItem(env, userId, id, provider);
  return { id };
}
