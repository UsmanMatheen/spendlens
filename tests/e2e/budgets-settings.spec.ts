import { test, expect } from "@playwright/test";
import { today, mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Journeys: plan a month with an overall and a category budget that track real spending,
// edit a transaction on a phone, and keep preferences across reloads.

test("overall and category budgets track imported spending and go over plan", async ({
  page,
}) => {
  await signUp(page, "QA Budgets", "bud");
  await addManualAccount(page);
  const d = today();
  await importCsv(
    page,
    "qa-budget.csv",
    `${d},WHOLE FOODS MKT 77,82.10\n${d},TRADER JOES 552,40.00\n${d},SHELL OIL 123,30.00\n`,
  );

  await mainNav(page, "Budgets");
  await page.getByRole("button", { name: "Set a budget" }).click();
  await expect(
    page.getByRole("heading", { name: "Your monthly spending plan" }),
  ).toBeVisible();
  await page.getByLabel("Monthly amount ($)").fill("1000");
  await page.getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText("$1,000.00").first()).toBeVisible();

  // A Groceries budget smaller than the grocery spend shows as over plan.
  await page.getByRole("button", { name: "Add a category budget" }).click();
  await expect(
    page.getByRole("heading", { name: "A budget for this category" }),
  ).toBeVisible();
  // The select's accessible name includes its current value, so match the prefix.
  await page
    .getByRole("combobox", { name: /^Category/ })
    .selectOption("Groceries");
  await page.getByLabel("Monthly amount ($)").fill("100");
  await page.getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  const groceries = page
    .getByRole("heading", { name: "Groceries", exact: true })
    .locator("xpath=ancestor::*[contains(@class,'category-budget')]");
  await expect(groceries.getByText("$122.10")).toBeVisible();
  await expect(groceries.getByText("$22.10 over")).toBeVisible();
  await expect(groceries.getByText("Over budget")).toBeVisible();

  // Raising it brings it back within plan.
  await page.getByRole("button", { name: "Edit Groceries budget" }).click();
  await page.getByLabel("Monthly amount ($)").fill("200");
  await page.getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(groceries.getByText("$77.90 left")).toBeVisible();
  await expect(groceries.getByText("Within plan")).toBeVisible();

  // The overview's budget remaining agrees: $1,000 minus $152.10 spent.
  await mainNav(page, "Overview");
  await expect(page.locator(".metric.featured>strong")).toHaveText("$152.10");
  await expect(page.getByText("$847.90").first()).toBeVisible();
});

test("a transaction can be edited end to end on a 390px phone", async ({
  page,
}) => {
  await signUp(page, "QA Mobile", "mob");
  await addManualAccount(page);
  await importCsv(
    page,
    "qa-mobile.csv",
    `${today()},STARBUCKS STORE 1001,5.50\n`,
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page
    .getByRole("navigation", { name: "Mobile navigation", exact: true })
    .getByRole("link", { name: "Activity", exact: true })
    .click();
  await page.getByRole("button", { name: /^Starbucks/ }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Snacks");
  await dialog.getByLabel("Notes").fill("Phone edit");
  const save = dialog.getByRole("button", { name: /Save & confirm/ });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport();
  await save.click();
  await expect(dialog).toBeHidden();
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.getByRole("button", { name: /^Starbucks/ }).click();
  await expect(dialog.getByLabel("Category", { exact: true })).toHaveValue(
    "Snacks",
  );
  await expect(dialog.getByLabel("Notes")).toHaveValue("Phone edit");
});

test("preferences persist after a reload", async ({ page }) => {
  await signUp(page, "QA Settings", "set");
  await page.goto("/settings");
  const weekStart = page.getByLabel("Week starts on");
  await expect(weekStart).toHaveValue("1");
  await weekStart.selectOption("0");
  const noSpend = page.getByLabel("Exclude fixed bills from no-spend days");
  // The checkbox is controlled by saved preferences, so it flips after the save returns.
  await noSpend.click();
  await expect(noSpend).toBeChecked();
  await expect(weekStart).toHaveValue("0");
  await page.reload();
  await expect(page.getByLabel("Week starts on")).toHaveValue("0");
  await expect(
    page.getByLabel("Exclude fixed bills from no-spend days"),
  ).toBeChecked();
});

// A phone user must still see which rows need attention (found missing in the
// 2026-12-23 audit; the status now shows inside the row on narrow screens).
test("phone transaction list shows the review status", async ({ page }) => {
  await signUp(page, "QA Phone", "phone");
  await addManualAccount(page);
  await importCsv(page, "qa-phone.csv", `${today()},ZQX TRADING 4471,27.54\n`);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/transactions");
  const row = page.getByRole("button", { name: /^Zqx Trading/ });
  await expect(row.getByText("Needs review", { exact: true })).toBeVisible();
});
