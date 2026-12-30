import { test, expect, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { today, mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Journey: the bank (Plaid) reports two names for one merchant under one merchant_entity_id.
// Insights shows them as one place, its link filters Transactions to every name, a
// "remember this" rule learned on one name also files the other, and Settings says so.
//
// CSV imports carry no merchant identity, so after importing we give the rows the id Plaid
// would have sent, straight in the LOCAL D1 database (never remote).

const ENTITY = "qa-entity-uber-0001";

function setEntityLocally(email: string, merchants: string[]) {
  const names = merchants.map((m) => `'${m.toLowerCase()}'`).join(",");
  const sql =
    `UPDATE transactions SET merchant_entity_id='${ENTITY}' ` +
    `WHERE user_id=(SELECT id FROM users WHERE email='${email}') ` +
    `AND lower(merchant) IN (${names});`;
  // A file avoids shell quoting differences between platforms.
  const file = join(mkdtempSync(join(tmpdir(), "spendlens-qa-")), "entity.sql");
  writeFileSync(file, sql);
  execFileSync(
    "npx",
    ["wrangler", "d1", "execute", "spendlens", "--local", "--file", file],
    { stdio: "pipe", shell: process.platform === "win32" },
  );
}

const rows = (page: Page, name: string) =>
  page.getByRole("button", { name: new RegExp("^" + name) });

test("two bank names for one merchant group, filter, and share one rule", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const { email } = await signUp(page, "QA Entity", "entity");
  await addManualAccount(page);
  const d = today();
  await importCsv(
    page,
    "qa-entity.csv",
    `${d},UBER TRIP 4411,24.50\n${d},UBER TRIP 4412,18.00\n${d},UBR PENDING RIDE,12.25\n${d},WHOLE FOODS MKT 77,82.10\n`,
  );
  setEntityLocally(email, ["Uber Trip", "Ubr Pending Ride"]);

  // Insights: one place for both names, totalling all three rides.
  await mainNav(page, "Insights");
  // Place rows are buttons named "01 Whole Foods …", "02 Uber Trip …".
  const uber = page.getByRole("button", { name: /^\d\d Uber Trip/ });
  await expect(uber).toHaveCount(1);
  await expect(uber).toContainText("$54.75");
  await expect(uber).toContainText("3 purchases");
  await expect(uber).toContainText("also shown as Ubr Pending Ride");
  await expect(
    page.getByRole("button", { name: /^\d\d Ubr Pending Ride/ }),
  ).toHaveCount(0);

  // Its link filters Transactions to every name, with a chip to clear it.
  await uber.click();
  await expect(page).toHaveURL(new RegExp(`merchantEntityId=${ENTITY}`));
  const chip = page.getByRole("status").filter({ hasText: "Showing all names for" });
  await expect(chip).toContainText("Uber Trip");
  await expect(rows(page, "Uber Trip")).toHaveCount(2);
  await expect(rows(page, "Ubr Pending Ride")).toHaveCount(1);
  await expect(rows(page, "Whole Foods")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear the Uber Trip filter" }).click();
  await expect(chip).toHaveCount(0);
  await expect(page).not.toHaveURL(/merchantEntityId/);
  await expect(rows(page, "Whole Foods")).toHaveCount(1);

  // Remember-this on one name: the scope line and past count cover the other name too.
  await rows(page, "Uber Trip").first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Ride Share");
  await dialog.getByLabel("Always use this category for this merchant").check();
  await expect(
    dialog.getByText(/Applies to every name your bank uses for this merchant/),
  ).toBeVisible();
  const past = dialog.getByLabel(
    "Also update 2 past transactions from this merchant (all its names)",
  );
  await expect(past).toBeVisible();
  await past.check();
  await dialog.getByRole("button", { name: /Save/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Updated 2 past transactions")).toBeVisible();
  for (const name of ["Uber Trip", "Ubr Pending Ride"])
    for (const row of await page
      .locator(".transaction-row")
      .filter({ has: rows(page, name) })
      .all())
      await expect(row.getByText("Ride Share", { exact: true })).toBeVisible();
  await expect(
    page
      .locator(".transaction-row")
      .filter({ has: rows(page, "Whole Foods") })
      .getByText("Groceries", { exact: true }),
  ).toBeVisible();

  // Saying it again on the other name updates the same rule instead of adding a second.
  await rows(page, "Ubr Pending Ride").click();
  await dialog.getByLabel("Category", { exact: true }).selectOption("Travel");
  await dialog.getByLabel("Always use this category for this merchant").check();
  await dialog.getByRole("button", { name: /Save/ }).click();
  await expect(dialog).toBeHidden();

  // Settings: one rule, under the merchant's main name, noting that it matches all names.
  await page.goto("/settings");
  const notes = page.getByText(/^All names for this merchant, and imports matching/);
  await expect(notes).toHaveCount(1);
  const ruleSelects = page.getByLabel(/^Category for /);
  await expect(ruleSelects).toHaveCount(1);
  await expect(ruleSelects).toHaveValue("Travel");
  await expect(page.getByLabel("Category for Uber Trip")).toBeVisible();
  expect(errors).toEqual([]);
});
