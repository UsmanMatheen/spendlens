import { randomBytes } from "node:crypto";
import { existsSync, writeFileSync, mkdirSync } from "node:fs";
if (!existsSync(".dev.vars")) {
  writeFileSync(
    ".dev.vars",
    `BETTER_AUTH_SECRET=${randomBytes(48).toString("base64url")}\nTOKEN_ENCRYPTION_KEY=${randomBytes(32).toString("base64")}\nAPP_URL=http://127.0.0.1:5173\nDEMO_ENABLED=true\nAI_ENABLED=false\n`,
  );
  console.info(
    "Created .dev.vars with local secrets. This file is ignored by Git.",
  );
}
mkdirSync("dist", { recursive: true });
if (!existsSync("dist/index.html"))
  writeFileSync(
    "dist/index.html",
    "<!doctype html><title>SpendLens</title><p>Run npm run dev to open SpendLens.</p>",
  );
