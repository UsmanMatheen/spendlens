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

// Choosing Income as the category of an expense makes its type income (an income reversal),
// so it leaves spending and the report never shows Income as spending.
test("recategorizing an expense as Income takes it out of spending", async ({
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

// Confusing (release QA 2026-12-24, batch 4): a purchase whose type becomes income is kept
// as an income reversal, but the list shows it as money in ("+$5.50", green) and the
// dialog says it "will count as money received". Money that left the account should read
// as money out (for example "−$5.50 · income reversal").
test.fixme("a purchase changed to income still reads as money going out", async ({
  page,
}) => {
  await signUp(page, "QA Reversal", "rev2");
  await addManualAccount(page, "QA Checking");
  await importCsv(
    page,
    "qa-reversal.csv",
    `${today()},STARBUCKS STORE 1001,5.50\n`,
  );
  await mainNav(page, "Transactions");
  await page.getByRole("button", { name: /^Starbucks/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Transaction type").selectOption("income");
  await expect(dialog.getByRole("status")).not.toContainText("money received");
  await dialog.getByRole("button", { name: /Save & confirm/ }).click();
  await expect(dialog).toBeHidden();
  const amount = page.getByRole("button", { name: /\$5\.50/ }).last();
  await expect(amount).not.toContainText("+");
});

// Confusing (release QA 2026-12-24, batch 4): filing a salary under a spending category
// turns it into a refund larger than anything bought, so "My actual spend" goes negative
// (-$2,417.90), budget remaining exceeds the plan and the donut centre is negative.
// Needs a product decision; proposed: block or confirm a refund larger than the
// category's purchases, and never show negative total spending.
test.fixme("filing a salary under a spending category never makes spending negative", async ({
  page,
}) => {
  await signUp(page, "QA Negative", "neg");
  await addManualAccount(page, "QA Checking");
  const d = today();
  await importCsv(
    page,
    "qa-negative.csv",
    `${d},PAYROLL ACME INC DIRECT DEP,-2500.00\n${d},WHOLE FOODS MKT 77,82.10\n`,
  );
  await mainNav(page, "Transactions");
  await page.getByRole("button", { name: /^Payroll Acme/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog
    .getByLabel("Category", { exact: true })
    .selectOption("Groceries");
  const save = dialog.getByRole("button", { name: /Save & confirm/ });
  if (await save.isEnabled()) await save.click();
  if (await dialog.isVisible()) await page.keyboard.press("Escape");
  await mainNav(page, "Overview");
  // Let the overview load the edited ledger before checking the sign.
  await page.waitForLoadState("networkidle");
  await expect(page.locator(".metric.featured>strong")).toHaveText(/\$/);
  await page.waitForTimeout(1000);
  expect(
    await page.locator(".metric.featured>strong").textContent(),
  ).not.toMatch(/^[-−]/);
});

test("a card autopay is a transfer while bill autopays stay spending", async ({
  page,
}) => {
  await signUp(page, "QA Autopay", "autopay");
  await addManualAccount(page, "QA Checking");
  const d = today();
  await importCsv(
    page,
    "qa-autopay.csv",
    [
      `${d},CHASE CREDIT CRD AUTOPAY,300.00`,
      `${d},COMED ELECTRIC AUTOPAY,120.00`,
      `${d},GEICO INSURANCE AUTOPAY,90.00`,
    ].join("\n") + "\n",
  );
  // Only the two bills are spending; the card payment moves money between accounts.
  await mainNav(page, "Overview");
  await expect(page.locator(".metric.featured>strong")).toHaveText("$210.00");
  await mainNav(page, "Transactions");
  const filter = page.getByLabel("Filter by category");
  await filter.selectOption("Transfers");
  await expect(page.getByText(/^1 transaction\b/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Chase Credit Crd Autopay/i }),
  ).toBeVisible();
  await filter.selectOption("Electricity");
  await expect(page.getByText(/^1 transaction\b/)).toBeVisible();
  await filter.selectOption("Insurance");
  await expect(page.getByText(/^1 transaction\b/)).toBeVisible();
  await mainNav(page, "Reports");
  await expect(page.getByText("$210.00").first()).toBeVisible();
});
