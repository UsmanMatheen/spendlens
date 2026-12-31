import { test, expect } from "@playwright/test";
import { signUp, addManualAccount } from "./helpers";

// Settings and Accounts agree: a bank account restored from a backup (no connection behind it)
// counts under "Need reconnecting".
test("settings counts restored bank accounts to reconnect", async ({
  page,
}) => {
  await signUp(page, "QA Scratch", "scr");
  await addManualAccount(page);
  const backup = JSON.parse(
    await (await page.request.get("/api/export?format=json")).text(),
  );
  backup.accounts = backup.accounts.map((a: Record<string, unknown>) => ({
    ...a,
    source: "plaid",
    name: "Test Checking",
    institution: "Test Bank",
  }));
  await page.context().clearCookies();
  await signUp(page, "QA Scratch2", "scs");
  await page.goto("/settings");
  const opener = page.getByRole("button", { name: "Restore from backup" });
  await opener.click();
  const dialog = page.getByRole("dialog", { name: "Restore from a backup" });
  await dialog
    .getByLabel("Backup file (.json)")
    .setInputFiles({
      name: "b.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(backup)),
    });
  await expect(dialog.getByText("1 account", { exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Restore backup" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await expect(opener).toBeFocused();
  await page.reload();
  const grid = page.locator(".diagnostics-grid");
  await expect(
    grid.locator("div", { hasText: "Need reconnecting" }).locator("strong"),
  ).toHaveText("1");
  await page.goto("/accounts");
  await expect(page.getByText("Needs reconnecting")).toBeVisible();
});
