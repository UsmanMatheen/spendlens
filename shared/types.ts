import { z } from "zod";
export const categories = [
  "Groceries",
  "Meat & Seafood",
  "Restaurants",
  "Fast Food",
  "Coffee",
  "Delivery",
  "Snacks",
  "Work Food",
  "Gas",
  "Parking",
  "Tolls",
  "Ride Share",
  "Public Transit",
  "Vehicle Maintenance",
  "Vehicle Insurance",
  "Rent",
  "Electricity",
  "Gas Utility",
  "Water",
  "Internet",
  "Phone",
  "Home Supplies",
  "Movies",
  "Events",
  "Gaming",
  "Streaming",
  "Recreation",
  "Amazon",
  "Clothing",
  "Electronics",
  "Personal Items",
  "Household",
  "Gym",
  "Pharmacy",
  "Medical",
  "Dental",
  "Personal Care",
  "Travel",
  "Insurance",
  "Subscriptions",
  "Education",
  "Fees & Interest",
  "Gifts",
  "Charity",
  "Income",
  "Transfers",
  "Other",
] as const;
export const categorySchema = z.enum(categories);
/**
 * Categories that are never spending. The transaction type sets them (see `typeCategory` in
 * ledger.ts) and decides how a row counts, so budgets, goals and spending pickers leave them out.
 */
export const nonSpendingCategories = ["Income", "Transfers"] as const;
export const spendingCategories = categories.filter(
  (c): c is Exclude<(typeof categories)[number], "Income" | "Transfers"> =>
    !(nonSpendingCategories as readonly string[]).includes(c),
);
export const spendingCategorySchema = z.enum(
  spendingCategories as [
    (typeof spendingCategories)[number],
    ...(typeof spendingCategories)[number][],
  ],
);
export const sourceSchema = z.enum([
  "plaid",
  "csv",
  "pdf",
  "screenshot",
  "receipt",
  "manual",
]);
export const typeSchema = z.enum([
  "expense",
  "income",
  "credit_card_payment",
  "internal_transfer",
  "refund",
  "reward",
  "reimbursement",
  "fee",
  "interest",
]);
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(
    (v) =>
      !Number.isNaN(Date.parse(v)) &&
      new Date(v).toISOString().slice(0, 10) === v,
    "Enter a valid date",
  );
export const monthSchema = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const centsSchema = z.number().int().min(0).max(100_000_000_00);
export const transactionInput = z.object({
  accountId: z.string().min(1).max(100),
  date: dateSchema,
  postedDate: dateSchema.nullable().optional(),
  description: z.string().trim().min(1).max(500),
  merchant: z.string().trim().min(1).max(200).optional(),
  /** Plaid's `merchant_entity_id`. Kept only for bank-sync rows (`ingest` drops it otherwise). */
  merchantEntityId: z.string().trim().min(1).max(200).optional(),
  amountCents: centsSchema,
  currency: z.literal("USD").default("USD"),
  direction: z.enum(["debit", "credit"]).default("debit"),
  type: typeSchema.optional(),
  category: categorySchema.optional(),
  /** The bank's or Plaid's own category: raw label plus its SpendLens mapping. Never the user's choice. */
  bankCategory: z
    .object({
      label: z.string().trim().min(1).max(100),
      category: categorySchema.optional(),
      confidence: z.number().min(0).max(1),
    })
    .optional(),
  pending: z.boolean().default(false),
  notes: z.string().max(2000).default(""),
  tags: z.array(z.string().trim().min(1).max(40)).max(15).default([]),
  confidence: z.number().min(0).max(1).default(1),
  sourceType: sourceSchema.default("manual"),
  sourceId: z.string().max(200).optional(),
  sourcePage: z.number().int().positive().optional(),
});
export type TransactionInput = z.infer<typeof transactionInput>;
export const splitSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("mine") }),
  z.object({ mode: z.literal("others") }),
  z.object({
    mode: z.literal("equal"),
    count: z.number().int().min(2).max(100),
  }),
  z.object({
    mode: z.literal("percent"),
    basisPoints: z.number().int().min(0).max(10000),
  }),
  z.object({ mode: z.literal("amount"), amountCents: centsSchema }),
]);
export type Split = z.infer<typeof splitSchema>;
export interface Transaction {
  id: string;
  userId: string;
  accountId: string;
  date: string;
  postedDate: string | null;
  description: string;
  merchant: string;
  /** Plaid's merchant identity: the same id for every name variant ("AMZN Mktp US*2K4", "Amazon.com"). Null for imported, hand-added and older rows. */
  merchantEntityId: string | null;
  amountCents: number;
  personalCents: number;
  currency: string;
  direction: "debit" | "credit";
  type: z.infer<typeof typeSchema>;
  category: string;
  pending: boolean;
  excluded: boolean;
  removed: boolean;
  review: boolean;
  reviewReason: string | null;
  duplicateOf: string | null;
  confidence: number;
  classificationSource: string;
  /** Raw category from the bank or Plaid, for example FOOD_AND_DRINK_FAST_FOOD. */
  bankCategory: string | null;
  sourceType: z.infer<typeof sourceSchema>;
  sourceId: string | null;
  notes: string;
  tags: string[];
  split: Split;
  recurring: boolean;
  createdAt: string;
  updatedAt: string;
  sources?: Source[];
  accountName?: string;
}
export interface Source {
  id: string;
  transactionId: string;
  sourceType: string;
  sourceId: string;
  importId: string | null;
  filename: string | null;
  page: number | null;
  confidence: number;
}
export interface Account {
  id: string;
  userId: string;
  plaidItemId: string | null;
  plaidAccountId: string | null;
  name: string;
  institution: string;
  type: string;
  mask: string | null;
  currency: string;
  active: boolean;
  excluded: boolean;
  source: string;
  createdAt: string;
}
export interface Budget {
  id: string;
  userId: string;
  month: string;
  category: string;
  amountCents: number;
  fixed: boolean;
}
export interface Rule {
  id: string;
  userId: string;
  pattern: string;
  merchant: string;
  /** Set when learned on a bank row with a Plaid merchant identity: the rule then matches every name the bank uses for this merchant, and its pattern still matches imported rows by name. */
  merchantEntityId?: string | null;
  category: string;
  active: boolean;
  timesApplied: number;
}
export interface Recurring {
  merchant: string;
  category: string;
  amountCents: number;
  personalCents: number;
  nextDate: string;
  cadence: "monthly" | "weekly" | "annual";
  confidence: "confirmed" | "estimated";
  priceChangeCents: number;
  transactionIds: string[];
}
export const querySchema = z
  .object({
    intent: z.enum(["list", "aggregate", "compare"]).default("aggregate"),
    metric: z.enum(["personal", "gross"]).default("personal"),
    category: categorySchema.optional(),
    merchant: z.string().max(100).optional(),
    from: dateSchema,
    to: dateSchema,
    minCents: centsSchema.optional(),
    tag: z.string().max(40).optional(),
    // Only money-out spending rows (expense, fee, interest): never refunds or credits.
    charges: z.boolean().optional(),
    // Listed rows newest first (default) or largest first.
    sort: z.enum(["date", "amount"]).optional(),
  })
  .strict()
  .refine((v) => v.from <= v.to, "Invalid date range");
export type FinancialQuery = z.infer<typeof querySchema>;
