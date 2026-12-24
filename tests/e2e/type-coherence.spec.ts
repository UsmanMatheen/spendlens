import { test, expect } from "@playwright/test";
import { today, mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Journey: the edit dialog keeps category and type coherent as you choose, says what a type
// change will do before you save, and stops a change the row's direction rules out.

test("changing category or type shows the result and its effect before saving", async ({
  page,
}) => {
  await signUp(page, "QA Coherence", "coh");
  await addManualAccount(page);
  const d = today();
  // A negative amount is money coming in: an income row.
  await importCsv(
    page,
    "qa-coherence.csv",
    `${d},ACME PAYROLL,-2500.00\n${d},WHOLE FOODS MKT 77,82.10\n`,
  );
  await mainNav(page, "Transactions");

  await page.getByRole("button", { name: /^Acme Payroll/i }).click();
  const dialog = page.getByRole("dialog");
  const category = dialog.getByLabel("Category", { exact: true });
  const type = dialog.getByLabel("Transaction type");
  await expect(category).toHaveValue("Income");
  await expect(type).toHaveValue("income");
  await expect(dialog.getByText(/This will change the type/)).toHaveCount(0);

  // Income is never silently turned into spending: the reason shows and Save is disabled.
  await category.selectOption("Groceries");
  await expect(type).toHaveValue("income");
  await expect(dialog.getByRole("alert")).toContainText(
    "Income can't be filed under a spending category",
  );
  await expect(
    dialog.getByRole("button", { name: /Save & confirm/ }),
  ).toBeDisabled();
  // Choosing Refund as well is allowed, and says what it will do right away.
  await type.selectOption("refund");
  await expect(
    dialog.getByText(
      "This will change the type from Income to Refund: it will lower Groceries spending by $2,500.00.",
    ),
  ).toBeVisible();
  await expect(
    dialog.getByRole("button", { name: /Save & confirm/ }),
  ).toBeEnabled();
  // Back to Income: nothing changes any more, so the note goes away.
  await category.selectOption("Income");
  await type.selectOption("income");
  await expect(dialog.getByText(/This will change the type/)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  // Money going out can't be a refund: the reason shows and Save is disabled.
  await page.getByRole("button", { name: /^Whole Foods/i }).click();
  await type.selectOption("refund");
  await expect(dialog.getByRole("alert")).toContainText(
    "money going out, so its type can't be refund",
  );
  await expect(
    dialog.getByRole("button", { name: /Save & confirm/ }),
  ).toBeDisabled();
  // A card payment files under Transfers at once, with its effect.
  await type.selectOption("credit_card_payment");
  await expect(category).toHaveValue("Transfers");
  await expect(
    dialog.getByText(
      "This will change the type from Expense to Credit card payment: it will count as neither spending nor income.",
    ),
  ).toBeVisible();
  await dialog.getByRole("button", { name: /Save & confirm/ }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page
      .locator(".transaction-row")
      .filter({ hasText: "Whole Foods" })
      .getByText("Transfers", { exact: true }),
  ).toBeVisible();
});

test("a refund added by hand asks which purchase category it pays back", async ({
  page,
}) => {
  await signUp(page, "QA Refund", "refadd");
  await addManualAccount(page);
  await mainNav(page, "Transactions");
  await page
    .getByRole("main")
    .getByRole("button", { name: "Add expense" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Merchant", { exact: true }).fill("Shoe store");
  await dialog.getByLabel("Statement amount ($)").fill("40");
  await dialog.getByLabel("Transaction type").selectOption("refund");
  await expect(
    dialog.getByRole("heading", { name: "Add a refund" }),
  ).toBeVisible();
  const category = dialog.getByLabel("Category", { exact: true });
  await expect(category).toHaveValue("");
  await expect(
    dialog.getByText("Which purchase category is this money back from?"),
  ).toBeVisible();
  // Nothing is saved until a category is chosen.
  await dialog.getByRole("button", { name: "Add refund" }).click();
  await expect(dialog).toBeVisible();
  await category.selectOption("Clothing");
  await dialog.getByRole("button", { name: "Add refund" }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page
      .locator(".transaction-row")
      .filter({ hasText: "Shoe Store" })
      .getByText("Clothing", { exact: true }),
  ).toBeVisible();
});
