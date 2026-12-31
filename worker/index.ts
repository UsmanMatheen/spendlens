import { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { bodyLimit } from "hono/body-limit";
import { and, eq, desc, gte, lte, or, sql, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Env } from "./env";
import { auth } from "./auth";
import * as s from "./schema";
import {
  database,
  ownAccount,
  ownTransaction,
  ledgerRows,
  ingest,
  batch,
  newId,
  now,
  auditOp,
  invalidateOp,
  linkRefund,
  refreshRefundShares,
  sourcesFor,
  rulePattern,
  pastRuleMatches,
  applyRuleToPast,
} from "./store";
import {
  transactionInput,
  splitSchema,
  categorySchema,
  typeSchema,
  monthSchema,
  centsSchema,
  dateSchema,
  sourceSchema,
  categories,
  spendingCategories,
  spendingCategorySchema,
} from "../shared/types";
import {
  analyze,
  shiftMonth,
  iso,
  monthDays,
  todayFor,
  merchantGroups,
} from "../shared/analytics";
import { learnRule, reconcileCreate, reconcileEdit } from "../shared/ledger";
import { personalShare, cents, sum } from "../shared/money";
import { sha256 } from "../shared/imports";
import { PlaidProvider, ProviderError, connectItem, syncItem } from "./plaid";
import { decryptToken } from "./crypto";
import { seedDemo } from "./seed";
import { registerImports } from "./imports";
import { registerReports } from "./reports";
import { registerClassification } from "./classification";
import { registerRestore } from "./restore";
type App = { Bindings: Env; Variables: { userId: string; requestId: string } };
export const app = new Hono<App>();
app.use(
  "*",
  secureHeaders({
    xFrameOptions: "DENY",
    referrerPolicy: "no-referrer",
    contentSecurityPolicy: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "https://cdn.plaid.com"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "blob:", "https://*.plaid.com"],
      connectSrc: ["'self'", "https://*.plaid.com"],
      frameSrc: ["https://*.plaid.com"],
      workerSrc: ["'self'", "blob:"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
    },
  }),
);
app.use(
  "/api/*",
  bodyLimit({
    maxSize: 12 * 1024 * 1024,
    onError: (c) => c.json({ error: "Request exceeds the 12 MB limit" }, 413),
  }),
);
app.use("/api/*", async (c, next) => {
  c.set("requestId", newId());
  c.header("Cache-Control", "no-store");
  c.header("X-Request-ID", c.get("requestId"));
  await next();
});
app.get("/api/health", (c) => c.json({ ok: true }));
app.use("/api/*", async (c, next) => {
  if (
    ["GET", "HEAD", "OPTIONS"].includes(c.req.method) ||
    c.req.path === "/api/plaid/webhook" ||
    c.env.INTERNAL_USER
  )
    return next();
  const origin = c.req.header("Origin");
  if (!origin || origin !== new URL(c.env.APP_URL).origin)
    throw new HTTPException(403, { message: "Request origin is not allowed" });
  await next();
});
async function limit(
  env: Env,
  key: string,
  max: number,
  windowSeconds: number,
) {
  const expires =
    Math.floor(Date.now() / 1000 / windowSeconds) * windowSeconds +
    windowSeconds;
  const row = await env.DB.prepare(
    "INSERT INTO rate_limits (key,count,expires) VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN expires<=? THEN 1 ELSE count+1 END,expires=excluded.expires RETURNING count",
  )
    .bind(key, expires, Math.floor(Date.now() / 1000))
    .first<{ count: number }>();
  if (row && row.count > max)
    throw new HTTPException(429, {
      message: "Too many requests. Please try again shortly.",
    });
}
app.on(["GET", "POST"], "/api/auth/*", async (c) => {
  if (c.req.method === "POST" && !c.env.INTERNAL_USER) {
    const bucket = await sha256(c.req.header("CF-Connecting-IP") ?? "local");
    await limit(c.env, "auth:" + bucket, 30, 60);
    // Memory-hard password hashing runs inside a Durable Object's CPU allowance.
    const headers = new Headers(c.req.raw.headers);
    headers.set("X-Ledger-User", "auth:" + bucket);
    const body = await c.req.raw.arrayBuffer();
    if (c.req.path.startsWith("/api/auth/sign-up")) {
      // Public deployments are closed to strangers: only listed emails may register.
      const allowed = (c.env.ALLOWED_SIGNUP_EMAILS ?? "")
          .split(",")
          .map((e) => e.trim().toLowerCase())
          .filter(Boolean),
        email = z
          .object({ email: z.string() })
          .safeParse(JSON.parse(new TextDecoder().decode(body) || "{}"))
          .data?.email.trim()
          .toLowerCase();
      if (
        allowed.length
          ? !email || !allowed.includes(email)
          : c.env.APP_URL.startsWith("https:")
      )
        throw new HTTPException(403, {
          message: "Signup is closed for this SpendLens deployment.",
        });
    }
    const response = await c.env.LEDGER.get(
      c.env.LEDGER.idFromName("auth:" + bucket),
    ).fetch(new Request(c.req.raw.url, { method: "POST", headers, body }));
    return new Response(response.body, response);
  }
  return auth(c.env).handler(c.req.raw);
});
app.post("/api/plaid/webhook", async (c) => {
  const body = await c.req.text();
  if (body.length > 65536)
    throw new HTTPException(413, { message: "Webhook too large" });
  try {
    await new PlaidProvider(c.env).handleWebhook(
      body,
      c.req.header("Plaid-Verification") ?? "",
    );
  } catch {
    throw new HTTPException(401, { message: "Invalid webhook signature" });
  }
  const hook = z
    .object({
      item_id: z.string(),
      webhook_type: z.string(),
      webhook_code: z.string(),
      error: z.object({ error_code: z.string() }).nullable().optional(),
    })
    .parse(JSON.parse(body));
  const db = database(c.env.DB),
    item = await db
      .select()
      .from(s.plaidItems)
      .where(eq(s.plaidItems.providerId, hook.item_id))
      .get();
  if (!item) return c.json({ received: true });
  const response = await c.env.LEDGER.get(
    c.env.LEDGER.idFromName(item.userId),
  ).fetch(
    new Request("https://internal/api/internal/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Ledger-User": item.userId,
      },
      body: JSON.stringify({
        hash: await sha256(body),
        itemId: item.id,
        ...hook,
      }),
    }),
  );
  return new Response(response.body, {
    status: response.status,
    headers: { "Content-Type": "application/json" },
  });
});
app.use("/api/*", async (c, next) => {
  if (c.req.path.startsWith("/api/internal/") && !c.env.INTERNAL_USER)
    throw new HTTPException(404, { message: "Not found" });
  let userId = c.env.INTERNAL_USER;
  if (!userId) {
    const result = await auth(c.env).api.getSession({
      headers: c.req.raw.headers,
    });
    if (!result)
      throw new HTTPException(401, { message: "Sign in to continue" });
    userId = result.user.id;
  }
  c.set("userId", userId);
  if (!c.env.INTERNAL_USER && !["GET", "HEAD"].includes(c.req.method)) {
    await limit(c.env, `write:${userId}`, 120, 60);
    const headers = new Headers(c.req.raw.headers);
    headers.set("X-Ledger-User", userId);
    const body = await c.req.raw.arrayBuffer();
    const response = await c.env.LEDGER.get(
      c.env.LEDGER.idFromName(userId),
    ).fetch(
      new Request(c.req.raw.url, { method: c.req.method, headers, body }),
    );
    return new Response(response.body, response);
  }
  await next();
});
registerImports(app);
registerReports(app);
registerClassification(app);
registerRestore(app, limit);
app.get("/api/bootstrap", async (c) => {
  const db = database(c.env.DB),
    uid = c.get("userId");
  const [accounts, preferences, budgets, items] = await Promise.all([
    db.select().from(s.accounts).where(eq(s.accounts.userId, uid)),
    db.select().from(s.preferences).where(eq(s.preferences.userId, uid)).get(),
    db.select().from(s.budgets).where(eq(s.budgets.userId, uid)),
    db
      .select({
        id: s.plaidItems.id,
        institution: s.plaidItems.institution,
        status: s.plaidItems.status,
        lastSync: s.plaidItems.lastSync,
        lastSuccess: s.plaidItems.lastSuccess,
        syncError: s.plaidItems.syncError,
        lastWebhook: s.plaidItems.lastWebhook,
      })
      .from(s.plaidItems)
      .where(eq(s.plaidItems.userId, uid)),
  ]);
  return c.json({
    accounts,
    preferences: preferences ?? {
      weekStart: 1,
      excludeFixedNoSpend: false,
      onboarded: false,
    },
    budgets,
    items,
    plaidConfigured: !!(c.env.PLAID_CLIENT_ID && c.env.PLAID_SECRET),
    plaidEnvironment: c.env.PLAID_ENV,
    aiEnabled: c.env.AI_ENABLED === "true" && !!c.env.AI,
    demoEnabled: c.env.DEMO_ENABLED === "true",
    categories,
    spendingCategories,
  });
});
app.get("/api/analytics", async (c) => {
  const today = todayFor(c.req.header("X-Timezone")),
    month = monthSchema.parse(c.req.query("month") ?? today.slice(0, 7)),
    accountId = c.req.query("account"),
    db = database(c.env.DB),
    uid = c.get("userId");
  if (accountId) await ownAccount(db, uid, accountId);
  const [rows, budgets, prefs, snapshots] = await Promise.all([
    ledgerRows(
      db,
      uid,
      shiftMonth(month, -13) + "-01",
      month + "-" + monthDays(month),
      accountId,
    ),
    db.select().from(s.budgets).where(eq(s.budgets.userId, uid)),
    db.select().from(s.preferences).where(eq(s.preferences.userId, uid)).get(),
    db
      .select()
      .from(s.snapshots)
      .where(and(eq(s.snapshots.userId, uid), eq(s.snapshots.month, month)))
      .orderBy(desc(s.snapshots.createdAt)),
  ]);
  return c.json({
    ...analyze(
      rows,
      budgets,
      month,
      today,
      prefs?.weekStart,
      prefs?.excludeFixedNoSpend,
      c.req.query("pending") === "true",
    ),
    snapshot: snapshots[0] ?? null,
  });
});
app.get("/api/transactions", async (c) => {
  const uid = c.get("userId"),
    db = database(c.env.DB),
    q = c.req.query();
  const page = z.coerce
      .number()
      .int()
      .min(1)
      .max(100000)
      .parse(q.page ?? 1),
    size = z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .parse(q.size ?? 30);
  const filter = and(
    eq(s.transactions.userId, uid),
    eq(s.transactions.removed, false),
    q.from ? gte(s.transactions.date, dateSchema.parse(q.from)) : undefined,
    q.to ? lte(s.transactions.date, dateSchema.parse(q.to)) : undefined,
    q.category ? eq(s.transactions.category, q.category) : undefined,
    q.account ? eq(s.transactions.accountId, q.account) : undefined,
    q.review === "true" ? eq(s.transactions.review, true) : undefined,
    // One merchant across its names (merchantGroups): rows with this Plaid identity, plus rows
    // without one whose name, case ignored, belongs to this identity and no other.
    q.merchantEntityId
      ? or(
          eq(s.transactions.merchantEntityId, q.merchantEntityId.slice(0, 200)),
          and(
            isNull(s.transactions.merchantEntityId),
            sql`lower(${s.transactions.merchant}) in (select lower(merchant) from transactions where user_id = ${uid} and merchant_entity_id is not null group by lower(merchant) having count(distinct merchant_entity_id) = 1 and max(merchant_entity_id) = ${q.merchantEntityId.slice(0, 200)})`,
          ),
        )
      : undefined,
    q.search
      ? or(
          sql`instr(lower(${s.transactions.merchant}),${q.search.toLowerCase().slice(0, 200)})>0`,
          sql`instr(lower(${s.transactions.notes}),${q.search.toLowerCase().slice(0, 200)})>0`,
          sql`instr(lower(${s.transactions.tags}),${q.search.toLowerCase().slice(0, 200)})>0`,
          sql`instr(${s.transactions.date},${q.search.slice(0, 200)})>0`,
          /^\d+(?:\.\d{1,2})?$/.test(q.search)
            ? eq(s.transactions.amountCents, cents(q.search))
            : undefined,
        )
      : undefined,
    q.min ? gte(s.transactions.amountCents, cents(q.min)) : undefined,
  );
  const [rows, count] = await Promise.all([
    db
      .select({ tx: s.transactions, accountName: s.accounts.name })
      .from(s.transactions)
      .innerJoin(s.accounts, eq(s.transactions.accountId, s.accounts.id))
      .where(filter)
      .orderBy(desc(s.transactions.date), desc(s.transactions.createdAt))
      .limit(size)
      .offset((page - 1) * size),
    db
      .select({ count: sql<number>`count(*)` })
      .from(s.transactions)
      .where(filter),
  ]);
  const sources = await sourcesFor(
    db,
    uid,
    rows.map((r) => r.tx.id),
  );
  return c.json({
    rows: rows.map((r) => ({
      ...r.tx,
      accountName: r.accountName,
      sources: sources.filter((p) => p.transactionId === r.tx.id),
    })),
    count: count[0].count,
    page,
    size,
  });
});
app.post("/api/transactions", async (c) => {
  const input = transactionInput.parse({
    ...(await c.req.json()),
    sourceType: "manual",
    sourceId: undefined,
    confidence: 1,
  });
  // The same category and type rules as an edit, with the same refusals (reconcileCreate).
  const coherent = reconcileCreate(input.direction, {
    type: input.type,
    category: input.category,
  });
  if ("error" in coherent)
    throw new HTTPException(400, { message: coherent.error });
  input.type = coherent.type;
  input.category = coherent.category as typeof input.category;
  const result = await ingest(database(c.env.DB), c.get("userId"), input);
  return c.json(result, 201);
});
const editSchema = z
  .object({
    merchant: z.string().trim().min(1).max(200).optional(),
    category: categorySchema.optional(),
    date: dateSchema.optional(),
    amountCents: centsSchema.optional(),
    accountId: z.string().optional(),
    notes: z.string().max(2000).optional(),
    tags: z.array(z.string().trim().min(1).max(40)).max(15).optional(),
    type: typeSchema.optional(),
    excluded: z.boolean().optional(),
    recurring: z.boolean().optional(),
    split: splitSchema.optional(),
    learn: z.boolean().optional(),
    /** With `learn`: also file the merchant's past rows under the rule (never rows the user chose). */
    applyToPast: z.boolean().optional(),
    review: z.boolean().optional(),
    refundPurchaseId: z.string().optional(),
  })
  .strict();
async function editTransaction(
  env: Env,
  uid: string,
  id: string,
  value: z.infer<typeof editSchema>,
) {
  const db = database(env.DB),
    old = await ownTransaction(db, uid, id);
  if (value.accountId) await ownAccount(db, uid, value.accountId);
  if (value.applyToPast && !value.learn)
    throw new HTTPException(400, {
      message: "Applying to past transactions needs a merchant rule (learn)",
    });
  const { learn, applyToPast, refundPurchaseId, split, ...fields } = value,
    amount = value.amountCents ?? old.amountCents;
  // Category and type stay coherent: choosing one moves the other (rules in reconcileEdit).
  const coherent = reconcileEdit(old, {
    type: value.type,
    category: value.category,
  });
  if ("error" in coherent)
    throw new HTTPException(400, { message: coherent.error });
  if (coherent.type !== old.type || value.type !== undefined)
    fields.type = coherent.type;
  if (coherent.category !== old.category || value.category !== undefined)
    fields.category = coherent.category as typeof fields.category;
  // Only a real change to what the row is (category, merchant or type) is the user's own
  // choice. Note, tag, split or amount edits keep the classification, so rules and re-sync
  // can still refine it. The edit form sends every field, so compare with the stored row.
  const reclassified =
    coherent.category !== old.category ||
    coherent.type !== old.type ||
    (value.merchant !== undefined && value.merchant !== old.merchant);
  const updated = {
    ...fields,
    ...(split ? { split } : {}),
    personalCents: personalShare(amount, split ?? old.split),
    updatedAt: now(),
    ...(reclassified
      ? {
          classificationSource: "user",
          confidence: 1,
          review: value.review ?? false,
          reviewReason: null,
        }
      : value.review !== undefined
        ? {
            review: value.review,
            reviewReason: value.review ? old.reviewReason : null,
          }
        : {}),
  };
  const linked = await db
    .select({ link: s.refundLinks, refund: s.transactions })
    .from(s.refundLinks)
    .innerJoin(s.transactions, eq(s.refundLinks.refundId, s.transactions.id))
    .where(
      and(eq(s.refundLinks.userId, uid), eq(s.refundLinks.purchaseId, id)),
    );
  if (
    linked.length &&
    (sum(
      linked.filter((r) => !r.refund.removed).map((r) => r.refund.amountCents),
    ) > amount ||
      !["expense", "fee", "interest"].includes(coherent.type))
  )
    throw new HTTPException(400, {
      message:
        "This edit conflicts with linked refunds. Correct the refund relationship first.",
    });
  const ownLink = await db
    .select()
    .from(s.refundLinks)
    .where(and(eq(s.refundLinks.userId, uid), eq(s.refundLinks.refundId, id)))
    .get();
  const purchaseId = refundPurchaseId ?? ownLink?.purchaseId;
  if (purchaseId) {
    const purchase = await ownTransaction(db, uid, purchaseId);
    if (
      coherent.type !== "refund" ||
      !["expense", "fee", "interest"].includes(purchase.type) ||
      purchaseId === id
    )
      throw new HTTPException(400, {
        message: "Choose an expense as the original purchase for this refund",
      });
    const others = await db
      .select({
        id: s.transactions.id,
        amount: s.transactions.amountCents,
        removed: s.transactions.removed,
      })
      .from(s.refundLinks)
      .innerJoin(s.transactions, eq(s.refundLinks.refundId, s.transactions.id))
      .where(
        and(
          eq(s.refundLinks.userId, uid),
          eq(s.refundLinks.purchaseId, purchaseId),
        ),
      );
    if (
      amount +
        sum(
          others.filter((t) => t.id !== id && !t.removed).map((t) => t.amount),
        ) >
      purchase.amountCents
    )
      throw new HTTPException(400, {
        message: "Linked refunds exceed the original purchase",
      });
  }
  const assigned = await db
    .select()
    .from(s.participants)
    .where(
      and(eq(s.participants.userId, uid), eq(s.participants.transactionId, id)),
    );
  if (
    sum(
      assigned
        .filter((p) => p.direction === "owed_to_me")
        .map((p) => p.amountCents),
    ) >
      amount - updated.personalCents ||
    sum(
      assigned.filter((p) => p.direction === "i_owe").map((p) => p.amountCents),
    ) > updated.personalCents
  )
    throw new HTTPException(400, {
      message:
        "Assigned participant amounts conflict with this split. Adjust the assigned shares first.",
    });
  const ops = [
    db
      .update(s.transactions)
      .set(updated)
      .where(and(eq(s.transactions.id, id), eq(s.transactions.userId, uid))),
    auditOp(db, uid, "transaction.edited", id, {
      fields: Object.keys(value),
      before: {
        amountCents: old.amountCents,
        personalCents: old.personalCents,
        category: old.category,
        type: old.type,
        split: old.split,
      },
      after: updated,
    }),
    invalidateOp(db, uid),
  ];
  await batch(db, ops);
  let appliedToPast: number | undefined;
  if (learn) {
    const merchant = value.merchant ?? old.merchant,
      // One rule per merchant: the row's Plaid identity, else its name (learnRule).
      learned = learnRule(
        await db.select().from(s.rules).where(eq(s.rules.userId, uid)),
        {
          pattern: rulePattern(merchant),
          merchant,
          category: coherent.category,
          merchantEntityId: old.merchantEntityId,
        },
      );
    const { id: existingId, ...fields } = learned,
      ruleId = existingId ?? newId();
    if (existingId)
      await db
        .update(s.rules)
        .set({ ...fields, active: true })
        .where(and(eq(s.rules.userId, uid), eq(s.rules.id, ruleId)));
    else
      await db.insert(s.rules).values({ id: ruleId, userId: uid, ...fields });
    if (applyToPast)
      appliedToPast = await applyRuleToPast(db, uid, {
        ...learned,
        id: ruleId,
      });
  }
  if (refundPurchaseId) await linkRefund(db, uid, id, refundPurchaseId);
  else if (ownLink) await refreshRefundShares(db, uid, ownLink.purchaseId);
  await refreshRefundShares(db, uid, id);
  const result = await ownTransaction(db, uid, id);
  return appliedToPast === undefined ? result : { ...result, appliedToPast };
}
app.patch("/api/transactions/:id", async (c) =>
  c.json(
    await editTransaction(
      c.env,
      c.get("userId"),
      c.req.param("id"),
      editSchema.parse(await c.req.json()),
    ),
  ),
);
app.post("/api/transactions/bulk", async (c) => {
  const data = z
    .object({ ids: z.array(z.string()).min(1).max(100), changes: editSchema })
    .parse(await c.req.json());
  // Check every row first, so a change that does not fit one row edits none of them.
  for (const id of data.ids) {
    const row = await ownTransaction(database(c.env.DB), c.get("userId"), id),
      coherent = reconcileEdit(row, data.changes);
    if ("error" in coherent)
      throw new HTTPException(400, {
        message: `${row.merchant}: ${coherent.error}`,
      });
  }
  for (const id of data.ids)
    await editTransaction(c.env, c.get("userId"), id, data.changes);
  return c.json({ updated: data.ids.length });
});
app.post("/api/transactions/:id/merge", async (c) => {
  const { targetId } = z
      .object({ targetId: z.string() })
      .parse(await c.req.json()),
    db = database(c.env.DB),
    uid = c.get("userId"),
    id = c.req.param("id"),
    a = await ownTransaction(db, uid, id),
    b = await ownTransaction(db, uid, targetId);
  if (
    id === targetId ||
    a.accountId !== b.accountId ||
    a.currency !== b.currency ||
    b.duplicateOf
  )
    throw new HTTPException(400, {
      message: "Choose a canonical transaction in the same account",
    });
  await batch(db, [
    db
      .update(s.sources)
      .set({ transactionId: targetId })
      .where(and(eq(s.sources.transactionId, id), eq(s.sources.userId, uid))),
    db
      .update(s.transactions)
      .set({
        duplicateOf: targetId,
        excluded: true,
        review: false,
        reviewReason: null,
      })
      .where(eq(s.transactions.id, id)),
    auditOp(db, uid, "duplicate.merged", id, { targetId }),
    invalidateOp(db, uid),
  ]);
  return c.json({ merged: true });
});
app.get("/api/transactions/:id", async (c) => {
  const db = database(c.env.DB),
    uid = c.get("userId"),
    tx = await ownTransaction(db, uid, c.req.param("id"));
  return c.json({
    ...tx,
    sources: await sourcesFor(db, uid, [tx.id]),
    audit: await db
      .select()
      .from(s.audit)
      .where(and(eq(s.audit.userId, uid), eq(s.audit.entityId, tx.id)))
      .orderBy(desc(s.audit.createdAt)),
  });
});
app.post("/api/accounts", async (c) => {
  const input = z
      .object({
        name: z.string().trim().min(1).max(80),
        institution: z.string().max(80).default("Manual"),
        type: z.enum(["cash", "credit", "checking", "savings"]).default("cash"),
        mask: z
          .string()
          .regex(/^\d{4}$/)
          .optional(),
      })
      .parse(await c.req.json()),
    id = newId();
  await database(c.env.DB)
    .insert(s.accounts)
    .values({
      id,
      userId: c.get("userId"),
      ...input,
      source: "manual",
      currency: "USD",
      createdAt: now(),
    });
  await database(c.env.DB)
    .insert(s.preferences)
    .values({ userId: c.get("userId"), onboarded: true })
    .onConflictDoUpdate({
      target: s.preferences.userId,
      set: { onboarded: true },
    });
  return c.json({ id }, 201);
});
app.patch("/api/accounts/:id", async (c) => {
  const db = database(c.env.DB),
    uid = c.get("userId"),
    id = c.req.param("id");
  await ownAccount(db, uid, id);
  const value = z
    .object({
      name: z.string().trim().min(1).max(80).optional(),
      excluded: z.boolean().optional(),
    })
    .strict()
    .parse(await c.req.json());
  await batch(db, [
    db
      .update(s.accounts)
      .set(value)
      .where(and(eq(s.accounts.id, id), eq(s.accounts.userId, uid))),
    invalidateOp(db, uid),
  ]);
  return c.json({ updated: true });
});
app.post("/api/plaid/link", async (c) => {
  await limit(c.env, `link:${c.get("userId")}`, 10, 60);
  const { itemId } = z
    .object({ itemId: z.string().optional() })
    .parse(await c.req.json());
  let token: string | undefined;
  if (itemId) {
    const row = await database(c.env.DB)
      .select()
      .from(s.plaidItems)
      .where(
        and(
          eq(s.plaidItems.id, itemId),
          eq(s.plaidItems.userId, c.get("userId")),
        ),
      )
      .get();
    if (!row?.encryptedToken)
      throw new HTTPException(404, { message: "Connection not found" });
    token = await decryptToken(
      row.encryptedToken,
      c.env.TOKEN_ENCRYPTION_KEY,
      c.get("userId"),
    );
  }
  return c.json(
    await new PlaidProvider(c.env).createConnectionSession(
      c.get("userId"),
      token,
    ),
  );
});
app.post("/api/plaid/exchange", async (c) => {
  const data = z
    .object({
      publicToken: z.string().min(1).max(300),
      institution: z.string().max(100).default("Connected institution"),
    })
    .parse(await c.req.json());
  return c.json(
    await connectItem(
      c.env,
      c.get("userId"),
      data.publicToken,
      data.institution,
    ),
  );
});
app.post("/api/plaid/:id/sync", async (c) => {
  await limit(c.env, `sync:${c.get("userId")}`, 5, 60);
  return c.json(await syncItem(c.env, c.get("userId"), c.req.param("id")));
});
app.post("/api/plaid/:id/disconnect", async (c) => {
  const { keepHistory } = z
      .object({ keepHistory: z.boolean() })
      .parse(await c.req.json()),
    uid = c.get("userId"),
    db = database(c.env.DB),
    id = c.req.param("id"),
    item = await db
      .select()
      .from(s.plaidItems)
      .where(and(eq(s.plaidItems.id, id), eq(s.plaidItems.userId, uid)))
      .get();
  if (!item) throw new HTTPException(404, { message: "Connection not found" });
  if (item.encryptedToken) {
    try {
      await new PlaidProvider(c.env).disconnectConnection(
        await decryptToken(
          item.encryptedToken,
          c.env.TOKEN_ENCRYPTION_KEY,
          uid,
        ),
      );
    } catch (e) {
      if (
        !(e instanceof ProviderError) ||
        !["ITEM_NOT_FOUND", "INVALID_ACCESS_TOKEN"].includes(e.code)
      )
        throw e;
    }
  }
  if (!keepHistory) {
    const accounts = await db
      .select()
      .from(s.accounts)
      .where(and(eq(s.accounts.userId, uid), eq(s.accounts.plaidItemId, id)));
    for (const account of accounts) {
      const rows = await db
        .select()
        .from(s.transactions)
        .where(
          and(
            eq(s.transactions.userId, uid),
            eq(s.transactions.accountId, account.id),
          ),
        );
      for (const t of rows) {
        await db
          .delete(s.sources)
          .where(
            and(
              eq(s.sources.transactionId, t.id),
              eq(s.sources.sourceType, "plaid"),
            ),
          );
        const remaining = await sourcesFor(db, uid, [t.id]);
        if (!remaining.length)
          await db.delete(s.transactions).where(eq(s.transactions.id, t.id));
        else if (t.sourceType === "plaid")
          await db
            .update(s.transactions)
            .set({
              sourceType: sourceSchema.parse(remaining[0].sourceType),
              sourceId: remaining[0].sourceId,
            })
            .where(eq(s.transactions.id, t.id));
      }
    }
  }
  await batch(db, [
    db
      .update(s.plaidItems)
      .set({ encryptedToken: null, status: "disconnected", cursor: null })
      .where(eq(s.plaidItems.id, id)),
    db
      .update(s.accounts)
      .set({ active: false })
      .where(and(eq(s.accounts.plaidItemId, id), eq(s.accounts.userId, uid))),
    auditOp(db, uid, "account.disconnected", id, { keepHistory }),
    invalidateOp(db, uid),
  ]);
  return c.json({ disconnected: true });
});
app.post("/api/internal/webhook", async (c) => {
  if (!c.env.INTERNAL_USER) throw new HTTPException(404);
  const hook = z
      .object({
        hash: z.string(),
        itemId: z.string(),
        webhook_type: z.string(),
        webhook_code: z.string(),
        error: z.object({ error_code: z.string() }).nullable().optional(),
      })
      .parse(await c.req.json()),
    db = database(c.env.DB),
    uid = c.get("userId");
  if (
    await db
      .select()
      .from(s.webhooks)
      .where(eq(s.webhooks.hash, hook.hash))
      .get()
  )
    return c.json({ received: true });
  const item = await db
    .select()
    .from(s.plaidItems)
    .where(and(eq(s.plaidItems.id, hook.itemId), eq(s.plaidItems.userId, uid)))
    .get();
  if (!item) throw new HTTPException(404);
  await db
    .update(s.plaidItems)
    .set({
      lastWebhook: now(),
      ...(hook.error
        ? { syncError: hook.error.error_code, status: "reconnect" }
        : {}),
    })
    .where(eq(s.plaidItems.id, item.id));
  if (
    hook.webhook_type === "TRANSACTIONS" &&
    hook.webhook_code === "SYNC_UPDATES_AVAILABLE" &&
    item.encryptedToken
  )
    await syncItem(c.env, uid, item.id);
  await db
    .insert(s.webhooks)
    .values({ hash: hook.hash, itemId: item.id, createdAt: now() });
  return c.json({ received: true });
});
app.post("/api/budgets", async (c) => {
  const value = z
      .object({
        month: monthSchema,
        category: z.union([z.literal("Overall"), spendingCategorySchema]),
        amountCents: centsSchema,
        fixed: z.boolean().default(false),
      })
      .parse(await c.req.json()),
    db = database(c.env.DB),
    uid = c.get("userId");
  await batch(db, [
    db
      .insert(s.budgets)
      .values({ id: newId(), userId: uid, ...value })
      .onConflictDoUpdate({
        target: [s.budgets.userId, s.budgets.month, s.budgets.category],
        set: { amountCents: value.amountCents, fixed: value.fixed },
      }),
    auditOp(db, uid, "budget.updated", value.month, value),
    invalidateOp(db, uid),
  ]);
  return c.json({ saved: true });
});
app.delete("/api/budgets/:id", async (c) => {
  const db = database(c.env.DB),
    uid = c.get("userId"),
    own = and(eq(s.budgets.userId, uid), eq(s.budgets.id, c.req.param("id"))),
    budget = await db.select().from(s.budgets).where(own).get();
  // Deleting a budget that is gone (or not yours) changes nothing, so it leaves no audit entry.
  if (budget)
    await batch(db, [
      db.delete(s.budgets).where(own),
      auditOp(db, uid, "budget.deleted", budget.id, {
        month: budget.month,
        category: budget.category,
        amountCents: budget.amountCents,
      }),
      invalidateOp(db, uid),
    ]);
  return c.json({ deleted: true });
});
// A rule that follows a Plaid merchant identity also carries `merchantName`: the name that
// identity's rows use most, as merchantGroups names it, so the rule reads as "Uber" rather than
// the variant it was learned on. Null for a name rule, or when no row has the identity any more.
app.get("/api/rules", async (c) => {
  const db = database(c.env.DB),
    uid = c.get("userId"),
    rules = await db.select().from(s.rules).where(eq(s.rules.userId, uid)),
    ids = [
      ...new Set(
        rules.flatMap((r) => (r.merchantEntityId ? [r.merchantEntityId] : [])),
      ),
    ];
  const names = new Map<string, string>();
  if (ids.length) {
    const rows = await db
      .select({
        merchant: s.transactions.merchant,
        merchantEntityId: s.transactions.merchantEntityId,
      })
      .from(s.transactions)
      .where(
        and(
          eq(s.transactions.userId, uid),
          eq(s.transactions.removed, false),
          inArray(s.transactions.merchantEntityId, ids),
        ),
      );
    const groups = merchantGroups(rows);
    for (const id of ids)
      if (rows.some((r) => r.merchantEntityId === id))
        names.set(id, groups.name("id:" + id));
  }
  return c.json(
    rules.map((r) => ({
      ...r,
      merchantName: r.merchantEntityId
        ? (names.get(r.merchantEntityId) ?? null)
        : null,
    })),
  );
});
// How many past rows a "remember this" rule would refile, so the client can offer it before saving.
// `excludeId` leaves out the row being edited, which the edit itself files as your choice.
app.get("/api/rules/preview", async (c) => {
  const { merchant, category, excludeId } = z
      .object({
        merchant: z.string().trim().min(1).max(200),
        category: categorySchema,
        excludeId: z.string().min(1).max(100).optional(),
      })
      .parse({
        merchant: c.req.query("merchant"),
        category: c.req.query("category"),
        excludeId: c.req.query("excludeId"),
      }),
    db = database(c.env.DB),
    uid = c.get("userId");
  // The row being edited supplies Plaid's merchant identity, as saving the rule would use it.
  const row = excludeId
      ? await db
          .select({ merchantEntityId: s.transactions.merchantEntityId })
          .from(s.transactions)
          .where(
            and(
              eq(s.transactions.userId, uid),
              eq(s.transactions.id, excludeId),
            ),
          )
          .get()
      : undefined,
    learned = learnRule(
      await db.select().from(s.rules).where(eq(s.rules.userId, uid)),
      {
        pattern: rulePattern(merchant),
        merchant,
        category,
        merchantEntityId: row?.merchantEntityId,
      },
    );
  return c.json({
    pattern: learned.pattern,
    merchantEntityId: learned.merchantEntityId,
    count: (await pastRuleMatches(db, uid, learned)).filter(
      (id) => id !== excludeId,
    ).length,
  });
});
app.patch("/api/rules/:id", async (c) => {
  const value = z
    .object({
      category: categorySchema.optional(),
      active: z.boolean().optional(),
    })
    .strict()
    .parse(await c.req.json());
  await database(c.env.DB)
    .update(s.rules)
    .set(value)
    .where(
      and(
        eq(s.rules.userId, c.get("userId")),
        eq(s.rules.id, c.req.param("id")),
      ),
    );
  return c.json({ updated: true });
});
app.delete("/api/rules/:id", async (c) => {
  await database(c.env.DB)
    .delete(s.rules)
    .where(
      and(
        eq(s.rules.userId, c.get("userId")),
        eq(s.rules.id, c.req.param("id")),
      ),
    );
  return c.json({ deleted: true });
});
app.patch("/api/preferences", async (c) => {
  const data = z
    .object({
      weekStart: z.number().int().min(0).max(6).optional(),
      excludeFixedNoSpend: z.boolean().optional(),
      onboarded: z.boolean().optional(),
    })
    .strict()
    .parse(await c.req.json());
  await database(c.env.DB)
    .insert(s.preferences)
    .values({ userId: c.get("userId"), ...data })
    .onConflictDoUpdate({ target: s.preferences.userId, set: data });
  return c.json({ saved: true });
});
app.post("/api/snapshots", async (c) => {
  const { month } = z.object({ month: monthSchema }).parse(await c.req.json()),
    db = database(c.env.DB),
    uid = c.get("userId");
  const today = todayFor(c.req.header("X-Timezone"));
  if (month >= today.slice(0, 7))
    throw new HTTPException(400, {
      message: "Finalize a completed calendar month",
    });
  const rows = await ledgerRows(
      db,
      uid,
      shiftMonth(month, -13) + "-01",
      month + "-" + monthDays(month),
    ),
    budgets = await db
      .select()
      .from(s.budgets)
      .where(eq(s.budgets.userId, uid));
  const facts = analyze(rows, budgets, month, today);
  const id = newId();
  await db
    .insert(s.snapshots)
    .values({ id, userId: uid, month, facts, createdAt: now() });
  return c.json({ id });
});
app.get("/api/people", async (c) => {
  const db = database(c.env.DB),
    uid = c.get("userId");
  return c.json({
    people: await db.select().from(s.people).where(eq(s.people.userId, uid)),
    participants: await db
      .select()
      .from(s.participants)
      .where(eq(s.participants.userId, uid)),
  });
});
app.post("/api/people", async (c) => {
  const { name } = z
      .object({ name: z.string().trim().min(1).max(80) })
      .parse(await c.req.json()),
    id = newId();
  await database(c.env.DB)
    .insert(s.people)
    .values({ id, userId: c.get("userId"), name });
  return c.json({ id });
});
app.post("/api/participants", async (c) => {
  const data = z
      .object({
        transactionId: z.string(),
        personId: z.string(),
        amountCents: centsSchema,
        direction: z.enum(["owed_to_me", "i_owe"]),
      })
      .parse(await c.req.json()),
    db = database(c.env.DB),
    uid = c.get("userId"),
    tx = await ownTransaction(db, uid, data.transactionId),
    person = await db
      .select()
      .from(s.people)
      .where(and(eq(s.people.id, data.personId), eq(s.people.userId, uid)))
      .get();
  if (!person) throw new HTTPException(404, { message: "Person not found" });
  const existing = await db
    .select()
    .from(s.participants)
    .where(
      and(
        eq(s.participants.transactionId, tx.id),
        eq(s.participants.userId, uid),
        eq(s.participants.direction, data.direction),
      ),
    );
  if (
    sum(existing.map((x) => x.amountCents)) + data.amountCents >
    (data.direction === "owed_to_me"
      ? tx.amountCents - tx.personalCents
      : tx.personalCents)
  )
    throw new HTTPException(400, {
      message: "Participant shares exceed the available split amount",
    });
  const id = newId();
  await db.insert(s.participants).values({ id, userId: uid, ...data });
  return c.json({ id });
});
app.patch("/api/participants/:id", async (c) => {
  const data = z
      .object({ settled: z.boolean(), settlementId: z.string().optional() })
      .parse(await c.req.json()),
    db = database(c.env.DB),
    uid = c.get("userId");
  if (data.settlementId) {
    const tx = await ownTransaction(db, uid, data.settlementId);
    if (tx.type !== "reimbursement")
      throw new HTTPException(400, {
        message: "Choose a reimbursement transaction",
      });
  }
  await db
    .update(s.participants)
    .set({ ...data, settlementId: data.settlementId ?? null })
    .where(
      and(
        eq(s.participants.userId, uid),
        eq(s.participants.id, c.req.param("id")),
      ),
    );
  return c.json({ saved: true });
});
app.get("/api/goals", async (c) =>
  c.json(
    await database(c.env.DB)
      .select()
      .from(s.goals)
      .where(eq(s.goals.userId, c.get("userId"))),
  ),
);
app.delete("/api/participants/:id", async (c) => {
  const db = database(c.env.DB),
    uid = c.get("userId");
  await batch(db, [
    db
      .delete(s.participants)
      .where(
        and(
          eq(s.participants.id, c.req.param("id")),
          eq(s.participants.userId, uid),
        ),
      ),
    auditOp(db, uid, "participant.removed", c.req.param("id")),
  ]);
  return c.json({ deleted: true });
});
app.post("/api/goals", async (c) => {
  const data = z
      .object({
        name: z.string().min(1).max(100),
        category: z.union([spendingCategorySchema, z.literal("Overall")]),
        targetCents: centsSchema,
        month: monthSchema,
      })
      .parse(await c.req.json()),
    id = newId();
  await database(c.env.DB)
    .insert(s.goals)
    .values({ id, userId: c.get("userId"), ...data });
  return c.json({ id });
});
app.delete("/api/goals/:id", async (c) => {
  await database(c.env.DB)
    .delete(s.goals)
    .where(
      and(
        eq(s.goals.userId, c.get("userId")),
        eq(s.goals.id, c.req.param("id")),
      ),
    );
  return c.json({ deleted: true });
});
app.post("/api/demo", async (c) => {
  if (c.env.DEMO_ENABLED !== "true") throw new HTTPException(404);
  await seedDemo(c.env, c.get("userId"), todayFor(c.req.header("X-Timezone")));
  return c.json({ seeded: true });
});
app.get("/api/diagnostics", async (c) => {
  const db = database(c.env.DB),
    uid = c.get("userId");
  return c.json({
    environment: c.env.PLAID_ENV,
    aiEnabled: c.env.AI_ENABLED === "true",
    aiUsage: await db
      .select({
        operation: s.usage.operation,
        count: sql<number>`count(*)`,
        success: s.usage.success,
      })
      .from(s.usage)
      .where(
        and(eq(s.usage.userId, uid), gte(s.usage.createdAt, iso(new Date()))),
      )
      .groupBy(s.usage.operation, s.usage.success),
    classification: await db
      .select({
        source: s.transactions.classificationSource,
        count: sql<number>`count(*)`,
      })
      .from(s.transactions)
      .where(eq(s.transactions.userId, uid))
      .groupBy(s.transactions.classificationSource),
    audit: await db
      .select()
      .from(s.audit)
      .where(eq(s.audit.userId, uid))
      .orderBy(desc(s.audit.createdAt))
      .limit(50),
  });
});
app.onError((error, c) => {
  if (error instanceof HTTPException)
    return c.json(
      { error: error.message, requestId: c.get("requestId") },
      error.status,
    );
  if (error instanceof z.ZodError)
    return c.json(
      {
        error: "Check the submitted values",
        details: error.issues.map((x) => ({
          path: x.path.join("."),
          message: x.message,
        })),
      },
      400,
    );
  if (error instanceof ProviderError)
    return c.json(
      {
        error:
          error.code === "PLAID_NOT_CONFIGURED"
            ? "Add Plaid Sandbox credentials on the server to connect an account."
            : `Bank connection needs attention (${error.code}). Your saved transactions are safe.`,
        code: error.code,
      },
      503,
    );
  const code =
    error instanceof Error &&
    ["AI_UNAVAILABLE", "AI_INVALID_OUTPUT"].includes(error.message)
      ? error.message
      : "REQUEST_FAILED";
  console.error(
    JSON.stringify({
      requestId: c.get("requestId"),
      operation: c.req.method + " " + c.req.routePath,
      code,
      kind: error.name,
      frames: error.stack
        ?.split("\n")
        .filter((line) => line.trim().startsWith("at "))
        .slice(0, 4),
    }),
  );
  return c.json(
    {
      error:
        code === "AI_UNAVAILABLE"
          ? "AI extraction is unavailable. Import a CSV or enter transactions manually."
          : code === "AI_INVALID_OUTPUT"
            ? "The document could not be read reliably. Review it manually or try a clearer image."
            : "This request could not be completed. Please retry or check diagnostics.",
      requestId: c.get("requestId"),
    },
    500,
  );
});
app.notFound(async (c) => {
  if (c.req.path.startsWith("/api/"))
    return c.json({ error: "Endpoint not found" }, 404);
  const response = await c.env.ASSETS.fetch(c.req.raw);
  return new Response(response.body, response);
});
export class UserLedger {
  private tail: Promise<unknown> = Promise.resolve();
  constructor(
    private state: DurableObjectState,
    private env: Env,
  ) {}
  async fetch(request: Request) {
    const userId = request.headers.get("X-Ledger-User");
    if (!userId) return new Response("Unauthorized", { status: 401 });
    const job = this.tail.then(() =>
      app.fetch(request, { ...this.env, INTERNAL_USER: userId }),
    );
    this.tail = job.catch(() => undefined);
    this.state.waitUntil(this.tail);
    return job;
  }
}
export default {
  fetch: app.fetch,
  async scheduled(
    _event: ScheduledController,
    env: Env,
    ctx: ExecutionContext,
  ) {
    ctx.waitUntil(
      (async () => {
        const db = database(env.DB),
          items = await db
            .select({ id: s.plaidItems.id, userId: s.plaidItems.userId })
            .from(s.plaidItems)
            .where(inArray(s.plaidItems.status, ["connected", "error"]));
        for (const item of items) {
          const result = await env.LEDGER.get(
            env.LEDGER.idFromName(item.userId),
          ).fetch(
            new Request(`https://internal/api/plaid/${item.id}/sync`, {
              method: "POST",
              headers: {
                "X-Ledger-User": item.userId,
                "Content-Type": "application/json",
              },
              body: "{}",
            }),
          );
          if (!result.ok)
            console.error(
              JSON.stringify({
                operation: "scheduled.sync",
                status: result.status,
              }),
            );
        }
        await env.DB.prepare("DELETE FROM rate_limits WHERE expires < ?")
          .bind(Math.floor(Date.now() / 1000) - 86400)
          .run();
        await env.DB.prepare("DELETE FROM webhooks WHERE created_at < ?")
          .bind(new Date(Date.now() - 7 * 86400000).toISOString())
          .run();
      })(),
    );
  },
};
