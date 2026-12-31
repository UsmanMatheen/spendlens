import { test, expect, type Page, type Locator } from "@playwright/test";
import { today, mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Journey: files that must never be restored (bank tokens, a newer version, over 10 MB) are
// refused with words a person understands and nothing changes; then the whole restore works
// from the keyboard alone, with focus landing on what just appeared.

const spend = (page: Page) => page.locator(".metric.featured>strong");
const transactionCount = async (page: Page) =>
  (
    (await (await page.request.get("/api/transactions?size=1")).json()) as {
      count: number;
    }
  ).count;

async function choose(dialog: Locator, name: string, contents: string | Buffer) {
  await dialog.getByLabel("Backup file (.json)").setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.isBuffer(contents) ? contents : Buffer.from(contents),
  });
}

test("tampered, wrong-version and oversized backups are refused clearly and change nothing", async ({
  page,
}) => {
  await signUp(page, "QA Guards", "grd");
  await addManualAccount(page);
  const d = today();
  await importCsv(page, "qa-guards.csv", `${d},WHOLE FOODS MKT 77,82.10\n${d},SHELL OIL 123,30.00\n`);
  const backup = JSON.parse(
    await (await page.request.get("/api/export?format=json")).text(),
  ) as Record<string, unknown> & { accounts: Record<string, unknown>[] };
  await mainNav(page, "Overview");
  await expect(spend(page)).toHaveText("$112.10");

  await page.goto("/settings");
  await page.getByRole("button", { name: "Restore from backup" }).click();
  const dialog = page.getByRole("dialog", { name: "Restore from a backup" });
  const refused = dialog
    .getByRole("alert")
    .filter({ hasText: "We couldn’t use this file" });

  // A file carrying a bank token is a wrong or tampered file.
  const tampered = structuredClone(backup);
  tampered.accounts[0].accessToken = "access-sandbox-0000";
  await choose(dialog, "tampered.json", JSON.stringify(tampered));
  await expect(refused).toContainText("passwords or bank tokens");
  await expect(dialog.getByRole("button", { name: "Restore backup" })).toHaveCount(0);

  // A newer format version says which version and what is supported.
  await choose(dialog, "v2.json", JSON.stringify({ ...backup, version: 2 }));
  await expect(refused).toContainText("Only version 1 backups are supported");

  // Not a SpendLens file at all.
  await choose(dialog, "other.json", JSON.stringify({ hello: "world" }));
  await expect(refused).toContainText("not a SpendLens backup");

  // Over 10 MB is refused by size.
  await choose(dialog, "huge.json", Buffer.alloc(10 * 1024 * 1024 + 200 * 1024, " "));
  await expect(refused).toContainText("larger than 10 MB");
  await expect(dialog.getByRole("button", { name: "Restore backup" })).toHaveCount(0);

  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await mainNav(page, "Overview");
  await expect(spend(page)).toHaveText("$112.10");
  expect(await transactionCount(page)).toBe(2);
});

test("a restore can be done with the keyboard alone and focus follows each step", async ({
  page,
}) => {
  await signUp(page, "QA Keys", "key");
  await addManualAccount(page);
  const d = today();
  await importCsv(page, "qa-keys.csv", `${d},TRADER JOES 552,40.00\n`);
  const backup = await (await page.request.get("/api/export?format=json")).text();
  await page.context().clearCookies();
  await signUp(page, "QA Keys Fresh", "kyf");

  await page.goto("/settings");
  const opener = page.getByRole("button", { name: "Restore from backup" });
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Restore from a backup" });
  await expect(dialog).toBeVisible();
  // Picking a file needs the OS picker; the rest is keyboard only.
  await choose(dialog, "spendlens-backup.json", backup);
  await expect(dialog.getByRole("heading", { name: "spendlens-backup.json" })).toBeFocused();

  // Arrow keys move between modes; Replace stays locked until REPLACE is typed.
  const merge = dialog.getByLabel(/^Merge/);
  for (let i = 0; i < 10 && !(await merge.evaluate((e) => e === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(merge).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(dialog.getByLabel(/^Replace/)).toBeChecked();
  const confirm = dialog.getByLabel("Type REPLACE to confirm");
  await page.keyboard.press("Tab");
  await expect(confirm).toBeFocused();
  await page.keyboard.type("replace");
  await expect(dialog.getByRole("button", { name: "Replace my data" })).toBeDisabled();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("ArrowUp");
  await expect(merge).toBeChecked();

  // Tab to the restore button and press Enter.
  const go = dialog.getByRole("button", { name: "Restore backup" });
  for (let i = 0; i < 10 && !(await go.evaluate((e) => e === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await expect(go).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("heading", { name: "Your backup is restored" })).toBeFocused();
  const done = dialog.getByRole("button", { name: "Done" });
  for (let i = 0; i < 10 && !(await done.evaluate((e) => e === document.activeElement)); i++)
    await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await mainNav(page, "Overview");
  await expect(spend(page)).toHaveText("$40.00");
});

// Polish (a11y): closing the restore dialog (Escape, X or Done) drops focus on <body> instead of
// returning it to the "Restore from backup" button. Remove the fixme once fixed.
test.fixme("closing the restore dialog returns focus to the button that opened it", async ({
  page,
}) => {
  await signUp(page, "QA Return", "ret");
  await page.goto("/settings");
  const opener = page.getByRole("button", { name: "Restore from backup" });
  await opener.focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Restore from a backup" });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
});

// Broken: a backup from anyone with an overall monthly budget (Budgets > overall budget; the demo
// data has one) is refused with "budgets.N.category Invalid option", because the backup schema's
// budget category (shared/backup.ts `budget`) omits "Overall". Remove the fixme once fixed.
test.fixme("a backup with an overall monthly budget can be restored", async ({ page }) => {
  await signUp(page, "QA Overall", "ovr");
  const month = today().slice(0, 7);
  const made = await page.request.post("/api/budgets", {
    data: { month, category: "Overall", amountCents: 220000, fixed: false },
    headers: { Origin: "http://127.0.0.1:5173" },
  });
  expect(made.ok()).toBe(true);
  const backup = await (await page.request.get("/api/export?format=json")).text();
  await page.goto("/settings");
  await page.getByRole("button", { name: "Restore from backup" }).click();
  const dialog = page.getByRole("dialog", { name: "Restore from a backup" });
  await choose(dialog, "overall.json", backup);
  await expect(dialog.getByText("0 transactions, 0 accounts, 0 merchant rules and 1 budget")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Restore backup" })).toBeVisible();
});
