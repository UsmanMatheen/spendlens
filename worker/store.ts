import { drizzle } from "drizzle-orm/d1";
import { and, eq, ne, gte, lte, inArray, asc } from "drizzle-orm";
import * as s from "./schema";
import {
  classify,
  duplicateCandidate,
  normalizeMerchant,
  spendingTypes,
  typeCategory,
} from "../shared/ledger";
import { personalShare, ratio, sum } from "../shared/money";
import { redact } from "../shared/imports";
import type { TransactionInput, Transaction, Split } from "../shared/types";
import { nonSpendingCategories } from "../shared/types";
import { HTTPException } from "hono/http-exception";
export const database = (binding: D1Database) => drizzle(binding);
export type DB = ReturnType<typeof database>;
type Operation = Parameters<DB["batch"]>[0][number];
export interface IngestionContext {
  userId: string;
  accounts: (typeof s.accounts.$inferSelect)[];
  transactions: Transaction[];
  sources: (typeof s.sources.$inferSelect)[];
  rules: (typeof s.rules.$inferSelect)[];
  refundLinks: (typeof s.refundLinks.$inferSelect)[];
  ops: Operation[];
}
export async function ingestionContext(
  db: DB,
  userId: string,
): Promise<IngestionContext> {
  const [accounts, transactions, sources, rules, refundLinks] =
    await Promise.all([
      db.select().from(s.accounts).where(eq(s.accounts.userId, userId)),
      db.select().from(s.transactions).where(eq(s.transactions.userId, userId)),
      db.select().from(s.sources).where(eq(s.sources.userId, userId)),
      db.select().from(s.rules).where(eq(s.rules.userId, userId)),
      db.select().from(s.refundLinks).where(eq(s.refundLinks.userId, userId)),
    ]);
  return {
    userId,
    accounts,
    transactions,
    sources,
    rules,
    refundLinks,
    ops: [],
  };
}
export async function flushIngestion(db: DB, context: IngestionContext) {
  const affected = new Set<string>();
  for (const refund of context.transactions.filter(
    (t) => t.type === "refund" && !t.removed && !t.duplicateOf,
  )) {
    const existing = context.refundLinks.find((l) => l.refundId === refund.id);
    if (existing) {
      affected.add(existing.purchaseId);
      continue;
    }
    const candidates = context.transactions.filter(
      (p) =>
        !p.removed &&
        !p.duplicateOf &&
        spendingTypes.has(p.type) &&
        p.accountId === refund.accountId &&
        p.merchant === refund.merchant &&
        p.date <= refund.date &&
        Date.parse(refund.date) - Date.parse(p.date) <= 120 * 86400000 &&
        p.amountCents >= refund.amountCents,
    );
    if (candidates.length !== 1) continue;
    const purchase = candidates[0];
    const prior = sum(
      context.refundLinks
        .filter((l) => l.purchaseId === purchase.id)
        .map(
          (l) =>
            context.transactions.find((t) => t.id === l.refundId && !t.removed)
              ?.amountCents ?? 0,
        ),
    );
    if (prior + refund.amountCents > purchase.amountCents) continue;
    const link = {
      id: newId(),
      userId: context.userId,
      refundId: refund.id,
      purchaseId: purchase.id,
    };
    context.refundLinks.push(link);
    context.ops.push(db.insert(s.refundLinks).values(link));
    affected.add(purchase.id);
  }
  for (const purchaseId of affected) {
    const purchase = context.transactions.find((t) => t.id === purchaseId);
    if (!purchase) continue;
    const refunds = context.refundLinks
      .filter((l) => l.purchaseId === purchaseId)
      .map((l) => context.transactions.find((t) => t.id === l.refundId))
      .filter((t): t is Transaction => !!t && !t.removed)
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
    let cumulative = 0,
      allocated = 0;
    for (const refund of refunds) {
      cumulative += refund.amountCents;
      const target = purchase.amountCents
        ? ratio(
            Math.min(cumulative, purchase.amountCents),
            purchase.personalCents,
            purchase.amountCents,
          )
        : 0;
      const exceeded = cumulative > purchase.amountCents;
      refund.personalCents = target - allocated;
      refund.category = purchase.category;
      refund.review = exceeded;
      refund.reviewReason = exceeded
        ? "Refunds exceed the updated purchase. Confirm the bank correction."
        : null;
      context.ops.push(
        db
          .update(s.transactions)
          .set({
            personalCents: refund.personalCents,
            category: refund.category,
            review: refund.review,
            reviewReason: refund.reviewReason,
          })
          .where(eq(s.transactions.id, refund.id)),
      );
      allocated = target;
    }
  }
  // Batches amortize D1 subrequests. Each statement remains below 100 bound parameters.
  for (let offset = 0; offset < context.ops.length; offset += 1000)
    await batch(db, context.ops.slice(offset, offset + 1000));
  context.ops = [];
}
export async function batch(db: DB, ops: Operation[]) {
  if (ops.length) await db.batch(ops as [Operation, ...Operation[]]);
}
export const now = () => new Date().toISOString();
export const newId = () => crypto.randomUUID();
export function auditOp(
  db: DB,
  userId: string,
  action: string,
  entityId: string,
  details: Record<string, unknown> = {},
) {
  return db.insert(s.audit).values({
    id: newId(),
    userId,
    action,
    entityId,
    details,
    createdAt: now(),
  });
}
export function invalidateOp(db: DB, userId: string) {
  return db
    .update(s.snapshots)
    .set({ stale: true })
    .where(eq(s.snapshots.userId, userId));
}
/** The rule key for a merchant: the same normalized name `classify` compares rules against. */
export const rulePattern = (merchant: string) =>
  normalizeMerchant(merchant).toLowerCase();
const nonSpending = (category: string) =>
  (nonSpendingCategories as readonly string[]).includes(category);
/** Income, rewards, transfers and card payments: types whose own category is Income or Transfers. */
const typeIsNonSpending = (type: string) =>
  nonSpending(typeCategory(type as Transaction["type"]) ?? "");
/**
 * Past rows a merchant rule would change: the user's own, not removed, not chosen by the user
 * (their choice always wins), with the rule's merchant, on the rule's side of the line (an
 * Income or Transfers rule refiles only income and transfer rows; a spending rule never moves
 * them, though it does move refunds, which sit with their purchase), and not already filed by
 * a rule under that category. Rows refiled in bulk get this guard; a rule on future rows still
 * wins over the type, as the category path documents.
 */
export async function pastRuleMatches(
  db: DB,
  userId: string,
  pattern: string,
  category: string,
) {
  const rows = await db
    .select({
      id: s.transactions.id,
      merchant: s.transactions.merchant,
      category: s.transactions.category,
      source: s.transactions.classificationSource,
      type: s.transactions.type,
    })
    .from(s.transactions)
    .where(
      and(
        eq(s.transactions.userId, userId),
        eq(s.transactions.removed, false),
        ne(s.transactions.classificationSource, "user"),
      ),
    );
  return rows
    .filter(
      (t) =>
        rulePattern(t.merchant) === pattern &&
        nonSpending(category) === typeIsNonSpending(t.type) &&
        (t.category !== category || t.source !== "rule"),
    )
    .map((t) => t.id);
}
/** Files past rows under a merchant rule's category, in chunks that respect D1's bound-parameter limit. */
export async function applyRuleToPast(
  db: DB,
  userId: string,
  pattern: string,
  category: string,
) {
  const ids = await pastRuleMatches(db, userId, pattern, category),
    updatedAt = now(),
    ops: Operation[] = [];
  for (let i = 0; i < ids.length; i += 80)
    ops.push(
      db
        .update(s.transactions)
        .set({
          category,
          classificationSource: "rule",
          confidence: 1,
          review: false,
          reviewReason: null,
          updatedAt,
        })
        .where(
          and(
            eq(s.transactions.userId, userId),
            eq(s.transactions.removed, false),
            ne(s.transactions.classificationSource, "user"),
            inArray(s.transactions.id, ids.slice(i, i + 80)),
          ),
        ),
    );
  if (!ops.length) return 0;
  ops.push(
    auditOp(db, userId, "rule.applied", pattern, {
      category,
      count: ids.length,
    }),
    invalidateOp(db, userId),
  );
  for (let i = 0; i < ops.length; i += 100)
    await batch(db, ops.slice(i, i + 100));
  return ids.length;
}
export async function ownAccount(db: DB, userId: string, id: string) {
  const row = await db
    .select()
    .from(s.accounts)
    .where(and(eq(s.accounts.id, id), eq(s.accounts.userId, userId)))
    .get();
  if (!row) throw new HTTPException(404, { message: "Account not found" });
  return row;
}
export async function ownTransaction(db: DB, userId: string, id: string) {
  const row = await db
    .select()
    .from(s.transactions)
    .where(and(eq(s.transactions.id, id), eq(s.transactions.userId, userId)))
    .get();
  if (!row) throw new HTTPException(404, { message: "Transaction not found" });
  return row;
}
export async function ledgerRows(
  db: DB,
  userId: string,
  from: string,
  to: string,
  accountId?: string,
) {
  const rows = await db
    .select({ tx: s.transactions, accountExcluded: s.accounts.excluded })
    .from(s.transactions)
    .innerJoin(s.accounts, eq(s.transactions.accountId, s.accounts.id))
    .where(
      and(
        eq(s.transactions.userId, userId),
        gte(s.transactions.date, from),
        lte(s.transactions.date, to),
        accountId ? eq(s.transactions.accountId, accountId) : undefined,
      ),
    );
  return rows.map(({ tx, accountExcluded }) => ({
    ...tx,
    excluded: tx.excluded || accountExcluded,
  }));
}
export async function ingest(
  db: DB,
  userId: string,
  input: TransactionInput,
  options: {
    importId?: string;
    filename?: string;
    pendingId?: string;
    claimed?: Set<string>;
    context?: IngestionContext;
  } = {},
): Promise<{ id: string; matched: boolean; review: boolean }> {
  const context = options.context;
  if (context && context.userId !== userId) throw new HTTPException(403);
  const account = context
    ? context.accounts.find((a) => a.id === input.accountId)
    : await ownAccount(db, userId, input.accountId);
  if (!account) throw new HTTPException(404, { message: "Account not found" });
  if (account.currency !== input.currency)
    throw new HTTPException(400, {
      message: "Currency does not match account",
    });
  const sourceId = input.sourceId ?? newId();
  const source = context
    ? context.sources.find(
        (s) => s.sourceType === input.sourceType && s.sourceId === sourceId,
      )
    : await db
        .select()
        .from(s.sources)
        .where(
          and(
            eq(s.sources.userId, userId),
            eq(s.sources.sourceType, input.sourceType),
            eq(s.sources.sourceId, sourceId),
          ),
        )
        .get();
  if (source && input.sourceType !== "plaid") {
    options.claimed?.add(source.transactionId);
    return { id: source.transactionId, matched: true, review: false };
  }
  let existing = source
    ? context
      ? context.transactions.find((t) => t.id === source.transactionId)
      : await ownTransaction(db, userId, source.transactionId)
    : undefined;
  if (!existing && options.pendingId) {
    existing = context
      ? context.transactions.find(
          (t) => t.sourceType === "plaid" && t.sourceId === options.pendingId,
        )
      : await db
          .select()
          .from(s.transactions)
          .where(
            and(
              eq(s.transactions.userId, userId),
              eq(s.transactions.sourceType, "plaid"),
              eq(s.transactions.sourceId, options.pendingId),
            ),
          )
          .get();
  }
  const rules = context
    ? context.rules
    : await db.select().from(s.rules).where(eq(s.rules.userId, userId));
  let classification = classify(input, rules);
  // A credit on a card is a refund, not income. Classify again so the category follows the
  // refund (its merchant) instead of Income.
  if (
    !input.type &&
    input.direction === "credit" &&
    account.type === "credit" &&
    classification.type === "income"
  )
    classification = classify({ ...input, type: "refund" }, rules);
  let matched = !!existing,
    ambiguous = false;
  if (!existing) {
    const near = context
      ? context.transactions.filter(
          (t) =>
            t.accountId === input.accountId &&
            t.amountCents === input.amountCents &&
            Math.abs(Date.parse(t.date) - Date.parse(input.date)) <=
              3 * 86400000,
        )
      : await db
          .select()
          .from(s.transactions)
          .where(
            and(
              eq(s.transactions.userId, userId),
              eq(s.transactions.accountId, input.accountId),
              eq(s.transactions.amountCents, input.amountCents),
              gte(
                s.transactions.date,
                new Date(Date.parse(input.date) - 3 * 86400000)
                  .toISOString()
                  .slice(0, 10),
              ),
              lte(
                s.transactions.date,
                new Date(Date.parse(input.date) + 3 * 86400000)
                  .toISOString()
                  .slice(0, 10),
              ),
            ),
          );
    const candidates = near.filter((t) => !options.claimed?.has(t.id));
    const candidate = duplicateCandidate(input, candidates);
    // Independent statement files can confirm an existing import, but repeated rows in one file stay distinct.
    const importedMatch =
      !candidate && options.importId && input.sourceType !== "manual"
        ? candidates.filter(
            (t) =>
              t.sourceType !== "manual" &&
              t.date === input.date &&
              t.direction === input.direction &&
              t.pending === input.pending &&
              t.merchant.toLowerCase() ===
                classification.merchant.toLowerCase() &&
              !t.removed &&
              !t.duplicateOf,
          )
        : [];
    if (candidate?.exact) {
      existing = candidate.transaction;
      matched = true;
    } else if (importedMatch.length === 1) {
      existing = importedMatch[0];
      matched = true;
    } else if (candidate || importedMatch.length > 1) ambiguous = true;
  }
  const id = existing?.id ?? newId(),
    createdAt = now(),
    split = existing?.split ?? ({ mode: "mine" } as Split);
  const newShare = personalShare(
    input.amountCents,
    split.mode === "amount" && split.amountCents > input.amountCents
      ? { mode: "amount", amountCents: input.amountCents }
      : split,
  );
  const value: Transaction = {
    id,
    userId,
    accountId: input.accountId,
    date: input.date,
    postedDate: input.postedDate ?? null,
    description: redact(input.description),
    ...classification,
    amountCents: input.amountCents,
    personalCents: newShare,
    currency: input.currency,
    direction: input.direction,
    pending: input.pending,
    excluded: ambiguous,
    removed: false,
    duplicateOf: null,
    sourceType: input.sourceType,
    sourceId,
    notes: input.notes,
    tags: input.tags,
    split,
    recurring: false,
    createdAt,
    updatedAt: createdAt,
  };
  if (ambiguous) {
    value.review = true;
    value.reviewReason =
      "Possible duplicate. Excluded until you keep or merge it.";
  }
  if (context && value.type === "refund" && !existing) {
    value.review = true;
    value.reviewReason =
      "Match this refund to its original purchase to confirm your personal credit.";
  }
  const ops: Operation[] = [];
  const priority = {
    plaid: 6,
    csv: 5,
    pdf: 4,
    receipt: 3,
    screenshot: 2,
    manual: 1,
  };
  if (existing) {
    if (
      input.sourceType === "plaid" ||
      priority[input.sourceType] > priority[existing.sourceType]
    ) {
      const keepUser = existing.classificationSource === "user";
      const { id: _id, createdAt: _created, ...updates } = value;
      void _id;
      void _created;
      const kept = {
        ...updates,
        notes: existing.notes,
        tags: existing.tags,
        recurring: existing.recurring,
        excluded: existing.excluded,
        split: existing.split,
        ...(keepUser
          ? {
              category: existing.category,
              merchant: existing.merchant,
              type: existing.type,
              classificationSource: "user",
              review: existing.review,
              reviewReason: existing.reviewReason,
              confidence: 1,
            }
          : {}),
      };
      ops.push(
        db
          .update(s.transactions)
          .set(kept)
          .where(
            and(eq(s.transactions.id, id), eq(s.transactions.userId, userId)),
          ),
      );
      if (context)
        context.transactions[
          context.transactions.findIndex((t) => t.id === id)
        ] = { ...existing, ...kept };
    }
  } else {
    ops.push(db.insert(s.transactions).values(value));
    context?.transactions.push(value);
  }
  if (!source) {
    const provenance = {
      id: newId(),
      userId,
      transactionId: id,
      sourceType: input.sourceType,
      sourceId,
      importId: options.importId ?? null,
      filename: options.filename ?? null,
      page: input.sourcePage ?? null,
      confidence: input.confidence,
    };
    ops.push(db.insert(s.sources).values(provenance));
    context?.sources.push(provenance);
  }
  if (!context) ops.push(invalidateOp(db, userId));
  if (context) context.ops.push(...ops);
  else await batch(db, ops);
  options.claimed?.add(id);
  if (value.type === "refund" && !existing && !context) {
    const purchases = await db
      .select()
      .from(s.transactions)
      .where(
        and(
          eq(s.transactions.userId, userId),
          eq(s.transactions.merchant, value.merchant),
          eq(s.transactions.accountId, value.accountId),
          eq(s.transactions.type, "expense"),
          gte(s.transactions.amountCents, value.amountCents),
          lte(s.transactions.date, value.date),
          gte(
            s.transactions.date,
            new Date(Date.parse(value.date) - 120 * 86400000)
              .toISOString()
              .slice(0, 10),
          ),
        ),
      );
    if (purchases.length === 1)
      await linkRefund(db, userId, id, purchases[0].id);
    else
      await db
        .update(s.transactions)
        .set({
          review: true,
          reviewReason:
            "Match this refund to a purchase to confirm your personal credit.",
        })
        .where(eq(s.transactions.id, id));
  }
  return { id, matched, review: value.review };
}
export async function linkRefund(
  db: DB,
  userId: string,
  refundId: string,
  purchaseId: string,
) {
  const refund = await ownTransaction(db, userId, refundId),
    purchase = await ownTransaction(db, userId, purchaseId);
  if (
    refund.type !== "refund" ||
    !spendingTypes.has(purchase.type) ||
    refund.currency !== purchase.currency ||
    refundId === purchaseId
  )
    throw new HTTPException(400, {
      message: "Choose a refund and an expense in the same currency",
    });
  const other = await db
    .select({ amount: s.transactions.amountCents })
    .from(s.refundLinks)
    .innerJoin(s.transactions, eq(s.refundLinks.refundId, s.transactions.id))
    .where(
      and(
        eq(s.refundLinks.userId, userId),
        eq(s.refundLinks.purchaseId, purchaseId),
      ),
    );
  const prior = await db
    .select()
    .from(s.refundLinks)
    .where(eq(s.refundLinks.refundId, refundId))
    .get();
  if (
    refund.amountCents +
      sum(other.map((r) => r.amount)) -
      (prior?.purchaseId === purchaseId ? refund.amountCents : 0) >
    purchase.amountCents
  )
    throw new HTTPException(400, {
      message: "Linked refunds exceed the original purchase",
    });
  await batch(db, [
    db
      .insert(s.refundLinks)
      .values({ id: newId(), userId, refundId, purchaseId })
      .onConflictDoUpdate({
        target: s.refundLinks.refundId,
        set: { purchaseId },
      }),
    db
      .update(s.transactions)
      .set({
        personalCents: purchase.amountCents
          ? ratio(
              refund.amountCents,
              purchase.personalCents,
              purchase.amountCents,
            )
          : 0,
        category: purchase.category,
        review: false,
        reviewReason: null,
        updatedAt: now(),
      })
      .where(eq(s.transactions.id, refundId)),
    auditOp(db, userId, "refund.linked", refundId, { purchaseId }),
    invalidateOp(db, userId),
  ]);
  await refreshRefundShares(db, userId, purchaseId);
  if (prior && prior.purchaseId !== purchaseId)
    await refreshRefundShares(db, userId, prior.purchaseId);
}
export async function refreshRefundShares(
  db: DB,
  userId: string,
  purchaseId: string,
) {
  const linked = await db
    .select({ refund: s.transactions })
    .from(s.refundLinks)
    .innerJoin(s.transactions, eq(s.refundLinks.refundId, s.transactions.id))
    .where(
      and(
        eq(s.refundLinks.userId, userId),
        eq(s.refundLinks.purchaseId, purchaseId),
      ),
    )
    .orderBy(asc(s.transactions.date), asc(s.transactions.id));
  if (!linked.length) return;
  const purchase = await ownTransaction(db, userId, purchaseId);
  const refundTotal = sum(
    linked.filter((r) => !r.refund.removed).map((r) => r.refund.amountCents),
  );
  if (refundTotal > purchase.amountCents)
    throw new HTTPException(400, {
      message: "Linked refunds exceed the original purchase",
    });
  let cumulative = 0,
    allocated = 0;
  const ops: Operation[] = [];
  for (const { refund } of linked) {
    if (refund.removed) continue;
    cumulative += refund.amountCents;
    const target = purchase.amountCents
      ? ratio(cumulative, purchase.personalCents, purchase.amountCents)
      : 0;
    ops.push(
      db
        .update(s.transactions)
        .set({
          personalCents: target - allocated,
          category: purchase.category,
          updatedAt: now(),
        })
        .where(
          and(
            eq(s.transactions.id, refund.id),
            eq(s.transactions.userId, userId),
          ),
        ),
    );
    allocated = target;
  }
  await batch(db, ops);
}
export async function removePlaidRows(db: DB, userId: string, ids: string[]) {
  if (!ids.length) return;
  const context = await ingestionContext(db, userId),
    ops: Operation[] = [];
  for (const sourceId of ids) {
    const source = context.sources.find(
      (s) => s.sourceType === "plaid" && s.sourceId === sourceId,
    );
    if (!source) continue;
    const tx = context.transactions.find((t) => t.id === source.transactionId);
    if (!tx) continue;
    // A removed pending source must not remove the already-replaced posted canonical record.
    if (tx.sourceId !== sourceId) continue;
    const backup = context.sources.filter((s) => s.transactionId === tx.id);
    const supported = backup.some((p) => p.sourceType !== "plaid");
    ops.push(
      db
        .update(s.transactions)
        .set({
          removed: !supported,
          review: supported,
          reviewReason: supported
            ? "Bank removed this transaction; an imported statement still supports it."
            : null,
          updatedAt: now(),
        })
        .where(eq(s.transactions.id, tx.id)),
    );
  }
  ops.push(invalidateOp(db, userId));
  await batch(db, ops);
}
export async function sourcesFor(db: DB, userId: string, ids: string[]) {
  if (!ids.length) return [];
  const results: (typeof s.sources.$inferSelect)[] = [];
  for (let offset = 0; offset < ids.length; offset += 80)
    results.push(
      ...(await db
        .select()
        .from(s.sources)
        .where(
          and(
            eq(s.sources.userId, userId),
            inArray(s.sources.transactionId, ids.slice(offset, offset + 80)),
          ),
        )),
    );
  return results;
}
