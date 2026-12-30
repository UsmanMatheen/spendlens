import type { Hono } from "hono";
import { z } from "zod";
import { and, eq, asc, gte } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import type { Env } from "./env";
import * as s from "./schema";
import { database, ledgerRows } from "./store";
import { iso, shiftMonth, monthDays, todayFor } from "../shared/analytics";
import { moved, spending } from "../shared/ledger";
import { cents, sum } from "../shared/money";
import {
  categories,
  nonSpendingCategories,
  querySchema,
  type FinancialQuery,
  type Transaction,
} from "../shared/types";
import { WorkersAIProvider } from "./ai";
type App = Hono<{
  Bindings: Env;
  Variables: { userId: string; requestId: string };
}>;
export function registerReports(app: App) {
  app.post("/api/query", async (c) => {
    const { question } = z
        .object({ question: z.string().trim().min(3).max(500) })
        .parse(await c.req.json()),
      today = todayFor(c.req.header("X-Timezone")),
      month = today.slice(0, 7),
      lower = question.toLowerCase();
    let from = month + "-01",
      to = today;
    if (/last (three|3) months/.test(lower))
      from = shiftMonth(month, -3) + "-01";
    else if (/last month/.test(lower) && !lower.includes("compare")) {
      from = shiftMonth(month, -1) + "-01";
      to = shiftMonth(month, -1) + "-" + monthDays(shiftMonth(month, -1));
    } else if (lower.includes("last weekend")) {
      const d = new Date(today + "T12:00:00Z");
      const offset = d.getUTCDay() === 0 ? 7 : d.getUTCDay();
      d.setUTCDate(d.getUTCDate() - offset);
      to = iso(d);
      d.setUTCDate(d.getUTCDate() - 1);
      from = iso(d);
    }
    const category = categories.find((x) => lower.includes(x.toLowerCase())),
      amount = /over\s*\$?(\d+(?:\.\d{1,2})?)/.exec(lower);
    const knownMerchants = await database(c.env.DB)
      .selectDistinct({ merchant: s.transactions.merchant })
      .from(s.transactions)
      .where(eq(s.transactions.userId, c.get("userId")));
    const merchant = [
      ...knownMerchants.map((m) => m.merchant),
      "DoorDash",
      "Amazon",
      "Patel Brothers",
      "ComEd",
      "Netflix",
    ].find((m) => lower.includes(m.toLowerCase()));
    let query: FinancialQuery = {
      intent: lower.includes("compare")
        ? "compare"
        : lower.includes("show")
          ? "list"
          : "aggregate",
      metric: lower.includes("gross") ? "gross" : "personal",
      from,
      to,
      ...(category ? { category } : {}),
      ...(amount ? { minCents: cents(amount[1]) + 1 } : {}),
      ...(merchant ? { merchant } : {}),
    };
    const monthNames = [
      "january",
      "february",
      "march",
      "april",
      "may",
      "june",
      "july",
      "august",
      "september",
      "october",
      "november",
      "december",
    ];
    const namedMonth = monthNames.findIndex((name) => lower.includes(name));
    if (namedMonth >= 0) {
      let year = Number(today.slice(0, 4));
      if (namedMonth + 1 > Number(today.slice(5, 7))) year--;
      const m = year + "-" + String(namedMonth + 1).padStart(2, "0");
      query = { ...query, from: m + "-01", to: m + "-" + monthDays(m) };
    }
    if (
      !category &&
      !merchant &&
      !amount &&
      (!/spend|spent|personal|gross|weekend|month/.test(lower) ||
        /\b(on|at|for)\s+\w/.test(lower))
    ) {
      if (c.env.AI_ENABLED !== "true")
        throw new HTTPException(422, {
          message:
            "Try a category, merchant, “show charges over $50”, or “spending last month”. Enable Workers AI for more flexible questions.",
        });
      const recent = await database(c.env.DB)
        .select()
        .from(s.usage)
        .where(
          and(
            eq(s.usage.userId, c.get("userId")),
            gte(
              s.usage.createdAt,
              new Date(Date.now() - 3600000).toISOString(),
            ),
          ),
        );
      if (recent.length >= 20)
        throw new HTTPException(429, {
          message: "Hourly AI allowance reached",
        });
      query = await new WorkersAIProvider(
        c.env,
        c.get("userId"),
      ).parseFinancialQuery(question, today);
    }
    query = querySchema.parse(query);
    // Income and Transfers are never spending, so their answer is the money that moved.
    // Income is net: an income reversal going out (a payroll clawback) reduces it.
    // Spending floors at zero per category, like every screen; refunds beyond a category's
    // purchases are the net refund, reported beside it.
    const personal = query.metric === "personal",
      movement = (nonSpendingCategories as readonly string[]).includes(
        query.category ?? "",
      ),
      answer = (rows: Transaction[]) =>
        query.category === "Income"
          ? {
              totalCents: sum(
                rows.map(
                  (t) =>
                    (t.direction === "debit" ? -1 : 1) * moved(t, personal),
                ),
              ),
              netRefundCents: 0,
            }
          : movement
            ? {
                totalCents: sum(rows.map((t) => moved(t, personal))),
                netRefundCents: 0,
              }
            : (({ spentCents, netRefundCents }) => ({
                totalCents: spentCents,
                netRefundCents,
              }))(spending(rows, personal));
    const db = database(c.env.DB),
      rows = await ledgerRows(db, c.get("userId"), query.from, query.to),
      filtered = rows.filter(
        (t) =>
          (!query.category || t.category === query.category) &&
          (!query.merchant ||
            t.merchant.toLowerCase().includes(query.merchant.toLowerCase())) &&
          (!query.minCents || t.amountCents >= query.minCents) &&
          (!query.tag || t.tags.includes(query.tag)),
      );
    let previousCents: number | null = null;
    if (query.intent === "compare") {
      const previous = shiftMonth(query.from.slice(0, 7), -1),
        previousTo =
          previous +
          "-" +
          String(
            Math.min(Number(query.to.slice(8)), monthDays(previous)),
          ).padStart(2, "0");
      const before = await ledgerRows(
        db,
        c.get("userId"),
        previous + "-01",
        previousTo,
      );
      previousCents = answer(
        before.filter(
          (t) =>
            (!query.category || t.category === query.category) &&
            (!query.merchant ||
              t.merchant
                .toLowerCase()
                .includes(query.merchant.toLowerCase())) &&
            (!query.minCents || t.amountCents >= query.minCents) &&
            (!query.tag || t.tags.includes(query.tag)),
        ),
      ).totalCents;
    }
    return c.json({
      query,
      ...answer(filtered),
      previousCents,
      count: filtered.length,
      transactions: filtered.slice(0, 100),
    });
  });
  app.get("/api/export", async (c) => {
    const uid = c.get("userId"),
      db = database(c.env.DB),
      accounts = await db
        .select()
        .from(s.accounts)
        .where(eq(s.accounts.userId, uid)),
      transactions = await db
        .select()
        .from(s.transactions)
        .where(eq(s.transactions.userId, uid))
        .orderBy(asc(s.transactions.date)),
      sources = await db
        .select()
        .from(s.sources)
        .where(eq(s.sources.userId, uid));
    if (c.req.query("format") === "csv") {
      const cell = (v: unknown) => {
        let text = String(v ?? "");
        if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
        return '"' + text.replace(/"/g, '""') + '"';
      };
      const header = [
        "date",
        "posted date",
        "raw merchant",
        "normalized merchant",
        "amount",
        "personal share",
        "category",
        "account",
        "institution",
        "source",
        "transaction type",
        "split",
        "tags",
        "notes",
        "pending",
        "excluded",
        "removed",
        "duplicate of",
      ];
      const rows = transactions.map((t) => {
        const a = accounts.find((a) => a.id === t.accountId);
        return [
          t.date,
          t.postedDate,
          t.description,
          t.merchant,
          (t.amountCents / 100).toFixed(2),
          (t.personalCents / 100).toFixed(2),
          t.category,
          a?.name,
          a?.institution,
          sources
            .filter((p) => p.transactionId === t.id)
            .map((p) => p.sourceType)
            .join("+"),
          t.type,
          JSON.stringify(t.split),
          t.tags.join(";"),
          t.notes,
          t.pending,
          t.excluded,
          t.removed,
          t.duplicateOf,
        ]
          .map(cell)
          .join(",");
      });
      return new Response(
        "\uFEFF" + [header.map(cell).join(","), ...rows].join("\r\n"),
        {
          headers: {
            "Content-Type": "text/csv;charset=utf-8",
            "Content-Disposition":
              'attachment; filename="spendlens-transactions.csv"',
            "Cache-Control": "no-store",
          },
        },
      );
    }
    const [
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
      db.select().from(s.budgets).where(eq(s.budgets.userId, uid)),
      db.select().from(s.rules).where(eq(s.rules.userId, uid)),
      db.select().from(s.people).where(eq(s.people.userId, uid)),
      db.select().from(s.participants).where(eq(s.participants.userId, uid)),
      db.select().from(s.refundLinks).where(eq(s.refundLinks.userId, uid)),
      db.select().from(s.goals).where(eq(s.goals.userId, uid)),
      db.select().from(s.preferences).where(eq(s.preferences.userId, uid)),
      db.select().from(s.snapshots).where(eq(s.snapshots.userId, uid)),
      db
        .select({
          id: s.imports.id,
          filename: s.imports.filename,
          hash: s.imports.hash,
          report: s.imports.report,
          createdAt: s.imports.createdAt,
        })
        .from(s.imports)
        .where(eq(s.imports.userId, uid)),
    ]);
    return new Response(
      JSON.stringify(
        {
          format: "spendlens",
          version: 1,
          exportedAt: new Date().toISOString(),
          accounts: accounts.map((a) => ({
            ...a,
            plaidAccountId: null,
            plaidItemId: null,
          })),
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
        },
        null,
        2,
      ),
      {
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": 'attachment; filename="spendlens-backup.json"',
          "Cache-Control": "no-store",
        },
      },
    );
  });
}
