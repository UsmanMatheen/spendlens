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
/**
 * Spending for a set of rows, floored at zero per category. A category whose refunds exceed
 * its purchases spent nothing: the excess is `netRefundCents`, never negative spending.
 * `spentCents` is the sum of the floored categories, and `spentCents - netRefundCents` is the
 * raw net (`total`), so periods still add up. Every figure shown as spending uses this.
 */
export function spending(
  ts: Transaction[],
  personal = true,
  includePending = false,
) {
  const net = new Map<string, number[]>();
  for (const t of ts) {
    const amount = spend(t, personal, includePending);
    if (amount) net.set(t.category, [...(net.get(t.category) ?? []), amount]);
  }
  const byCategory = new Map<string, number>(),
    spent: number[] = [],
    refunded: number[] = [];
  for (const [category, amounts] of net) {
    const value = sum(amounts);
    byCategory.set(category, Math.max(0, value));
    (value > 0 ? spent : refunded).push(Math.abs(value));
  }
  return { spentCents: sum(spent), netRefundCents: sum(refunded), byCategory };
}
/** Floored spending (`spending(...).spentCents`). */
export const spent = (
  ts: Transaction[],
  personal = true,
  includePending = false,
) => spending(ts, personal, includePending).spentCents;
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
type TxType = Transaction["type"];
/**
 * Types a row's direction rules out. Money going out is never money back (refund,
 * reimbursement); money coming in is never spending (expense, fee, interest; that is a refund).
 * Income or a reward going out is allowed: it is a reversal, such as a payroll clawback, and
 * reduces income. Transfers go either way.
 */
const notOnDebit: readonly TxType[] = ["refund", "reimbursement"],
  notOnCredit: readonly TxType[] = ["expense", "fee", "interest"];
/**
 * Keeps a row's category and type coherent when you edit one of them (documented in
 * FINANCIAL_CALCULATIONS.md, "Category and type"). The type decides how a row counts, so a
 * category can never say one thing while the type counts another.
 * - Choosing Income makes the type income (a reward stays a reward); Transfers makes it an
 *   own-account transfer (a card payment stays one). Other says nothing and changes no type.
 * - Choosing any other category on an income or transfer row is refused: it would silently
 *   make the row spending (a salary under Groceries would be a $2,500 refund). Changing the type
 *   to Refund or Expense together with the category is allowed.
 * - Choosing a type moves a category that no longer fits (or was Other, or the old type's own
 *   category) to the new type's own category, or Other.
 * - Money going out is never a refund or reimbursement, and money coming in is never an
 *   expense, fee or interest. Income going out is an income reversal and reduces income.
 *   Changing both to things that contradict is refused.
 * Values equal to the stored ones are not changes (the edit form sends every field). A row that
 * neither edit touches is never refused, even if older data left it mismatched.
 */
export function reconcileEdit(
  row: { direction: "debit" | "credit"; type: TxType; category: string },
  change: { type?: TxType; category?: string },
): { type: TxType; category: string } | { error: string } {
  const typeChanged = change.type !== undefined && change.type !== row.type,
    categoryChanged =
      change.category !== undefined && change.category !== row.category;
  if (!typeChanged && !categoryChanged)
    return { type: row.type, category: row.category };
  let type = typeChanged ? change.type! : row.type,
    category = categoryChanged ? change.category! : row.category;
  const fits = (c: string, t: TxType) => c === "Other" || ruleFits(c, t);
  if (categoryChanged && !typeChanged) {
    if (category === "Income")
      type = type === "income" || type === "reward" ? type : "income";
    else if (category === "Transfers")
      type =
        type === "internal_transfer" || type === "credit_card_payment"
          ? type
          : "internal_transfer";
    else if (!fits(category, type))
      // Never silently turn income or a transfer into spending: a salary filed under
      // Groceries would become a refund larger than anything bought. The type changes first.
      return {
        error: `${type === "income" || type === "reward" ? "Income" : "A transfer"} can't be filed under a spending category. ${
          row.direction === "credit"
            ? "If this is money back from a purchase, change the type to Refund first."
            : "If this was a purchase, change the type to Expense first."
        }`,
      };
  }
  if (typeChanged && !categoryChanged) {
    if (
      category === "Other" ||
      category === typeCategory(row.type) ||
      !fits(category, type)
    )
      category = typeCategory(type) ?? "Other";
  }
  const label = type.replace(/_/g, " ");
  if (
    type !== row.type &&
    row.direction === "debit" &&
    notOnDebit.includes(type)
  )
    return {
      error: `This transaction is money going out, so its type can't be ${label}. Choose expense, fee, interest, income or a transfer.`,
    };
  if (
    type !== row.type &&
    row.direction === "credit" &&
    notOnCredit.includes(type)
  )
    return {
      error: `This transaction is money coming in, so its type can't be ${label}. Choose refund for money back from a purchase, income, or a transfer.`,
    };
  if (!fits(category, type)) return mismatch(category, type);
  return { type, category };
}
const mismatch = (category: string, type: TxType) => ({
  error: `${category} doesn't go with the type ${type.replace(/_/g, " ")}. Income goes with income or rewards, Transfers with transfers or card payments, and every other category with spending, refunds or reimbursements.`,
});
/**
 * The same rules as `reconcileEdit`, for a transaction you add by hand. The starting point is
 * what a row of that direction is without a choice: an expense going out, income coming in.
 * - A type you choose is checked against the direction (no refund going out, no expense
 *   coming in), with the same refusals as an edit.
 * - A category alone moves the type as an edit does (Income, Transfers) or is refused (a
 *   spending category on money coming in needs the type Refund).
 * - A type and a category chosen together must agree; neither silently moves the other.
 * Returns the type and category to save as your choice; undefined leaves it to `classify`.
 */
export function reconcileCreate(
  direction: "debit" | "credit",
  choice: { type?: TxType; category?: string },
): { type?: TxType; category?: string } | { error: string } {
  const base: TxType = direction === "credit" ? "income" : "expense";
  if (choice.type === undefined) {
    if (choice.category === undefined) return {};
    // An empty stored category makes any category a change, judged against the base type.
    return reconcileEdit(
      { direction, type: base, category: "" },
      { category: choice.category },
    );
  }
  const typed = reconcileEdit(
    { direction, type: base, category: typeCategory(base) ?? "Other" },
    { type: choice.type },
  );
  if ("error" in typed) return typed;
  if (choice.category === undefined) return { type: typed.type };
  if (choice.category !== "Other" && !ruleFits(choice.category, typed.type))
    return mismatch(choice.category, typed.type);
  return { type: typed.type, category: choice.category };
}
// Paying a card balance, in the wording banks and card issuers use on statements. An autopay
// or e-pay alone is not enough (utilities, phone and insurance bills use the same words), so
// it must name a card or a card issuer. Loans, mortgages and insurance are never card payments.
const cardIssuers =
  /\b(chase|citi|citibank|amex|american express|discover|capital one|barclay(card|s)?|synchrony|apple card)\b/i;
const payWords =
  /\b(autopay|auto pay|e-?pay(ment)?|online (payment|pmt)|crcardpmt|card ?pmt)\b/i;
const cardPayment: RegExp[] = [
  /credit.?card.*pay/i,
  /\bcard payment\b/i,
  /payment.*thank/i,
  /^\s*(autopay|automatic) payment\b/i,
  /\b(card|crd|cc)\b.{0,20}\b(autopay|auto pay|e-?pay(ment)?|online (payment|pmt)|payment)\b/i,
  /\bpayment to\b.{0,30}\b(card|crd)\b/i,
  /crcardpmt/i,
];
export function isCardPayment(description: string): boolean {
  if (/mortgage|\bloan\b|\blease\b|insurance/i.test(description)) return false;
  return (
    cardPayment.some((p) => p.test(description)) ||
    (cardIssuers.test(description) && payWords.test(description))
  );
}
/** The rule key for a merchant name: the normalized name `classify` compares rules against. */
export const rulePattern = (merchant: string) =>
  normalizeMerchant(merchant).toLowerCase();
type RuleKey = Pick<Rule, "pattern" | "merchantEntityId">;
/**
 * The active rule that speaks for a row: one learned for its Plaid merchant identity first (so
 * "AMZN Mktp US*2K4" and "Amazon.com" share it), then one for its merchant name. Rows without an
 * identity (imports, hand-added, older bank rows) match by name only. Whether the rule may file
 * the row is still `ruleFits`.
 */
export function findRule<R extends RuleKey & { active: boolean }>(
  rules: R[],
  row: { merchantEntityId?: string | null; pattern: string },
): R | undefined {
  return (
    (row.merchantEntityId
      ? rules.find(
          (r) => r.active && r.merchantEntityId === row.merchantEntityId,
        )
      : undefined) ?? rules.find((r) => r.active && r.pattern === row.pattern)
  );
}
export interface LearnedRule {
  /** The existing rule to update; undefined means insert a new one. */
  id?: string;
  pattern: string;
  merchant: string;
  category: string;
  merchantEntityId: string | null;
}
/**
 * What "remember this" saves, without ever making two rules for one merchant:
 * - the rule already learned for the row's merchant identity is updated (its pattern is kept);
 * - else the rule with the same name is updated, and gains the identity if it had none;
 * - else a new rule is made, with the identity when the row has one.
 */
export function learnRule(
  rules: (RuleKey & { id: string })[],
  learned: {
    pattern: string;
    merchant: string;
    category: string;
    merchantEntityId?: string | null;
  },
): LearnedRule {
  const entity = learned.merchantEntityId || null,
    byEntity = entity
      ? rules.find((r) => r.merchantEntityId === entity)
      : undefined;
  if (byEntity)
    return {
      ...learned,
      id: byEntity.id,
      pattern: byEntity.pattern,
      merchantEntityId: entity,
    };
  const byPattern = rules.find((r) => r.pattern === learned.pattern);
  return {
    ...learned,
    id: byPattern?.id,
    merchantEntityId: byPattern?.merchantEntityId || entity,
  };
}
/**
 * Past rows a learned rule would refile: the ones it would speak for under `findRule` once saved
 * (its identity or its name, unless another rule owns the row's identity), not removed, not your
 * own choice, on the rule's side of the line (`ruleFits`), and not already filed by a rule under
 * that category. Preview and apply-to-past both use this, so their counts agree.
 */
export function ruleTargets(
  rules: (RuleKey & { id: string; active: boolean })[],
  learned: LearnedRule,
  rows: {
    id: string;
    merchant: string;
    merchantEntityId: string | null;
    category: string;
    classificationSource: string;
    type: Transaction["type"];
    removed: boolean;
  }[],
): string[] {
  const id = learned.id ?? "(new rule)",
    rule = { ...learned, id, active: true },
    after = learned.id
      ? rules.map((r) => (r.id === id ? rule : r))
      : [...rules, rule];
  return rows
    .filter(
      (t) =>
        !t.removed &&
        t.classificationSource !== "user" &&
        findRule(after, {
          merchantEntityId: t.merchantEntityId,
          pattern: rulePattern(t.merchant),
        })?.id === id &&
        ruleFits(learned.category, t.type) &&
        (t.category !== learned.category || t.classificationSource !== "rule"),
    )
    .map((t) => t.id);
}
export function classify(input: TransactionInput, rules: Rule[] = []) {
  const merchant = normalizeMerchant(input.merchant ?? input.description),
    d = input.description;
  let type = input.type;
  if (!type) {
    if (isCardPayment(d)) type = "credit_card_payment";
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
  const rule = findRule(rules, {
    merchantEntityId: input.merchantEntityId,
    pattern: merchant.toLowerCase(),
  });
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
/**
 * `classify` plus the refund step, for every path that files a new row (import preview, import
 * commit, bank sync, adding by hand), so they agree. A credit on a card account is a refund,
 * not income: classify again as a refund so the category follows its merchant instead of Income.
 * Only applies when no type was given.
 */
export function classifyOnAccount(
  input: TransactionInput,
  rules: Rule[],
  accountType: string,
) {
  const result = classify(input, rules);
  if (
    !input.type &&
    input.direction === "credit" &&
    accountType === "credit" &&
    result.type === "income"
  )
    return classify({ ...input, type: "refund" }, rules);
  return result;
}
/**
 * Whether a new refund with no matching purchase still needs you: only when nothing gave it a
 * category (not you, a rule, the merchant or the bank). A refund you filed yourself, or one the
 * refund step filed under its merchant's category, is not queued for review.
 */
export const refundNeedsReview = (c: {
  category: string;
  classificationSource: string;
}) => c.classificationSource !== "user" && c.category === "Other";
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
