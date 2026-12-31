# Database

`worker/schema.ts` is the Drizzle source; committed SQL files in `migrations/` are the deployable schema. D1/SQLite foreign keys and unique indexes enforce references and source identity.

| Table                                                           | Purpose                                                        |
| --------------------------------------------------------------- | -------------------------------------------------------------- |
| users, auth_accounts, sessions, verifications, auth_rate_limits | Better Auth credential/session storage                         |
| accounts                                                        | Owned financial accounts, masked identifiers, exclusion status |
| plaid_items                                                     | Encrypted tokens, provider IDs, cursors, sync/webhook health   |
| transactions                                                    | Canonical financial records in integer cents                   |
| transaction_sources                                             | Many source records per canonical transaction                  |
| imports                                                         | Hashes, metadata, staged preview rows, reconciliation results  |
| merchant_rules                                                  | User-confirmed normalized merchant/category rules              |
| budgets                                                         | Unique user/month/category plans                               |
| people, transaction_participants                                | Named shared-expense obligations and settlements               |
| refund_links                                                    | Refund-to-purchase relationships                               |
| goals                                                           | Monthly category or overall spending limits                    |
| user_preferences                                                | Week start, no-spend policy, onboarding                        |
| monthly_snapshots                                               | Historical aggregate facts and stale markers                   |
| audit_log                                                       | Financial edits and provider/import actions                    |
| ai_usage                                                        | Operation counts and success without private prompts           |
| rate_limits                                                     | Persistent request counters                                    |
| webhooks                                                        | Successfully processed event-body hashes                       |

Categories are a shared validated taxonomy. Tags and split policies are bounded JSON fields on transactions; recurring patterns, recommendations, and attention items are derived from current facts instead of stored as redundant authoritative tables. This keeps corrections reflected immediately and avoids stale financial copies.

Transaction indexes support user/date, user/account/date, user/category/date, user/merchant and user/merchant-identity queries. `transactions.merchant_entity_id` and `merchant_rules.merchant_entity_id` hold Plaid's merchant identity (nullable; see PLAID_INTEGRATION.md, "Merchant identity"); rules are unique per user/pattern and per user/merchant identity, and any number of rules may have no identity. Provider sources are unique per user/type/source ID. File hashes are unique per user. Budget keys are unique per user/month/category. Foreign keys cascade owned auxiliary records appropriately; import deletion explicitly preserves transactions with other sources.

Use `npm run db:generate` after schema changes, inspect the SQL, then `npm run db:migrate` locally. Use `npm run db:migrate:remote` only against the intended configured D1 instance. Run tests after each migration; tests execute all migrations in a fresh actual SQLite database. Prefer additive, nullable columns (`0003_merchant_entity` adds two with `ALTER TABLE ... ADD`, which rewrites no rows and is safe on existing data).

## Version-1 JSON backup and restore

`GET /api/export` writes `{ format: "spendlens", version: 1, exportedAt, accounts, transactions, sources, budgets, rules, people, participants, refundLinks, goals, preferences, snapshots, imports }`. Provider connection IDs and tokens are removed (`plaidItemId`/`plaidAccountId` are `null`); import metadata carries `accountId`, `sourceType` and `status` but never staged rows. Older version-1 files without those three import fields still restore: the account comes from the first transaction one of the import's sources points at, and an import with no such source is skipped.

`shared/backup.ts` validates a file before anything is written: JSON parsed without prototype keys (`__proto__`, `constructor`, `prototype` are refused), no credential or token keys or Plaid-token-shaped values, `format`/`version` exact, every row's shape and bounds (zod; unknown fields such as `userId` are dropped), at most 10 MB and per-entity row caps, unique ids, unique source identities/rule patterns/budget keys/import hashes, and every reference (`accountId`, `transactionId`, `duplicateOf`, `importId`, `personId`, `settlementId`, refund ids) pointing at a row in the same file.

`worker/restore.ts` plans the whole restore (`planRestore`) and runs it as **one D1 batch** (a single transaction) with the audit entry (`backup.restored`) and cache invalidation, so a failure leaves the ledger unchanged. Every id is new; every row gets the session user's id. Insert order: accounts, import metadata (provenance references it), transactions, provenance, rules, budgets, people, participant shares, refund links, goals, preferences, snapshots. Restored snapshots are marked stale.

| Mode      | Behavior                                                                                                                                                                                                                                                                                                       |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `replace` | Deletes the user's ledger rows (transactions, provenance, imports, rules, budgets, people, shares, refund links, goals, preferences, snapshots, and accounts not linked to a bank connection), then imports. Users, sessions, auth accounts, `plaid_items`, bank-linked accounts, audit log and AI usage stay. |
| `merge`   | Keeps everything and inserts only rows whose identity the user does not have (below).                                                                                                                                                                                                                          |

Identity used to match existing rows (merge; replace matches only against surviving bank-linked accounts):

- Account: name, institution, type, mask and currency (trimmed, case-insensitive). A match is reused, so restored bank history lands on a still-connected account.
- Transaction: (source type, source id) of the row, else any provenance record with that identity, else for non-bank rows a content fingerprint: mapped account, date, amount cents, direction and trimmed lower-case description. Each existing row absorbs at most one backup row, so two genuine identical rows on the same day both survive and a second merge skips both.
- Provenance: (source type, source id). Rules: pattern or merchant identity. Budgets: month and category. People: name, case-insensitive. Shares: transaction, person, amount and direction. Refund links: the refund. Goals: name, category and month. Imports: file hash. Preferences: kept if the user has any. Snapshots: one per month.

Bank connections and tokens are never restored. A bank-sourced account that does not match an existing one is created as a plain account (`plaidItemId` null) and listed in the response's `reconnect`; the user reconnects it in Accounts. Merging the same file twice inserts nothing the second time.
