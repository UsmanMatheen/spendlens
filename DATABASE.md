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

Version-1 JSON backup contains accounts, ledger rows, provenance, rules, budgets, people, participant shares, refunds, goals, preferences, snapshots, and import metadata. Provider connection IDs/tokens are removed. A future restore must validate the version, remap all IDs, derive ownership from the session, insert dependency order in atomic batches, and reconnect banks separately. The current UI exposes export only.
