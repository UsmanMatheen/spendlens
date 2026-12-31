import { test, expect, type Page } from "@playwright/test";
import { mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Journeys: add an expense, income and a refund by hand; a refund with its category is
// settled (not sent to review); type and category that don't go together are refused with
// a readable reason and nothing is saved.

async function openAdd(page: Page) {
  await page
    .getByRole("main")
    .getByRole("button", { name: "Add expense" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  return dialog;
}

const row = (page: Page, name: RegExp) => page.getByRole("button", { name });

// Rows have no accessible container, so (as in the other specs) the row is found by its
// class and narrowed to the merchant; the category is read as visible text.
const withCategory = (page: Page, merchant: string, category: string) =>
  page
    .locator(".transaction-row")
    .filter({ hasText: merchant })
    .getByText(category, { exact: true });

test("hand-added expense, income and refund land where they belong, outside review", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signUp(page, "QA Hand Add", "hand");
  await addManualAccount(page);
  await mainNav(page, "Transactions");

  let dialog = await openAdd(page);
  await dialog.getByLabel("Merchant", { exact: true }).fill("Corner Cafe");
  await dialog.getByLabel("Statement amount ($)").fill("12.40");
  await dialog
    .getByLabel("Category", { exact: true })
    .selectOption("Restaurants");
  await dialog.getByRole("button", { name: "Add expense" }).click();
  await expect(dialog).toBeHidden();

  dialog = await openAdd(page);
  await dialog.getByLabel("Merchant", { exact: true }).fill("Side gig");
  await dialog.getByLabel("Statement amount ($)").fill("200");
  await dialog.getByLabel("Transaction type").selectOption("income");
  await expect(dialog.getByLabel("Category", { exact: true })).toHaveValue(
    "Income",
  );
  await dialog.getByRole("button", { name: /^Add/ }).last().click();
  await expect(dialog).toBeHidden();

  dialog = await openAdd(page);
  await dialog.getByLabel("Merchant", { exact: true }).fill("Shoe store");
  await dialog.getByLabel("Statement amount ($)").fill("5");
  await dialog.getByLabel("Transaction type").selectOption("refund");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Clothing");
  await dialog.getByRole("button", { name: "Add refund" }).click();
  await expect(dialog).toBeHidden();

  await expect(row(page, /^Corner Cafe/)).toBeVisible();
  await expect(row(page, /^Side gig/i)).toBeVisible();
  await expect(row(page, /^Shoe Store/i)).toBeVisible();
  // Nothing added by hand asks for review: the person already decided.
  await expect(
    page.getByText("Needs review", { exact: true }).filter({ visible: true }),
  ).toHaveCount(0);
  await mainNav(page, "Review inbox");
  await expect(
    page.getByRole("heading", { name: "All caught up. A clearer picture." }),
  ).toBeVisible();
  await expect(row(page, /^Shoe Store/i)).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const combo of [
  {
    name: "income filed under a spending category",
    type: "income",
    category: "Groceries",
    reason: "Groceries doesn't go with the type income",
  },
  {
    name: "an expense filed under Income",
    type: "expense",
    category: "Income",
    reason: "Income doesn't go with the type expense",
  },
  {
    name: "a transfer filed under a spending category",
    type: "internal_transfer",
    category: "Groceries",
    reason: "Groceries doesn't go with the type internal transfer",
  },
]) {
  test(`adding ${combo.name} is refused with a clear reason`, async ({
    page,
  }) => {
    await signUp(page, "QA Hand Refuse", "refuse");
    await addManualAccount(page);
    await mainNav(page, "Transactions");
    const dialog = await openAdd(page);
    await dialog.getByLabel("Merchant", { exact: true }).fill("Mismatch Co");
    await dialog.getByLabel("Statement amount ($)").fill("25");
    await dialog.getByLabel("Transaction type").selectOption(combo.type);
    await dialog
      .getByLabel("Category", { exact: true })
      .selectOption(combo.category);
    // Refused as you choose, before saving: the reason shows and Save is disabled.
    await expect(dialog.getByRole("alert")).toContainText(combo.reason);
    await expect(
      dialog.getByRole("button", { name: /^Add/ }).last(),
    ).toBeDisabled();
    // The dialog stays open with the person's input, and nothing was saved.
    await expect(dialog.getByLabel("Merchant", { exact: true })).toHaveValue(
      "Mismatch Co",
    );
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(row(page, /^Mismatch Co/i)).toHaveCount(0);
  });
}

test("remember-for-merchant on the only row offers no past update and saves the rule", async ({
  page,
}) => {
  await signUp(page, "QA Rule Single", "rule1");
  await addManualAccount(page);
  await importCsv(
    page,
    "qa-single.csv",
    `2026-12-10,STARBUCKS STORE 1001,5.50\n`,
  );
  await mainNav(page, "Transactions");
  await page.getByRole("button", { name: /^Starbucks/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Snacks");
  const preview = page.waitForResponse(
    (r) => r.url().includes("/api/rules/preview") && r.ok(),
  );
  await dialog.getByLabel("Always use this category for this merchant").check();
  // The edited row is left out of the count, so there is nothing past to update.
  const body = (await (await preview).json()) as { count: number };
  expect(body.count).toBe(0);
  await expect(dialog.getByText(/Also update/)).toHaveCount(0);
  await dialog.getByRole("button", { name: /Save/ }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByText("Transaction updated", { exact: true }),
  ).toBeVisible();
  await expect(withCategory(page, "Starbucks", "Snacks")).toBeVisible();
  // The rule is used by the next import.
  await importCsv(
    page,
    "qa-single-2.csv",
    `2026-12-11,STARBUCKS STORE 2002,4.25\n`,
  );
  await mainNav(page, "Transactions");
  await expect(withCategory(page, "Starbucks", "Snacks")).toHaveCount(2);
});

test("apply-to-past counts other rows only and updates exactly them", async ({
  page,
}) => {
  await signUp(page, "QA Rule Past", "rulep");
  await addManualAccount(page);
  await importCsv(
    page,
    "qa-past2.csv",
    `2026-12-10,STARBUCKS STORE 1001,5.50\n2026-12-11,STARBUCKS STORE 2002,4.25\n2026-12-12,WHOLE FOODS MKT 77,82.10\n`,
  );
  await mainNav(page, "Transactions");
  await page
    .getByRole("button", { name: /^Starbucks/ })
    .first()
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Snacks");
  await dialog.getByLabel("Always use this category for this merchant").check();
  const past = dialog.getByLabel(
    /Also update 1 past transaction from Starbucks/,
  );
  await expect(past).toBeVisible();
  await past.check();
  await dialog.getByRole("button", { name: /Save/ }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText("Updated 1 past transaction")).toBeVisible();
  await expect(withCategory(page, "Starbucks", "Snacks")).toHaveCount(2);
  await expect(withCategory(page, "Whole Foods", "Groceries")).toBeVisible();
});
