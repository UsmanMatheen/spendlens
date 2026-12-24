import { and, eq, gte, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { Hono } from "hono";
import type { Env } from "./env";
import { WorkersAIProvider } from "./ai";
import {
  database,
  ownTransaction,
  batch,
  auditOp,
  invalidateOp,
} from "./store";
import * as s from "./schema";
import { nonSpendingCategories } from "../shared/types";
function similarity(a: number[], b: number[]) {
  if (a.length !== b.length || !a.length) return 0;
  let dot = 0,
    x = 0,
    y = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    x += a[i] * a[i];
    y += b[i] * b[i];
  }
  return x && y ? dot / Math.sqrt(x * y) : 0;
}
export function registerClassification(
  app: Hono<{
    Bindings: Env;
    Variables: { userId: string; requestId: string };
  }>,
) {
  app.post("/api/transactions/:id/suggest", async (c) => {
    const db = database(c.env.DB),
      uid = c.get("userId"),
      tx = await ownTransaction(db, uid, c.req.param("id"));
    if (c.env.AI_ENABLED !== "true" || !c.env.AI)
      throw new HTTPException(503, {
        message: "Workers AI is unavailable. Choose a category manually.",
      });
    const counts = await db
      .select({ count: sql<number>`count(*)` })
      .from(s.usage)
      .where(
        and(
          eq(s.usage.userId, uid),
          gte(s.usage.createdAt, new Date(Date.now() - 3600000).toISOString()),
        ),
      );
    if (counts[0].count >= 20)
      throw new HTTPException(429, {
        message:
          "Hourly AI allowance reached. Manual classification remains available.",
      });
    const provider = new WorkersAIProvider(c.env, uid),
      allRules = await db
        .select()
        .from(s.rules)
        .where(and(eq(s.rules.userId, uid), eq(s.rules.active, true)))
        .limit(50);
    // Suggestions are spending categories only: Income and Transfers come from the type.
    const rules = allRules.filter(
      (r) => !(nonSpendingCategories as readonly string[]).includes(r.category),
    );
    let suggestion: { category: string; confidence: number } | undefined,
      source = "ai";
    if (rules.length) {
      try {
        const vectors = await provider.embed([
          tx.merchant,
          ...rules.map((r) => r.merchant),
        ]);
        const neighbors = rules
          .map((r, i) => ({
            category: r.category,
            confidence: similarity(vectors[0] ?? [], vectors[i + 1] ?? []),
          }))
          .sort((a, b) => b.confidence - a.confidence);
        if (
          neighbors[0]?.confidence >= 0.92 &&
          (!neighbors[1] ||
            neighbors[0].confidence - neighbors[1].confidence >= 0.04)
        ) {
          suggestion = neighbors[0];
          source = "embedding";
        }
      } catch {
        /* Text classification or human review remains available if embeddings are unavailable. */
      }
    }
    suggestion ??= await provider.classifyTransaction(tx.description);
    // A suggestion is always reviewed explicitly; it cannot change financial amount, type, or split.
    await batch(db, [
      db
        .update(s.transactions)
        .set({
          category: suggestion.category,
          confidence: suggestion.confidence,
          classificationSource: source,
          review: true,
          reviewReason:
            "AI suggested this category. Confirm it before teaching your ledger.",
        })
        .where(
          and(eq(s.transactions.id, tx.id), eq(s.transactions.userId, uid)),
        ),
      auditOp(db, uid, "classification.suggested", tx.id, {
        source,
        confidence: suggestion.confidence,
      }),
      invalidateOp(db, uid),
    ]);
    return c.json(suggestion);
  });
}
