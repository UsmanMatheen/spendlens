import type { Transaction, TransactionInput, Rule } from "./types";
import { nonSpendingCategories } from "./types";
import { sum } from "./money";
import { sameFamily } from "./categories";
export const spendingTypes = new Set(["expense", "fee", "interest"]);
export function spend(
  t: Transaction,
  personal = true,
  includePending = false,
): number {
  if (
    t.removed ||
    t.excluded ||
    t.duplicateOf ||
    (t.pending && !includePending)
  )
    return 0;
  const amount = personal ? t.personalCents : t.amountCents;
  if (t.type === "refund") return -amount;
  return spendingTypes.has(t.type) ? amount : 0;
}
/**
 * The amount a row moved, whatever its type: for totals of money received or transferred
 * (Income, Transfers), which spending totals leave out. Same exclusions as `spend`.
 */
export function moved(t: Transaction, personal = true, includePending = false) {
  if (
    t.removed ||
    t.excluded ||
    t.duplicateOf ||
    (t.pending && !includePending)
  )
    return 0;
  return personal ? t.personalCents : t.amountCents;
}
export const total = (
  ts: Transaction[],
  personal = true,
  includePending = false,
) => sum(ts.map((t) => spend(t, personal, includePending)));
export function normalizeMerchant(description: string): string {
  const d = description.replace(/\b\d{12,19}\b/g, "[redacted]").trim();
  const aliases: [RegExp, string][] = [
    [/doordash|\bdd\s*\*/i, "DoorDash"],
    [/patel\s*bro/i, "Patel Brothers"],
    [/fresh meat factory/i, "Fresh Meat Factory"],
    [/comed/i, "ComEd"],
    [/\bamc\b/i, "AMC Theatres"],
    [/amazon|amzn/i, "Amazon"],
    [/netflix/i, "Netflix"],
    [/spotify/i, "Spotify"],
    [/whole\s*foods/i, "Whole Foods"],
    [/shell/i, "Shell"],
    [/starbucks/i, "Starbucks"],
  ];
  for (const [pattern, name] of aliases) if (pattern.test(d)) return name;
  return d
    .replace(/\s+#?\d{3,}\b/g, "")
    .replace(/\s+/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase())
    .slice(0, 200);
}
const keywords: [RegExp, string][] = [
  [/meat|seafood|butcher/i, "Meat & Seafood"],
  [/patel|grocery|groceries|whole foods|trader joe|aldi/i, "Groceries"],
  [/doordash|ubereats|uber eats/i, "Delivery"],
  [/starbucks|coffee|cafe/i, "Coffee"],
  [/mcdonald|burger king|taco bell/i, "Fast Food"],
  [/restaurant|bistro|pizza|diner|sushi|kitchen/i, "Restaurants"],
  [/shell|chevron|exxon|\bgas station\b/i, "Gas"],
  [/comed|electric/i, "Electricity"],
  [/\brent\b/i, "Rent"],
  [/internet|comcast|xfinity/i, "Internet"],
  [/netflix|hulu|disney/i, "Streaming"],
  [/spotify|prime membership/i, "Subscriptions"],
  [/amc|cinema|theatre/i, "Movies"],
  [/amazon|amzn/i, "Amazon"],
  [/gym|fitness/i, "Gym"],
  [/insurance/i, "Insurance"],
  [/pharmacy|walgreens|cvs/i, "Pharmacy"],
];
/**
 * The category a transaction type sets by itself, or undefined when the merchant decides.
 * Income and rewards are money you received; transfers and card payments move money between
 * your own accounts; fees and interest are their own spending category. Refunds and
 * reimbursements are left to the merchant so they sit with the purchase they relate to.
 */
export function typeCategory(
  type: Transaction["type"],
): "Income" | "Transfers" | "Fees & Interest" | undefined {
  switch (type) {
    case "income":
    case "reward":
      return "Income";
    case "internal_transfer":
    case "credit_card_payment":
      return "Transfers";
    case "fee":
    case "interest":
      return "Fees & Interest";
    default:
      return undefined;
  }
}
/**
 * Whether a merchant rule's category may file a row of this type. Rules stay on their side of
 * the line: an Income or Transfers rule files only income, reward, transfer and card-payment
 * rows; a spending rule files every other type (refunds and reimbursements included, since they
 * sit with their purchase) and never moves money received or transferred. Used by `classify`
 * and by refiling past rows, so both agree. Your own choice on a row is not limited by this.
 */
export function ruleFits(category: string, type: Transaction["type"]): boolean {
  const isNonSpending = (c: string | undefined) =>
    (nonSpendingCategories as readonly (string | undefined)[]).includes(c);
  return isNonSpending(category) === isNonSpending(typeCategory(type));
}
export function classify(input: TransactionInput, rules: Rule[] = []) {
  const merchant = normalizeMerchant(input.merchant ?? input.description),
    d = input.description;
  let type = input.type;
  if (!type) {
    if (
      /credit.?card.*pay|card payment|payment.*thank|autopay.*payment/i.test(d)
    )
      type = "credit_card_payment";
    else if (/\btransfer\b|\bxfer\b/i.test(d)) type = "internal_transfer";
    else if (/cashback|cash back|reward/i.test(d)) type = "reward";
    else if (/reimburs/i.test(d)) type = "reimbursement";
    else if (/refund|return.*credit/i.test(d)) type = "refund";
    else if (/interest charge|purchase interest/i.test(d)) type = "interest";
    else if (
      /late fee|overdraft|annual fee|atm fee|foreign transaction fee/i.test(d)
    )
      type = "fee";
    else type = input.direction === "credit" ? "income" : "expense";
  }
  const rule = rules.find(
    (r) => r.active && r.pattern === merchant.toLowerCase(),
  );
  // Category path, most trusted first (documented in AI_PIPELINE.md):
  // 1 your choice, 2 your learned rule (only on its side of the line, see `ruleFits`), 3 the
  // type's own category (Income, Transfers, Fees & Interest), 4 a confident bank category (a keyword in the same family refines it),
  // 5 the app's keywords, 6 a less certain bank category, 7 Other for a refund or
  // reimbursement with no merchant match, 8 Other for review.
  // Keywords, bank categories and rules never put a spending row into Income or Transfers, or
  // money received or transferred into a spending category; only your own choice can.
  // Optional AI suggestions happen later, on request, and always need your confirmation.
  const bank = input.bankCategory?.category
      ? {
          category: input.bankCategory.category,
          confidence: input.bankCategory.confidence,
        }
      : undefined,
    keyword = keywords.find(([p]) => p.test(merchant + " " + d))?.[1];
  const byType = typeCategory(type);
  let category: string, source: string, certainty: number;
  if (input.category)
    [category, source, certainty] = [input.category, "user", 1];
  else if (rule && ruleFits(rule.category, type))
    [category, source, certainty] = [rule.category, "rule", 1];
  else if (byType) [category, source, certainty] = [byType, "type", 0.96];
  else if (bank && bank.confidence >= 0.9)
    [category, source, certainty] =
      keyword && sameFamily(keyword, bank.category)
        ? [keyword, "keyword", 0.96]
        : [bank.category, "bank", bank.confidence];
  else if (keyword) [category, source, certainty] = [keyword, "keyword", 0.96];
  else if (bank)
    [category, source, certainty] = [bank.category, "bank", bank.confidence];
  else if (!spendingTypes.has(type))
    [category, source, certainty] = ["Other", "type", 0.96];
  else [category, source, certainty] = ["Other", "review", 0.4];
  const confidence = Math.min(input.confidence, certainty);
  return {
    merchant: rule?.merchant ?? merchant,
    type,
    category,
    confidence,
    classificationSource: source,
    bankCategory: input.bankCategory?.label ?? null,
    review: confidence < 0.7,
    reviewReason:
      confidence < 0.7
        ? source === "bank"
          ? "The bank was unsure about this category. Confirm it."
          : "Confirm the merchant, category, and transaction type"
        : null,
  };
}
export function duplicateCandidate(
  input: TransactionInput,
  existing: Transaction[],
): { transaction: Transaction; exact: boolean } | null {
  const merchant = normalizeMerchant(input.description).toLowerCase();
  const matches = existing.filter(
    (t) =>
      !t.removed &&
      !t.duplicateOf &&
      t.accountId === input.accountId &&
      t.amountCents === input.amountCents &&
      t.currency === input.currency &&
      t.direction === input.direction &&
      t.pending === input.pending &&
      Math.abs(Date.parse(t.date) - Date.parse(input.date)) <= 3 * 86400000 &&
      normalizeMerchant(t.description).toLowerCase() === merchant,
  );
  // Never merge repeated purchases from the same source merely because their attributes coincide.
  const cross = matches.filter((t) => t.sourceType !== input.sourceType);
  if (cross.length !== 1)
    return cross.length ? { transaction: cross[0], exact: false } : null;
  return {
    transaction: cross[0],
    exact: cross[0].date === input.date && input.confidence >= 0.9,
  };
}
