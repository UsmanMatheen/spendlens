# Deployment

## Provision

1. Install Node 24+, run `npm ci`, and authenticate with `npx wrangler login`.
2. Create D1 with `npx wrangler d1 create spendlens`.
3. Replace the example all-zero `database_id` in `wrangler.jsonc` with the returned ID. Keep `migrations_dir` pointing to `migrations`.
4. Set `APP_URL` to the exact HTTPS application origin (a custom domain or the Worker domain). Configure the route/domain in your Cloudflare account if needed.
5. Keep the SQLite Durable Object binding and `v1` class migration. It coordinates ledger writes and runs password hashing.
6. Keep `DEMO_ENABLED=false` in production. Set `PLAID_ENV=sandbox` until the real-bank configuration is approved and tested.

Set production secrets without putting them in JSON or source files:

```sh
npx wrangler secret put BETTER_AUTH_SECRET
npx wrangler secret put TOKEN_ENCRYPTION_KEY
npx wrangler secret put PLAID_CLIENT_ID
npx wrangler secret put PLAID_SECRET
npx wrangler secret put ALLOWED_SIGNUP_EMAILS
```

`ALLOWED_SIGNUP_EMAILS` is a comma-separated list of the only emails allowed to create accounts. On an HTTPS deployment signup is closed until it is set.

Generate independent random values for production. `TOKEN_ENCRYPTION_KEY` must encode exactly 32 random bytes in base64; `BETTER_AUTH_SECRET` must contain at least 32 random characters. `npm run setup` generates local examples, but production should use fresh values.

## Optional Workers AI

Add the top-level binding `"ai": { "binding": "AI" }` to Wrangler configuration and set `AI_ENABLED=true`. Review the model IDs against the current [Workers AI catalog](https://developers.cloudflare.com/workers-ai/models/) and complete the vision model's license acceptance step. No paid external AI provider is required.

## Publish

```sh
npm run check
npm run db:migrate:remote
npm run deploy
```

`npm run deploy` builds Vite and deploys the Hono Worker, static assets, cron, D1 binding, and Durable Object configuration. The same origin serves both app and API. React routes fall back to the SPA shell; `/api/*` remains authenticated and returns JSON errors.

Without publishing, run `npx wrangler deploy --dry-run` to verify the bundle/configuration. A placeholder database ID must still be replaced before a real deployment.

## Verify remotely

- Check `/api/health`, sign up, sign out, and sign back in over HTTPS.
- Confirm the auth cookie has Secure, HttpOnly, and SameSite attributes.
- Create a manual account and expense, split it, and inspect dashboard totals.
- Import a known CSV twice; the second exact file should resolve to its existing import.
- Configure `PLAID_WEBHOOK_URL=https://YOUR_ORIGIN/api/plaid/webhook`, deploy the configuration, and connect a Sandbox institution.
- Exercise initial sync, reconnect, and official Sandbox webhook delivery. Inspect timestamps and errors under Settings.
- If enabled, extract a non-sensitive sample image through Workers AI, verify all rows, and inspect usage diagnostics.
- Check live [D1 limits](https://developers.cloudflare.com/d1/platform/limits/), [Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/), and [Workers AI pricing](https://developers.cloudflare.com/workers-ai/platform/pricing/). Quotas and billing are account/provider-specific.

The cron polls every six hours. Local cron invocation is documented by Wrangler's startup output; it is not automatically scheduled locally. Original statements require no object-storage bucket because they are not retained.

## Recovery

Preserve D1 backups and the token encryption key. Revert the Worker deployment independently of schema only when the previous code is compatible with the current migration. Export user data before destructive schema changes. Lost Plaid token keys require reconnecting Items. Import/sync failures preserve commit/cursor markers for idempotent retry; inspect diagnostics before retrying provider operations repeatedly.

This repository was validated locally; it is not deployed to your Cloudflare account automatically. Cloudflare account IDs, secrets, bank permissions, production quota validation, and live provider smoke tests require your own configuration.
