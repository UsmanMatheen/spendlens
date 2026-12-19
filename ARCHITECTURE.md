# Architecture

```mermaid
flowchart LR
  Browser[React application] --> Auth[Better Auth / Hono]
  Browser --> Local[Local CSV and PDF extraction]
  Local --> Preview[Import preview]
  Auth --> Writer[Per-user Durable Object]
  Preview --> Writer
  Plaid[Plaid signed webhooks] --> Verify[Signature and replay checks]
  Verify --> Writer
  Cron[Scheduled polling] --> Writer
  Writer --> Ledger[(D1 canonical ledger)]
  Writer --> Provider[Plaid provider]
  Writer --> AI[Optional Workers AI]
  Ledger --> Facts[Deterministic analytics]
  Facts --> Browser
```

One Worker serves the same-origin API and static frontend. Vite proxies `/api` to Wrangler during development. The browser receives normalized account and transaction records, never Plaid access tokens or model credentials.

Better Auth uses a Drizzle SQLite adapter and D1-backed users, credential accounts, sessions, verification records, and rate limits. Public requests determine ownership from the session. Mutations are forwarded to the user's Durable Object, which processes them serially. The trusted internal identity exists only in the server binding environment. Public internal routes are rejected. Authentication writes use a separate Durable Object so password hashing is not constrained by the short frontend Worker CPU allowance.

D1 is the durable financial database. Durable Object memory queues coordinate writes and do not serve as the financial source of truth. Database uniqueness constraints and atomic D1 batches protect source identity independently of the queue. An interrupted sync can replay safely because the cursor advances only after all normalized mutations succeed.

`shared/` contains the money, ledger, import, validation, and analytical functions. The server performs financial calculations; the browser renders returned facts and formats cents for display. UI estimates of an individual split use the same pure money module. No LLM computes a total.

`AccountDataProvider` abstracts Plaid connection and synchronization operations. Plaid-specific records terminate at `worker/plaid.ts`. `AIProvider` abstracts extraction, classification, merchant normalization, query parsing, embeddings, and wording.

The ingestion context preloads user-owned records once and batches writes to avoid one network query per transaction. Individual statements remain below D1's bound-parameter limit. Canonical records have many source records. Bank-posted data is preferred, while user-confirmed categories, notes, tags, exclusions, and splits persist through synchronization. Automatic account removal marks the account inactive; it does not erase history.

Transaction lists use server pagination (30 by default, 100 maximum). Analytics read a bounded 13-month history on the server and return aggregates. TanStack Query caches responses and invalidates them after mutations. Pages use dynamic imports; PDF parsing and charting are separate build chunks. There are no fake API fallback values.

Known boundaries: bulk historical jobs run within a request, with idempotent recovery after interruptions; there is no distributed background import queue. Very large histories should move aggregation to incremental monthly tables and background jobs after measuring actual workload. There is no cross-currency consolidation. UTC determines the current reporting cutoff.
