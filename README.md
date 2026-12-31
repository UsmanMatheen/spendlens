# SpendLens

A clear, traceable picture of personal spending. SpendLens connects bank accounts through Plaid, reconciles uploaded statements with a canonical ledger, separates your share from the statement amount, and builds budgets and insights from deterministic calculations.

![SpendLens overview](docs/screenshots/overview.png)

## What works

- Email/password signup and login, HTTP-only sessions, CSRF checks, tenant-scoped data, rate limits, and encrypted Plaid access tokens.
- Plaid Link, reconnect, incremental synchronization, signed webhooks, pagination recovery, pending-to-posted replacement, scheduled polling, and explicit history retention on disconnect.
- CSV, readable PDF, scanned PDF, screenshots, receipts, and manual expenses. Multiple files receive individual previews. Documents are not retained.
- File hashes, conservative matching within an account, source provenance, uncertain-duplicate quarantine, import history, reconciliation, and safe import deletion.
- Personal versus gross spending; exact equal, percentage, dollar, and zero-personal-share splits; named participants; settlements; linked partial refunds.
- Review inbox, bulk classification, learned merchant rules, optional embedding/LLM category suggestions, notes, tags, and searchable transaction details.
- Monthly/category budgets, history-based suggestions, spending goals, matched-period comparisons, weekday forecasts, recurring bills, price changes, anomalies, spending calendar, and grounded remaining-month possibilities.
- CSV/JSON exports, printable reports, monthly snapshots, diagnostics, command search, light/dark themes, and mobile navigation.

The default local app works without Plaid or AI credentials. The demo uses explicitly labeled synthetic accounts and real ledger calculations. Bank synchronization is implemented against the real Plaid API; mocked provider responses are confined to tests.

## Architecture and stack

React + TypeScript + Vite, locally bundled variable fonts, Motion, Lucide, Recharts, TanStack Query, React Hook Form, and Radix dialogs. The Hono API runs in Cloudflare Workers with Drizzle and D1. Better Auth supplies authentication. A per-user SQLite-backed Durable Object serializes writes; the ledger itself remains in D1. Password hashing runs in a separate Durable Object invocation to use its larger CPU allowance. Workers AI is optional and configurable.

See [ARCHITECTURE.md](ARCHITECTURE.md), [DATABASE.md](DATABASE.md), and [FINANCIAL_CALCULATIONS.md](FINANCIAL_CALCULATIONS.md).

## Local setup

Use Node 24 or newer. Run these commands in the repository:

```sh
npm ci
npm run setup
npm run db:migrate
npm run build
```

Run each development server in its own terminal:

```sh
npm run dev:api
```

```sh
npm run dev
```

Open **http://127.0.0.1:5173**. Use that hostname consistently; `localhost` is a different cookie origin. Create your account, then connect a bank or add a manual account.

With the API running, optionally seed a separate demo account:

```sh
npm run db:seed
```

The generated demo login is in `.local/demo-login.json`. It is ignored by Git. The UI also offers **Explore with demo data** during local onboarding. Seeding is idempotent for an already seeded user. `.dev.vars` contains generated local secrets; never copy it into source control.

## Configuration

| Variable / binding                | Purpose                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------ |
| `DB`                              | D1 database binding                                                                        |
| `LEDGER`                          | `UserLedger` Durable Object binding                                                        |
| `ASSETS`                          | Built Vite assets                                                                          |
| `APP_URL`                         | Exact application origin; HTTPS in production                                              |
| `BETTER_AUTH_SECRET`              | At least 32 random characters                                                              |
| `TOKEN_ENCRYPTION_KEY`            | Base64 encoding of 32 random bytes; retain it to decrypt existing Plaid tokens             |
| `PLAID_ENV`                       | `sandbox` or `production`; real-account Trial access uses the environment enabled by Plaid |
| `PLAID_CLIENT_ID`, `PLAID_SECRET` | Optional until bank connectivity is enabled                                                |
| `PLAID_WEBHOOK_URL`               | Public HTTPS URL ending in `/api/plaid/webhook`                                            |
| `AI`                              | Optional Workers AI binding                                                                |
| `AI_ENABLED`                      | `false` by default                                                                         |
| `AI_TEXT_MODEL`                   | Default `@cf/meta/llama-3.1-8b-instruct-fp8`                                               |
| `AI_VISION_MODEL`                 | Default `@cf/meta/llama-3.2-11b-vision-instruct`                                           |
| `AI_EMBEDDING_MODEL`              | Default `@cf/baai/bge-small-en-v1.5`                                                       |
| `ALLOWED_SIGNUP_EMAILS`           | Comma-separated emails allowed to sign up; signup is closed on HTTPS when unset            |
| `DEMO_ENABLED`                    | `true` only when demo seeding should be available; production default is `false`           |

Local secrets belong in `.dev.vars`; production secrets use `wrangler secret put`. Public configuration belongs in `wrangler.jsonc`. No secret uses a `VITE_` variable.

## Cloudflare, Plaid, and AI setup

1. `npx wrangler login`
2. `npx wrangler d1 create spendlens`; copy the returned database ID into `wrangler.jsonc`.
3. Set `APP_URL` to your production HTTPS origin and keep `DEMO_ENABLED=false`.
4. Set `BETTER_AUTH_SECRET` and `TOKEN_ENCRYPTION_KEY` using `npx wrangler secret put NAME`.
5. Apply remote migrations, then deploy with the commands below.
6. For banking, add Plaid Sandbox credentials as secrets and set the public webhook URL. Use Accounts → Connect with Plaid. Move to real-account access only after Plaid approves it and you understand your plan.
7. To enable AI, add `"ai": { "binding": "AI" }` to `wrangler.jsonc` and set `AI_ENABLED=true`. Cloudflare’s vision model requires its license acceptance step before first use. Follow [AI_PIPELINE.md](AI_PIPELINE.md).

[DEPLOYMENT.md](DEPLOYMENT.md) has the full procedure. [PLAID_INTEGRATION.md](PLAID_INTEGRATION.md) covers Sandbox simulation and webhook verification. Provider pricing and quotas can change; this project does not promise that real-bank access is free.

## Database commands

```sh
npm run db:generate        # after editing worker/schema.ts
npm run db:migrate         # local D1
npm run db:migrate:remote  # configured Cloudflare D1
```

Review generated SQL before applying it to a database with real data. D1 migrations are committed. Local state lives in `.wrangler/state` and is ignored by Git.

## Validation

```sh
npm run typecheck
npm run lint
npm test
npx playwright install chromium
npm run db:seed           # API must be running; needed by demo screen tests
npm run test:e2e
npm run build
npm audit
```

The unit/integration suite uses actual SQLite with the real migration, normalized Plaid fixtures, ES256-signed webhook fixtures, and mocked Workers AI output. Playwright tests real local Workers/D1 authentication and UI flows. The screen suite checks all main routes at 390, 768, 1440, and 1920 pixels and captures [desktop](docs/screenshots/overview.png), [dark](docs/screenshots/dark.png), and [mobile](docs/screenshots/mobile.png) views. No live Plaid or Workers AI request is implied by these tests.

## Deploy

```sh
npm run db:migrate:remote
npm run deploy
```

For a configuration/build check without publishing:

```sh
npx wrangler deploy --dry-run
```

## Security and limitations

Read [SECURITY.md](SECURITY.md) before exposing financial data publicly.

- This release supports USD. Dates are calendar dates; the current reporting cutoff is the user's local date (the browser sends its time zone; the server falls back to UTC without one). Historical bank dates are preserved.
- Real Plaid Link/Sandbox and live Workers AI extraction require your private credentials and account setup. They cannot be verified against your provider accounts without that configuration.
- Readable PDFs use a conservative date/description/amount layout parser. Unsupported layouts require configured AI, CSV, or manual entry; previews must be checked for completeness. Vision extraction is fallible and must be reviewed. HEIC needs conversion to JPEG/PNG.
- An explicit account selection is required for imports; last-four inference is not used to silently assign accounts. Documents are never retained for later image previews.
- Recommendations are individual alternatives using the same remaining allowance. Forecasts describe recorded history, not guaranteed future charges.
- JSON backups are versioned exports; automatic restore is not exposed. Reconciliation reprocessing requires the original file because it is deliberately discarded.
- Email verification, password recovery delivery, OAuth, multi-currency conversion, and long-term file storage are not configured. Keep a D1 recovery plan and restrict deployment to the intended household until you add operational account recovery.
- Personalized rules and classification suggestions are available; automatic AI classification is intentionally opt-in. Core correctness and all non-vision workflows remain available with AI disabled.
- This is a tested implementation, not an independent security audit. Provider quotas, free-plan CPU/query limits, and larger histories should be measured on the target Cloudflare account before production use.

## Documentation

[Architecture](ARCHITECTURE.md) · [Database](DATABASE.md) · [Calculations](FINANCIAL_CALCULATIONS.md) · [Plaid](PLAID_INTEGRATION.md) · [AI pipeline](AI_PIPELINE.md) · [Security](SECURITY.md) · [Deployment](DEPLOYMENT.md)
