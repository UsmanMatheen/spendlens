# Security

## Trust boundaries

All financial routes require a Better Auth session. Server code derives `userId`; client-provided user IDs cannot select ownership. Queries are parameterized through Drizzle, and owned-object helpers validate account/transaction references before writes. Cross-user account, transaction, import, budget, and provider access are covered by integration tests.

Write requests require the configured application Origin. Cookies are HTTP-only, SameSite=Lax, and Secure on HTTPS production origins. Better Auth supplies password hashing and session expiration. Passwords require at least 12 characters. Login/signup and financial mutations are rate-limited in D1. Password hashing executes in a Durable Object to accommodate its CPU requirements.

The per-user Durable Object receives identity only from the authenticated Worker or verified webhook/scheduler. Public `/api/internal/*` routes are rejected. Binding-internal environment flags are not request headers and cannot be set by a browser. Writes are serialized; source uniqueness and D1 atomic batches provide replay safety. Partial multi-batch work is idempotent, with the cursor/commit marker written last.

## Secrets and documents

Plaid tokens use AES-GCM with random 96-bit IVs, a 256-bit server key, and user identity as authenticated associated data. Secrets live in `.dev.vars` or Cloudflare secrets. They are absent from browser configuration and exports. Never rotate/delete the token encryption key without a migration or reconnect plan.

Documents are not retained. CSV/PDF extraction happens locally when possible. AI receives document contents only when explicitly needed for extraction. The API limits body sizes; image uploads require PNG/JPEG magic bytes and an 8 MB maximum. PDF processing is bounded by pages and row count. Long account-number-like runs are redacted from persisted descriptions.

Backup restore (`/api/restore/preview`, `/api/restore`) treats the file as untrusted: session required, the same Origin check and per-user serialization as every write, 30 previews and 10 restores per user per hour (rejected files count), a 10 MB body limit, JSON parsed with prototype keys refused, strict zod schemas that drop unknown fields, and cross-reference checks. Ownership always comes from the session; `userId` in a file is ignored. Files containing password or token keys, Plaid-token-shaped values, or bank link ids are rejected, and bank connections are never restored. The restore is one atomic D1 batch with an audit entry.

AI output is untrusted: strict schemas, one repair attempt, no code execution, no SQL execution, no authority to change balances or amounts outside validated preview rows. Calculations run in integer cents. React escapes rendered data. CSV exports neutralize spreadsheet formula prefixes. Production assets and API responses receive CSP, clickjacking protection, referrer restrictions, and other secure headers. API responses are not cached by the browser/CDN.

Webhooks require a valid recent ES256 signature and exact body hash. Replay markers are recorded only after successful processing. Public internal endpoints are inaccessible even with a session. Provider error codes are exposed only as safe actionable states; access tokens, document text, and request bodies are never logged. Structured server errors include request ID, route, safe code, error class, and stack frames without error-message contents.

## Operational responsibilities

- Keep production on HTTPS with a single exact `APP_URL` origin.
- Keep `DEMO_ENABLED=false` on a live personal ledger unless synthetic data is wanted.
- Back up D1 and retain the encryption key separately. JSON export does not include tokens or passwords, and a restore never re-creates bank connections.
- Restrict Cloudflare/Plaid dashboard access, enable MFA there, review installed dependency changes, and monitor quota/error dashboards.
- Email verification and password-recovery delivery are not configured. This release is intended for controlled household use; add an email delivery/recovery plan before broader public signup.
- There is no external penetration-test certification or regulatory compliance claim. Financial correctness tests do not replace operational security review.

Report issues privately to the repository owner. Do not include financial documents, bank tokens, passwords, or customer transaction data in public issues.
