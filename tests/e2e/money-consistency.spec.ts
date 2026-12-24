import { test, expect } from "@playwright/test";
import { today, mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Income and transfers must never count as spending. The same spending total has to
// appear on the overview, the budget page and the report, and the transaction list must
// still show the money that came in or moved.

test("income and transfers stay out of spending on every screen", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signUp(page, "QA Money", "money");
  await addManualAccount(page, "QA Checking");
  const d = today();
  await importCsv(
    page,
    "qa-money.csv",
    [
      `${d},PAYROLL ACME INC DIRECT DEP,-2500.00`,
      `${d},ONLINE TRANSFER TO SAVINGS XXXX1234,500.00`,
      `${d},WHOLE FOODS MKT 77,82.10`,
      `${d},STARBUCKS STORE 1001,5.50`,
    ].join("\n") + "\n",
  );

  // Spending is only the two purchases.
  await mainNav(page, "Overview");
  await expect(page.locator(".metric.featured>strong")).toHaveText("$87.60");
  const breakdown = page
    .getByRole("heading", { name: "Where it went" })
    .locator("xpath=ancestor::section[1]");
  await expect(breakdown.getByText("Groceries", { exact: true })).toBeVisible();
  await expect(breakdown.getByText("Income", { exact: true })).toHaveCount(0);
  await expect(breakdown.getByText("Transfers", { exact: true })).toHaveCount(
    0,
  );

  // The list still shows all four rows; the new categories come from the row type.
  await mainNav(page, "Transactions");
  await expect(page.getByText(/^4 transactions/)).toBeVisible();
  const filter = page.getByLabel("Filter by category");
  await filter.selectOption("Income");
  await expect(page.getByText(/^1 transaction/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Payroll Acme/ }),
  ).toBeVisible();
  await filter.selectOption("Transfers");
  await expect(page.getByText(/^1 transaction/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Online Transfer To Savings/ }),
  ).toBeVisible();
  await filter.selectOption("");

  // Budgets: Income and Transfers cannot be budgeted, and spent matches the overview.
  await mainNav(page, "Budgets");
  await page.getByRole("button", { name: "Set a budget" }).click();
  const dialog = page.getByRole("dialog");
  const picker = dialog.getByRole("combobox", { name: /^Category/ });
  await expect(picker.locator("option", { hasText: /^Income$/ })).toHaveCount(
    0,
  );
  await expect(
    picker.locator("option", { hasText: /^Transfers$/ }),
  ).toHaveCount(0);
  await dialog.getByLabel("Monthly amount ($)").fill("1000");
  await dialog.getByRole("button", { name: "Save budget" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("$87.60").first()).toBeVisible();
  await expect(page.getByText("$912.40").first()).toBeVisible();

  // Report: the same spending, and no Income or Transfers line in where the month went.
  await mainNav(page, "Reports");
  await expect(
    page.getByRole("heading", { name: "A story worth understanding." }),
  ).toBeVisible();
  await expect(page.getByText("$87.60").first()).toBeVisible();
  const monthWent = page
    .getByRole("heading", { name: "Where the month went" })
    .locator("xpath=ancestor::section[1]");
  await expect(monthWent.getByText("Groceries", { exact: true })).toBeVisible();
  await expect(monthWent.getByText("Income", { exact: true })).toHaveCount(0);
  await expect(monthWent.getByText("Transfers", { exact: true })).toHaveCount(
    0,
  );
  expect(errors).toEqual([]);
});

test("adding income by hand files it under Income and leaves spending alone", async ({
  page,
}) => {
  await signUp(page, "QA Income", "inc");
  await addManualAccount(page, "QA Checking");
  await importCsv(page, "qa-inc.csv", `${today()},WHOLE FOODS MKT 77,82.10\n`);
  await mainNav(page, "Transactions");
  await page
    .getByRole("main")
    .getByRole("button", { name: "Add expense" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Merchant", { exact: true }).fill("Side gig");
  await dialog.getByLabel("Statement amount ($)").fill("200");
  await dialog.getByLabel("Transaction type").selectOption("income");
  await expect(dialog.getByLabel("Category", { exact: true })).toHaveValue(
    "Income",
  );
  await dialog.getByRole("button", { name: /Add/ }).last().click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: /^Side gig/i })).toBeVisible();
  await mainNav(page, "Overview");
  await expect(page.locator(".metric.featured>strong")).toHaveText("$82.10");
});

// Broken (release QA 2026-12-24): choosing Income or Transfers as the category of an
// expense keeps it counted as spending, so the report lists "Income" under where the
// month went. Expected: a non-spending category moves the row out of spending (or the
// type follows the category), and the report never shows Income as spending.
test.fixme("recategorizing an expense as Income takes it out of spending", async ({
  page,
}) => {
  await signUp(page, "QA Recat Income", "recinc");
  await addManualAccount(page, "QA Checking");
  const d = today();
  await importCsv(
    page,
    "qa-recat-income.csv",
    `${d},WHOLE FOODS MKT 77,82.10\n${d},STARBUCKS STORE 1001,5.50\n`,
  );
  await mainNav(page, "Transactions");
  await page.getByRole("button", { name: /^Whole Foods/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Income");
  await dialog.getByRole("button", { name: /Save & confirm/ }).click();
  await expect(dialog).toBeHidden();
  await mainNav(page, "Overview");
  await expect(page.locator(".metric.featured>strong")).toHaveText("$5.50");
  await mainNav(page, "Reports");
  const monthWent = page
    .getByRole("heading", { name: "Where the month went" })
    .locator("xpath=ancestor::section[1]");
  await expect(monthWent.getByText("Coffee", { exact: true })).toBeVisible();
  await expect(monthWent.getByText("Income", { exact: true })).toHaveCount(0);
});
