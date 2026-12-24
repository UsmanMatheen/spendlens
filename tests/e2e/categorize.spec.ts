import { test, expect, type Page } from "@playwright/test";
import { today, mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Journey: import a statement, inspect where a category came from, correct it with
// "remember this", and check the learned rule is visible in Settings and used by the next import.

async function signUpWithAccount(page: Page) {
  await signUp(page, "QA Categorize", "cat");
  await addManualAccount(page);
}

test("recategorize with remember-this, see the rule in Settings and on the next import", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signUpWithAccount(page);
  const d = today();
  await importCsv(
    page,
    "qa-coffee.csv",
    `${d},WHOLE FOODS MKT 77,82.10\n${d},STARBUCKS STORE 1001,5.50\n`,
  );

  // The dashboard total equals the two imported purchases.
  await mainNav(page, "Overview");
  await expect(page.locator(".metric.featured>strong")).toHaveText("$87.60");

  // Keyword classification puts Starbucks in Coffee, and the evidence tab says why.
  await mainNav(page, "Transactions");
  const starbucksRow = page
    .locator(".transaction-row")
    .filter({ hasText: "Starbucks" });
  await expect(starbucksRow.getByText("Coffee", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /^Starbucks/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("tab", { name: "Source & evidence" }).click();
  await expect(dialog.getByText("STARBUCKS STORE 1001")).toBeVisible();
  await expect(
    dialog.getByText(/SpendLens keywords · \d+% confidence/),
  ).toBeVisible();

  // Correct it and remember the choice. Making a rule is opt-in: the box starts unticked.
  await dialog.getByRole("tab", { name: "Details & share" }).click();
  const remember = dialog.getByLabel(
    "Always use this category for this merchant",
  );
  await expect(remember).not.toBeChecked();
  await dialog
    .getByLabel("Category", { exact: true })
    .selectOption("Restaurants");
  await remember.check();
  // Only this Starbucks row exists, so there is nothing in the past to update.
  await expect(dialog.getByText(/Also update \d+ past/)).toHaveCount(0);
  await dialog.getByRole("button", { name: /Save & confirm/ }).click();
  await expect(dialog).toBeHidden();
  await expect(
    starbucksRow.getByText("Restaurants", { exact: true }),
  ).toBeVisible();

  // The evidence now credits the user.
  await page.getByRole("button", { name: /^Starbucks/ }).click();
  await dialog.getByRole("tab", { name: "Source & evidence" }).click();
  await expect(dialog.getByText(/Your choice · 100% confidence/)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // The learned rule is listed in Settings with the chosen category.
  await page.goto("/settings");
  await expect(page.getByLabel("Category for Starbucks")).toHaveValue(
    "Restaurants",
  );

  // A later statement with the same merchant uses the rule.
  await importCsv(page, "qa-coffee-2.csv", `${d},STARBUCKS STORE 3003,6.10\n`);
  await mainNav(page, "Transactions");
  await page.getByLabel("Search transactions").fill("starbucks");
  await expect(page.getByText(/^2 transactions/)).toBeVisible();
  await expect(
    starbucksRow.getByText("Restaurants", { exact: true }),
  ).toHaveCount(2);
  await page
    .getByRole("button", { name: /^Starbucks/ })
    .first()
    .click();
  await dialog.getByRole("tab", { name: "Source & evidence" }).click();
  await expect(dialog.getByText("STARBUCKS STORE 3003")).toBeVisible();
  await expect(dialog.getByText(/Your learned rule/)).toBeVisible();
  await page.keyboard.press("Escape");

  // Totals follow: overview shows all three purchases, and Restaurants in the breakdown.
  await mainNav(page, "Overview");
  await expect(page.locator(".metric.featured>strong")).toHaveText("$93.70");
  await expect(
    page.getByText("Restaurants", { exact: true }).first(),
  ).toBeVisible();
  expect(errors).toEqual([]);
});

test("a new rule can also update past transactions from the same merchant", async ({
  page,
}) => {
  await signUpWithAccount(page);
  const d = today();
  await importCsv(
    page,
    "qa-past.csv",
    `${d},STARBUCKS STORE 1001,5.50\n${d},STARBUCKS STORE 2002,4.25\n${d},STARBUCKS STORE 3003,6.10\n${d},WHOLE FOODS MKT 77,82.10\n`,
  );
  await mainNav(page, "Transactions");
  const starbucks = page
    .locator(".transaction-row")
    .filter({ hasText: "Starbucks" });
  await expect(starbucks.getByText("Coffee", { exact: true })).toHaveCount(3);

  await page
    .getByRole("button", { name: /^Starbucks/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Snacks");
  // The past-rows option appears only after ticking the rule, and starts unticked.
  await expect(dialog.getByText(/Also update/)).toHaveCount(0);
  await dialog.getByLabel("Always use this category for this merchant").check();
  const past = dialog.getByLabel(
    /Also update 2 past transactions from Starbucks/,
  );
  await expect(past).toBeVisible();
  await expect(past).not.toBeChecked();
  await past.check();
  await dialog.getByRole("button", { name: /Save/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Updated 2 past transactions")).toBeVisible();
  await expect(starbucks.getByText("Snacks", { exact: true })).toHaveCount(3);
  // Other merchants are untouched.
  await expect(
    page
      .locator(".transaction-row")
      .filter({ hasText: "Whole Foods" })
      .getByText("Groceries", { exact: true }),
  ).toBeVisible();
});

test("a rule without the past option leaves earlier transactions alone", async ({
  page,
}) => {
  await signUpWithAccount(page);
  const d = today();
  await importCsv(
    page,
    "qa-no-past.csv",
    `${d},STARBUCKS STORE 1001,5.50\n${d},STARBUCKS STORE 2002,4.25\n`,
  );
  await mainNav(page, "Transactions");
  const starbucks = page
    .locator(".transaction-row")
    .filter({ hasText: "Starbucks" });
  await page
    .getByRole("button", { name: /^Starbucks/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Snacks");
  await dialog.getByLabel("Always use this category for this merchant").check();
  await expect(
    dialog.getByLabel(/Also update 1 past transaction from Starbucks/),
  ).toBeVisible();
  await dialog.getByRole("button", { name: /Save/ }).click();
  await expect(dialog).toBeHidden();
  await expect(starbucks.getByText("Snacks", { exact: true })).toHaveCount(1);
  await expect(starbucks.getByText("Coffee", { exact: true })).toHaveCount(1);
});

test("deleting a learned rule asks first and keeps existing categories", async ({
  page,
}) => {
  await signUpWithAccount(page);
  await importCsv(
    page,
    "qa-rule.csv",
    `${today()},STARBUCKS STORE 1001,5.50\n`,
  );
  await mainNav(page, "Transactions");
  await page.getByRole("button", { name: /^Starbucks/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Snacks");
  await dialog.getByLabel("Always use this category for this merchant").check();
  await dialog.getByRole("button", { name: /Save & confirm/ }).click();
  await expect(dialog).toBeHidden();

  await page.goto("/settings");
  // Editing the rule's category in place saves it.
  await page.getByLabel("Category for Starbucks").selectOption("Coffee");
  await page.reload();
  await expect(page.getByLabel("Category for Starbucks")).toHaveValue("Coffee");

  await page.getByRole("button", { name: "Delete rule for Starbucks" }).click();
  await expect(
    page.getByRole("heading", { name: "Delete this merchant rule?" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByLabel("Category for Starbucks")).toBeVisible();
  await page.getByRole("button", { name: "Delete rule for Starbucks" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Confirm" })
    .click();
  await expect(page.getByLabel("Category for Starbucks")).toHaveCount(0);
  await expect(
    page.getByText("Your preferences make this smarter"),
  ).toBeVisible();

  // The transaction keeps the category the user chose.
  await mainNav(page, "Transactions");
  await expect(
    page
      .locator(".transaction-row")
      .filter({ hasText: "Starbucks" })
      .getByText("Snacks", { exact: true }),
  ).toBeVisible();
});
