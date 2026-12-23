import { test, expect, type Page } from "@playwright/test";

// Journey: import a statement, inspect where a category came from, correct it with
// "remember this", and check the learned rule is visible in Settings and used by the next import.

const today = () => new Date().toISOString().slice(0, 10);
const mainNav = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name, exact: true })
    .click();

async function signUpWithAccount(page: Page) {
  const email = `qa+cat-${Date.now()}@example.com`;
  await page.goto("/");
  await page
    .getByRole("button", { name: "Create an account", exact: true })
    .click();
  await page.getByLabel("Your name").fill("QA Categorize");
  await page.getByLabel("Email address").fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill(crypto.randomUUID() + crypto.randomUUID());
  await page.getByRole("button", { name: "Create your account" }).click();
  await expect(
    page.getByRole("heading", { name: "Your money, in focus." }),
  ).toBeVisible();
  await mainNav(page, "Accounts");
  await page.getByRole("button", { name: "Add a manual account" }).click();
  await page.getByLabel("Account name").fill("QA Card");
  await page.getByLabel("Institution", { exact: true }).fill("QA Bank");
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(page.getByRole("heading", { name: "QA Card" })).toBeVisible();
}

async function importCsv(page: Page, name: string, body: string) {
  await mainNav(page, "Import");
  await page.locator("input[type=file]").setInputFiles({
    name,
    mimeType: "text/csv",
    buffer: Buffer.from("Date,Description,Amount\n" + body),
  });
  await expect(
    page.getByRole("heading", { name: "One last look before importing" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Confirm import", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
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
  await dialog.getByRole("button", { name: "Source & evidence" }).click();
  await expect(dialog.getByText("STARBUCKS STORE 1001")).toBeVisible();
  await expect(dialog.getByText(/SpendLens keywords · \d+% confidence/)).toBeVisible();

  // Correct it and remember the choice.
  await dialog.getByRole("button", { name: "Details & share" }).click();
  await dialog.getByLabel("Category", { exact: true }).selectOption("Restaurants");
  await dialog
    .getByLabel("Always use this category for this merchant")
    .check();
  await dialog.getByRole("button", { name: /Save & confirm/ }).click();
  await expect(dialog).toBeHidden();
  await expect(
    starbucksRow.getByText("Restaurants", { exact: true }),
  ).toBeVisible();

  // The evidence now credits the user.
  await page.getByRole("button", { name: /^Starbucks/ }).click();
  await dialog.getByRole("button", { name: "Source & evidence" }).click();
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
  await expect(starbucksRow.getByText("Restaurants", { exact: true })).toHaveCount(2);
  await page.getByRole("button", { name: /^Starbucks/ }).first().click();
  await dialog.getByRole("button", { name: "Source & evidence" }).click();
  await expect(dialog.getByText("STARBUCKS STORE 3003")).toBeVisible();
  await expect(dialog.getByText(/Your learned rule/)).toBeVisible();
  await page.keyboard.press("Escape");

  // Totals follow: overview shows all three purchases, and Restaurants in the breakdown.
  await mainNav(page, "Overview");
  await expect(page.locator(".metric.featured>strong")).toHaveText("$93.70");
  await expect(page.getByText("Restaurants", { exact: true }).first()).toBeVisible();
  expect(errors).toEqual([]);
});

test("deleting a learned rule asks first and keeps existing categories", async ({
  page,
}) => {
  await signUpWithAccount(page);
  await importCsv(page, "qa-rule.csv", `${today()},STARBUCKS STORE 1001,5.50\n`);
  await mainNav(page, "Transactions");
  await page.getByRole("button", { name: /^Starbucks/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Snacks");
  await dialog
    .getByLabel("Always use this category for this merchant")
    .check();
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
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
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
