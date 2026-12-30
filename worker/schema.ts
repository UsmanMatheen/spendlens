import {
  sqliteTable,
  text,
  integer,
  real,
  index,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import type { Split } from "../shared/types";
const id = () => text("id").primaryKey();
const uid = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });
export const user = sqliteTable("users", {
  id: id(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" })
    .notNull()
    .default(false),
  image: text("image"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
export const session = sqliteTable(
  "sessions",
  {
    id: id(),
    userId: uid(),
    token: text("token").notNull().unique(),
    expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
  },
  (t) => [index("session_user").on(t.userId)],
);
export const account = sqliteTable("auth_accounts", {
  id: id(),
  userId: uid(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: integer("access_token_expires_at", {
    mode: "timestamp_ms",
  }),
  refreshTokenExpiresAt: integer("refresh_token_expires_at", {
    mode: "timestamp_ms",
  }),
  scope: text("scope"),
  password: text("password"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
export const verification = sqliteTable("verifications", {
  id: id(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }),
});
export const auth_rate_limits = sqliteTable("auth_rate_limits", {
  id: id(),
  key: text("key").notNull().unique(),
  count: integer("count").notNull(),
  lastRequest: integer("last_request").notNull(),
});
export const plaidItems = sqliteTable(
  "plaid_items",
  {
    id: id(),
    userId: uid(),
    providerId: text("provider_id").notNull().unique(),
    encryptedToken: text("encrypted_token"),
    institution: text("institution").notNull(),
    status: text("status").notNull().default("connected"),
    cursor: text("cursor"),
    lastSync: text("last_sync"),
    lastSuccess: text("last_success"),
    lastWebhook: text("last_webhook"),
    syncError: text("sync_error"),
    consentExpiration: text("consent_expiration"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("plaid_user").on(t.userId)],
);
export const accounts = sqliteTable(
  "accounts",
  {
    id: id(),
    userId: uid(),
    plaidItemId: text("plaid_item_id").references(() => plaidItems.id),
    plaidAccountId: text("plaid_account_id").unique(),
    name: text("name").notNull(),
    institution: text("institution").notNull(),
    type: text("type").notNull(),
    mask: text("mask"),
    currency: text("currency").notNull().default("USD"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    excluded: integer("excluded", { mode: "boolean" }).notNull().default(false),
    source: text("source").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("account_user").on(t.userId)],
);
export const imports = sqliteTable(
  "imports",
  {
    id: id(),
    userId: uid(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    filename: text("filename").notNull(),
    hash: text("hash").notNull(),
    sourceType: text("source_type").notNull(),
    status: text("status").notNull(),
    rows: text("rows", { mode: "json" }).$type<unknown[]>().notNull(),
    report: text("report", { mode: "json" }).$type<Record<string, unknown>>(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [
    uniqueIndex("import_user_hash").on(t.userId, t.hash),
    index("import_user_date").on(t.userId, t.createdAt),
  ],
);
export const transactions = sqliteTable(
  "transactions",
  {
    id: id(),
    userId: uid(),
    accountId: text("account_id")
      .notNull()
      .references(() => accounts.id),
    date: text("date").notNull(),
    postedDate: text("posted_date"),
    description: text("description").notNull(),
    merchant: text("merchant").notNull(),
    /** Plaid's merchant identity (`merchant_entity_id`): one id for every name variant of a merchant. */
    merchantEntityId: text("merchant_entity_id"),
    amountCents: integer("amount_cents").notNull(),
    personalCents: integer("personal_cents").notNull(),
    currency: text("currency").notNull(),
    direction: text("direction").$type<"debit" | "credit">().notNull(),
    type: text("type")
      .$type<import("../shared/types").Transaction["type"]>()
      .notNull(),
    category: text("category").notNull(),
    pending: integer("pending", { mode: "boolean" }).notNull().default(false),
    excluded: integer("excluded", { mode: "boolean" }).notNull().default(false),
    removed: integer("removed", { mode: "boolean" }).notNull().default(false),
    review: integer("review", { mode: "boolean" }).notNull().default(false),
    reviewReason: text("review_reason"),
    duplicateOf: text("duplicate_of"),
    confidence: real("confidence").notNull(),
    classificationSource: text("classification_source").notNull(),
    bankCategory: text("bank_category"),
    sourceType: text("source_type")
      .$type<import("../shared/types").Transaction["sourceType"]>()
      .notNull(),
    sourceId: text("source_id"),
    notes: text("notes").notNull().default(""),
    tags: text("tags", { mode: "json" }).$type<string[]>().notNull(),
    split: text("split", { mode: "json" }).$type<Split>().notNull(),
    recurring: integer("recurring", { mode: "boolean" })
      .notNull()
      .default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [
    index("tx_user_date").on(t.userId, t.date),
    index("tx_user_account_date").on(t.userId, t.accountId, t.date),
    index("tx_user_category_date").on(t.userId, t.category, t.date),
    index("tx_user_merchant").on(t.userId, t.merchant),
    index("tx_user_merchant_entity").on(t.userId, t.merchantEntityId),
    uniqueIndex("tx_source_id").on(t.userId, t.sourceType, t.sourceId),
  ],
);
export const sources = sqliteTable(
  "transaction_sources",
  {
    id: id(),
    userId: uid(),
    transactionId: text("transaction_id")
      .notNull()
      .references(() => transactions.id, { onDelete: "cascade" }),
    sourceType: text("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    importId: text("import_id").references(() => imports.id, {
      onDelete: "set null",
    }),
    filename: text("filename"),
    page: integer("page"),
    confidence: real("confidence").notNull(),
  },
  (t) => [
    uniqueIndex("source_identity").on(t.userId, t.sourceType, t.sourceId),
    index("source_tx").on(t.transactionId),
  ],
);
export const rules = sqliteTable(
  "merchant_rules",
  {
    id: id(),
    userId: uid(),
    pattern: text("pattern").notNull(),
    merchant: text("merchant").notNull(),
    /** Plaid's merchant identity, when the rule was learned on a bank row that had one. */
    merchantEntityId: text("merchant_entity_id"),
    category: text("category").notNull(),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    timesApplied: integer("times_applied").notNull().default(0),
  },
  (t) => [
    uniqueIndex("rule_pattern").on(t.userId, t.pattern),
    // One rule per merchant identity. SQLite unique indexes allow many NULLs (text-only rules).
    uniqueIndex("rule_entity").on(t.userId, t.merchantEntityId),
  ],
);
export const budgets = sqliteTable(
  "budgets",
  {
    id: id(),
    userId: uid(),
    month: text("month").notNull(),
    category: text("category").notNull(),
    amountCents: integer("amount_cents").notNull(),
    fixed: integer("fixed", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [uniqueIndex("budget_unique").on(t.userId, t.month, t.category)],
);
export const people = sqliteTable("people", {
  id: id(),
  userId: uid(),
  name: text("name").notNull(),
});
export const participants = sqliteTable("transaction_participants", {
  id: id(),
  userId: uid(),
  transactionId: text("transaction_id")
    .notNull()
    .references(() => transactions.id, { onDelete: "cascade" }),
  personId: text("person_id")
    .notNull()
    .references(() => people.id),
  amountCents: integer("amount_cents").notNull(),
  direction: text("direction").notNull().default("owed_to_me"),
  settled: integer("settled", { mode: "boolean" }).notNull().default(false),
  settlementId: text("settlement_id"),
});
export const refundLinks = sqliteTable("refund_links", {
  id: id(),
  userId: uid(),
  refundId: text("refund_id")
    .notNull()
    .unique()
    .references(() => transactions.id, { onDelete: "cascade" }),
  purchaseId: text("purchase_id")
    .notNull()
    .references(() => transactions.id, { onDelete: "cascade" }),
});
export const goals = sqliteTable("goals", {
  id: id(),
  userId: uid(),
  name: text("name").notNull(),
  category: text("category").notNull(),
  targetCents: integer("target_cents").notNull(),
  month: text("month").notNull(),
});
export const preferences = sqliteTable("user_preferences", {
  userId: uid().primaryKey(),
  weekStart: integer("week_start").notNull().default(1),
  excludeFixedNoSpend: integer("exclude_fixed_no_spend", { mode: "boolean" })
    .notNull()
    .default(false),
  onboarded: integer("onboarded", { mode: "boolean" }).notNull().default(false),
});
export const snapshots = sqliteTable(
  "monthly_snapshots",
  {
    id: id(),
    userId: uid(),
    month: text("month").notNull(),
    facts: text("facts", { mode: "json" })
      .$type<Record<string, unknown>>()
      .notNull(),
    createdAt: text("created_at").notNull(),
    stale: integer("stale", { mode: "boolean" }).notNull().default(false),
  },
  (t) => [index("snapshot_user_month").on(t.userId, t.month)],
);
export const audit = sqliteTable("audit_log", {
  id: id(),
  userId: uid(),
  action: text("action").notNull(),
  entityId: text("entity_id").notNull(),
  details: text("details", { mode: "json" })
    .$type<Record<string, unknown>>()
    .notNull(),
  createdAt: text("created_at").notNull(),
});
export const usage = sqliteTable("ai_usage", {
  id: id(),
  userId: uid(),
  operation: text("operation").notNull(),
  success: integer("success", { mode: "boolean" }).notNull(),
  createdAt: text("created_at").notNull(),
});
export const rateLimits = sqliteTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  expires: integer("expires").notNull(),
});
export const webhooks = sqliteTable("webhooks", {
  hash: text("hash").primaryKey(),
  itemId: text("item_id").notNull(),
  createdAt: text("created_at").notNull(),
});
