# Plaid integration

Plaid is implemented behind `AccountDataProvider`; the app uses the REST API with a fixed API version header. See the current [Transactions API](https://plaid.com/docs/api/products/transactions/) and [Link flow](https://plaid.com/docs/link/). The supported environments are Sandbox and production; do not select the deprecated development environment. Real-account Trial eligibility, pricing, and limits belong to the user's Plaid agreement.

## Setup and flow

Add `PLAID_CLIENT_ID` and `PLAID_SECRET` to `.dev.vars` locally or Wrangler secrets remotely. Set `PLAID_ENV=sandbox`. Configure `PLAID_WEBHOOK_URL` to a publicly reachable HTTPS endpoint `/api/plaid/webhook`; localhost cannot receive provider webhooks.

Accounts → Connect with Plaid creates a short-lived Link token on the server. The browser opens the official Plaid Link component. It sends the public token to `/api/plaid/exchange`. The server exchanges it, encrypts the access token with AES-256-GCM and authenticated user identity as additional authenticated data, stores the Item, retrieves USD accounts, and starts synchronization. Bank usernames/passwords never enter SpendLens.

The encrypted token is not part of any client DTO, export, log, or diagnostics response. Keep the encryption key stable or re-connect affected Items after loss. Institution display names supplied by Link are treated as labels, never authorization evidence.

## Synchronization

`/transactions/sync` supplies added, modified, and removed events. Each Item stores its cursor. Pagination accumulates a complete update before applying it. A mutation-during-pagination error restarts from the original cursor; partial pages are discarded. Normalized mutations are idempotent and grouped into D1 batches. The cursor advances only after successful ledger writes. A failure retains the old cursor for safe replay.

Pending-to-posted replacement uses `pending_transaction_id` and retains user split/category/notes. Both source IDs remain traceable. A removed pending ID cannot remove its posted successor. Removed bank-only records become inactive; records with statement provenance remain visible with a review flag.

Manual Sync consumes incremental updates. It does not trigger the optional, potentially billable `/transactions/refresh` product call. `refreshConnection` is available in the provider abstraction for a future explicit product choice. A six-hour cron catches updates missed by webhooks. The UI shows last-success timestamps and never promises real-time banking.

## Merchant identity

Plaid sends `merchant_entity_id`, one id for every name a merchant appears under ("AMZN Mktp US*2K4" and "Amazon.com" share one). Sync stores it on the transaction as `merchant_entity_id`; it is absent or null for many rows (deposits, transfers, unknown merchants), and imported, hand-added and statement rows never have one (`ingest` ignores an id sent by a client for anything but a Plaid row). `merchant_name` already feeds the stored merchant name. `logo_url` and `website` are not stored.

Rows synced before migration `0003_merchant_entity` read null. `/transactions/sync` continues from the stored cursor and resends a row only when Plaid modifies it (a modified row arrives in full, so its id is filled in then); unchanged history is not resent, so older rows stay null until they change or the Item is connected again from scratch. Nothing depends on the backfill: rows without an id match rules and group by merchant name as before. How the id is used is described in AI_PIPELINE.md (rules) and FINANCIAL_CALCULATIONS.md (merchant grouping).

## Webhooks

The receiver verifies the `Plaid-Verification` ES256 JWT, obtains the verification JWK from Plaid, validates its lifetime, requires a recent `iat`, and compares the signed SHA-256 claim against the exact raw body bytes. It then resolves the Item server-side and forwards the event to that user's write coordinator. Body hashes make successful deliveries idempotent. Failed syncs do not consume the replay marker. Transaction sync is triggered only by `SYNC_UPDATES_AVAILABLE`, avoiding legacy webhook loops.

See Plaid's [verification procedure](https://plaid.com/docs/api/webhooks/webhook-verification/) and [migration/pagination guidance](https://plaid.com/docs/transactions/sync-migration/).

## Reconnect and disconnect

Login-required and invalid-token errors show an actionable reconnect state. Update-mode Link reuses the encrypted access token on the server; successful reauthentication triggers sync. A disconnect calls `/item/remove`, removes the token, and marks all Item accounts inactive. The user explicitly chooses Keep History or Delete Imported History. Connecting the same institution again reuses a kept account with the same type and last four digits (one kept from a disconnected connection, or a bank account brought back by a backup restore, which has no connection), and matches its kept rows to the new provider IDs so history is not counted twice. Independent statement-supported transactions survive the latter.

## Sandbox verification

Use the current [Plaid Sandbox guide](https://plaid.com/docs/sandbox/) and a Sandbox test institution. Standard test institutions commonly support the documented `user_good` / `pass_good` test flow; follow the selected institution's current prompts.

- Successful connection: open Link with Sandbox credentials and select a test institution/accounts.
- Initial history: wait for `SYNC_UPDATES_AVAILABLE`, then inspect account timestamps and the ledger.
- Deterministic API fixtures: `/sandbox/public_token/create` can create a Transactions Item, followed by the normal exchange endpoint.
- Added/modified/removed data: use the Sandbox transaction test mechanisms documented for your Item and call Sync.
- Webhook delivery: `/sandbox/item/fire_webhook` can send `SYNC_UPDATES_AVAILABLE` to your configured public webhook.
- Reconnect: `/sandbox/item/reset_login` places an Item into the login-required scenario; Sync, open Reconnect, and complete update mode.

Do not commit Sandbox secrets. `tests/plaid.test.ts` separately validates pagination retries, signed webhook rejection, initial/add/modify/remove events, pending replacement, and cursor preservation on failure using synthetic fixtures. `tests/fixtures/plaid-sandbox-sync.json` is a sync page in Sandbox's shape (with `merchant_entity_id`, logos and counterparties) that checks merchant identity capture and backfill. Live Sandbox testing remains a deployment step requiring your private credentials.
