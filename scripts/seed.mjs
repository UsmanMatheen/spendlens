import { randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync, existsSync, readFileSync } from "node:fs";
const origin = "http://127.0.0.1:5173",
  base = "http://127.0.0.1:8787";
mkdirSync(".local", { recursive: true });
const file = ".local/demo-login.json";
const credentials = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : {
      email: "demo@spendlens.local",
      password: randomBytes(18).toString("base64url"),
      name: "Alex Morgan",
    };
async function auth(path) {
  return fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: origin },
    body: JSON.stringify(credentials),
  });
}
let response = await auth("/api/auth/sign-up/email");
if (!response.ok) response = await auth("/api/auth/sign-in/email");
if (!response.ok)
  throw new Error(
    "Could not create demo account. Start npm run dev:api and run migrations first.",
  );
writeFileSync(file, JSON.stringify(credentials, null, 2));
const cookie = response.headers
  .getSetCookie()
  .map((c) => c.split(";")[0])
  .join("; ");
const seeded = await fetch(base + "/api/demo", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    Origin: origin,
    Cookie: cookie,
    // Demo data ends on the local date, not the UTC one (evening west of UTC is already tomorrow there).
    "X-Timezone": Intl.DateTimeFormat().resolvedOptions().timeZone,
  },
  body: "{}",
});
if (!seeded.ok) throw new Error(await seeded.text());
console.info(
  "Four months of demo data seeded. Local login is saved in .local/demo-login.json (ignored by Git).",
);
