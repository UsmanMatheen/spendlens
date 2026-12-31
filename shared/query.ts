import { iso, shiftMonth, monthDays, merchantGroups } from "./analytics";
import { moved, spend, spending, spendingTypes } from "./ledger";
import { cents, sum } from "./money";
import {
  categories,
  nonSpendingCategories,
  type FinancialQuery,
  type Transaction,
} from "./types";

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
/** Words that ask about money going out for purchases, before any refunds. */
const chargeWords = /\b(charges?|purchases?|bought|largest|biggest)\b/;
const largestWords = /\b(largest|biggest)\b/;

/**
 * The deterministic reading of a question, for `today` (the user's local date) and the
 * merchants the user has. `needsAI` is true when nothing here could read it.
 */
export function parseQuestion(
  question: string,
  today: string,
  merchants: string[],
): { query: FinancialQuery; needsAI: boolean } {
  const month = today.slice(0, 7),
    lower = question.toLowerCase();
  let from = month + "-01",
    to = today;
  if (/last (three|3) months/.test(lower)) from = shiftMonth(month, -3) + "-01";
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
  const namedMonth = monthNames.findIndex((name) => lower.includes(name));
  if (namedMonth >= 0) {
    let year = Number(today.slice(0, 4));
    if (namedMonth + 1 > Number(today.slice(5, 7))) year--;
    const m = year + "-" + String(namedMonth + 1).padStart(2, "0");
    from = m + "-01";
    to = m + "-" + monthDays(m);
  }
  const merchant = merchants.find((m) => m && lower.includes(m.toLowerCase()));
  let category: (typeof categories)[number] | undefined = categories.find((x) =>
    lower.includes(x.toLowerCase()),
  );
  // "Amazon" is both a merchant and a category: the merchant is what was asked about.
  if (category && merchant && category.toLowerCase() === merchant.toLowerCase())
    category = undefined;
  const amount = /over\s*\$?(\d+(?:\.\d{1,2})?)/.exec(lower),
    movement = (nonSpendingCategories as readonly string[]).includes(
      category ?? "",
    ),
    largest = largestWords.test(lower),
    charges = !movement && (!!amount || chargeWords.test(lower));
  const query: FinancialQuery = {
    intent: lower.includes("compare")
      ? "compare"
      : lower.includes("show") || largest
        ? "list"
        : "aggregate",
    metric: lower.includes("gross") ? "gross" : "personal",
    from,
    to,
    ...(category ? { category } : {}),
    ...(amount ? { minCents: cents(amount[1]) + 1 } : {}),
    ...(merchant ? { merchant } : {}),
    ...(charges ? { charges: true } : {}),
    ...(largest ? { sort: "amount" as const } : {}),
  };
  const needsAI =
    !category &&
    !merchant &&
    !amount &&
    !charges &&
    (!/spend|spent|personal|gross|weekend|month/.test(lower) ||
      /\b(on|at|for)\s+\w/.test(lower));
  return { query, needsAI };
}

/**
 * The rows a question is about, newest first or largest first. Every listed row counts in the
 * answer: a charge question lists only money-out spending (expense, fee, interest), never a
 * refund or credit; a spending question lists rows that count as spending or refunds; an
 * Income or Transfers question lists rows that moved money. Removed, duplicate, excluded and
 * pending rows count nowhere, so they are never listed.
 */
export function matchQuery(query: FinancialQuery, rows: Transaction[]) {
  const movement = (nonSpendingCategories as readonly string[]).includes(
    query.category ?? "",
  );
  // A merchant question covers every name of that merchant: rows whose name contains it, and
  // every row of the same Plaid merchant identity ("Amazon" also finds "AMZN Mktp US*2K4").
  const merchants = merchantGroups(rows),
    asked = query.merchant?.toLowerCase(),
    places = new Set(
      asked
        ? rows
            .filter((t) => t.merchant.toLowerCase().includes(asked))
            .map(merchants.key)
        : [],
    );
  return rows
    .filter(
      (t) =>
        (!query.category || t.category === query.category) &&
        (!asked || places.has(merchants.key(t))) &&
        (!query.minCents || t.amountCents >= query.minCents) &&
        (!query.tag || t.tags.includes(query.tag)) &&
        (movement
          ? moved(t, false) !== 0
          : query.charges
            ? spendingTypes.has(t.type) && spend(t, false) > 0
            : spend(t, false) !== 0),
    )
    .sort((a, b) =>
      query.sort === "amount"
        ? b.amountCents - a.amountCents || b.date.localeCompare(a.date)
        : b.date.localeCompare(a.date) || a.id.localeCompare(b.id),
    );
}

/**
 * The answer to a question over rows already matched by `matchQuery`. Income and Transfers
 * are never spending, so their answer is the money that moved (Income is net: an income
 * reversal going out reduces it). Spending floors at zero per category; refunds beyond a
 * category's purchases are the net refund. A charge question has no refunds, so no net refund.
 */
export function answerQuery(query: FinancialQuery, rows: Transaction[]) {
  const personal = query.metric === "personal";
  if (query.category === "Income")
    return {
      totalCents: sum(
        rows.map(
          (t) => (t.direction === "debit" ? -1 : 1) * moved(t, personal),
        ),
      ),
      netRefundCents: 0,
    };
  if (query.category === "Transfers")
    return {
      totalCents: sum(rows.map((t) => moved(t, personal))),
      netRefundCents: 0,
    };
  const { spentCents, netRefundCents } = spending(rows, personal);
  return { totalCents: spentCents, netRefundCents };
}
