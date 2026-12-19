export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  LEDGER: DurableObjectNamespace;
  AI?: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  APP_URL: string;
  BETTER_AUTH_SECRET: string;
  TOKEN_ENCRYPTION_KEY: string;
  PLAID_ENV: string;
  PLAID_CLIENT_ID?: string;
  PLAID_SECRET?: string;
  PLAID_WEBHOOK_URL?: string;
  AI_ENABLED: string;
  AI_TEXT_MODEL: string;
  AI_VISION_MODEL: string;
  AI_EMBEDDING_MODEL: string;
  DEMO_ENABLED: string;
  ALLOWED_SIGNUP_EMAILS?: string;
  INTERNAL_USER?: string;
}
