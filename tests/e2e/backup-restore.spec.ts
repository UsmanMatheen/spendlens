import { test, expect, type Page } from "@playwright/test";
import { today, mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Journey: export a full JSON backup, restore it into a fresh user by merging (totals match),
// replace a changed ledger with it after typing REPLACE, and see a corrupt file refused with
// nothing changed.

const spend = (page: Page) => page.locator(".metric.featured>strong");
const transactionCount = async (page: Page) =>
  (
    (await (await page.request.get("/api/transactions?size=1")).json()) as {
      count: number;
    }
  ).count;

async function openRestore(page: Page, name: string, contents: string) {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Restore from backup" }).click();
  const dialog = page.getByRole("dialog", { name: "Restore from a backup" });
  await dialog.getByLabel("Backup file (.json)").setInputFiles({
    name,
    mimeType: "application/json",
    buffer: Buffer.from(contents),
  });
  return dialog;
}

test("a JSON backup restores into a fresh user by merge and by replace; a corrupt file changes nothing", async ({
  page,
}) => {
  // The original ledger: three purchases today.
  await signUp(page, "QA Backup", "bak");
  await addManualAccount(page);
  const d = today();
  await importCsv(
    page,
    "qa-backup.csv",
    `${d},WHOLE FOODS MKT 77,82.10\n${d},TRADER JOES 552,40.00\n${d},SHELL OIL 123,30.00\n`,
  );
  await mainNav(page, "Overview");
  await expect(spend(page)).toHaveText("$152.10");
  const exported = await page.request.get("/api/export?format=json");
  expect(exported.ok()).toBe(true);
  const backup = await exported.text();
  expect(JSON.parse(backup)).toMatchObject({ format: "spendlens", version: 1 });

  // A fresh user starts empty.
  await page.context().clearCookies();
  await signUp(page, "QA Restore", "rst");
  await expect(spend(page)).toHaveText("$0.00");

  // Merge (the default): the preview says what's in the file and what will be added.
  let dialog = await openRestore(page, "spendlens-backup.json", backup);
  await expect(
    dialog.getByText("3 transactions, 1 account and 1 statement import", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(dialog.getByLabel(/^Merge/)).toBeChecked();
  await expect(
    dialog.getByText(/Adds\s+3 transactions, 1 account and 1 statement import/),
  ).toBeVisible();
  await expect(dialog.getByText("Nothing is deleted.")).toBeVisible();
  await dialog.getByRole("button", { name: "Restore backup" }).click();
  await expect(
    dialog.getByRole("heading", { name: "Your backup is restored" }),
  ).toBeFocused();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(dialog).toBeHidden();
  await mainNav(page, "Overview");
  await expect(spend(page)).toHaveText("$152.10");
  expect(await transactionCount(page)).toBe(3);

  // Merging the same file again adds nothing.
  dialog = await openRestore(page, "spendlens-backup.json", backup);
  await expect(
    dialog.getByText(/Adds\s+nothing — you already have all of it/),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // The ledger changes, then Replace brings it back to exactly the backup.
  await importCsv(page, "qa-extra.csv", `${d},CORNER BAKERY 9,12.00\n`);
  await mainNav(page, "Overview");
  await expect(spend(page)).toHaveText("$164.10");
  dialog = await openRestore(page, "spendlens-backup.json", backup);
  await dialog.getByLabel(/^Replace/).check();
  await expect(dialog.getByText(/Deletes\s+4 transactions/)).toBeVisible();
  const replace = dialog.getByRole("button", { name: "Replace my data" });
  await expect(replace).toBeDisabled();
  await dialog.getByLabel("Type REPLACE to confirm").fill("REPLACE");
  await replace.click();
  await expect(
    dialog.getByRole("heading", { name: "Your backup is restored" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Done" }).click();
  await mainNav(page, "Overview");
  await expect(spend(page)).toHaveText("$152.10");
  expect(await transactionCount(page)).toBe(3);

  // A corrupt file and a file with bad rows are refused with the server's words; nothing changes.
  dialog = await openRestore(page, "broken.json", '{"format": "spendlens", ');
  await expect(
    dialog.getByRole("alert").filter({ hasText: "We couldn’t use this file" }),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: "Restore backup" }),
  ).toHaveCount(0);
  const bad = JSON.parse(backup) as { transactions: Record<string, unknown>[] };
  bad.transactions[0].amountCents = "lots";
  await dialog.getByLabel("Backup file (.json)").setInputFiles({
    name: "bad-rows.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(bad)),
  });
  const alert = dialog
    .getByRole("alert")
    .filter({ hasText: "We couldn’t use this file" });
  await expect(alert).toBeVisible();
  await alert.getByText(/found in the file/).click();
  await expect(alert.getByRole("listitem").first()).toBeVisible();
  await dialog.getByRole("button", { name: "Close dialog" }).click();
  await mainNav(page, "Overview");
  await expect(spend(page)).toHaveText("$152.10");
  expect(await transactionCount(page)).toBe(3);
});
