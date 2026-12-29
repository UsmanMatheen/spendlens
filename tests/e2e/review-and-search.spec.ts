import { test, expect, type Page } from "@playwright/test";
import { today, mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Journeys: clear the review inbox for an uncertain import, and find transactions
// with the list search and the header "Search anything" palette.

async function signUpAndImport(page: Page, rows: string) {
  await signUp(page, "QA Review", "rev");
  await addManualAccount(page);
  await importCsv(page, "qa-review.csv", rows);
}

test("an uncertain import lands in the review inbox and leaves it once confirmed", async ({
  page,
}) => {
  const d = today();
  await signUpAndImport(
    page,
    `${d},ZQX TRADING 4471,27.54\n${d},STARBUCKS STORE 1001,5.50\n`,
  );
  await mainNav(page, "Review inbox");
  await expect(
    page.getByRole("heading", { name: "Needs your attention." }),
  ).toBeVisible();
  await expect(page.getByText(/^1 transaction ·/)).toBeVisible();
  // The row shows its status (one badge per layout; only the visible one counts).
  await expect(
    page.getByText("Needs review", { exact: true }).filter({ visible: true }),
  ).toHaveCount(1);
  // The confident Starbucks row is not asking for review.
  await expect(page.getByRole("button", { name: /^Starbucks/ })).toHaveCount(0);

  await page.getByRole("button", { name: /^Zqx Trading/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Confirm the merchant, category, and transaction type"),
  ).toBeVisible();
  // An unknown merchant falls back to Other until the user decides.
  await expect(dialog.getByLabel("Category", { exact: true })).toHaveValue(
    "Other",
  );
  await dialog
    .getByLabel("Category", { exact: true })
    .selectOption("Home Supplies");
  await dialog.getByRole("button", { name: /Save & confirm/ }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "All caught up. A clearer picture." }),
  ).toBeVisible();

  // The dashboard no longer reports anything waiting for review.
  await mainNav(page, "Overview");
  await expect(page.getByText(/transactions? need review/)).toHaveCount(0);
});

test("confirming a review row without changing anything clears it", async ({
  page,
}) => {
  const d = today();
  await signUpAndImport(page, `${d},ZQX TRADING 4471,27.54\n`);
  await mainNav(page, "Review inbox");
  await page.getByRole("button", { name: /^Zqx Trading/i }).click();
  const dialog = page.getByRole("dialog");
  // Other is the right answer here: save as is.
  await expect(dialog.getByLabel("Category", { exact: true })).toHaveValue(
    "Other",
  );
  await dialog.getByRole("button", { name: /Save & confirm/ }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "All caught up. A clearer picture." }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Review inbox", exact: true }),
  ).not.toHaveAttribute("aria-describedby", "review-count");
});

test("list search, its empty state, and the header search palette", async ({
  page,
}) => {
  const d = today();
  await signUpAndImport(
    page,
    `${d},STARBUCKS STORE 1001,5.50\n${d},STARBUCKS STORE 2002,4.25\n${d},WHOLE FOODS MKT 77,82.10\n`,
  );
  await mainNav(page, "Transactions");
  await expect(page.getByText(/^3 transactions/)).toBeVisible();
  const search = page.getByRole("main").getByLabel("Search transactions");
  await search.fill("starbucks");
  await expect(page.getByText(/^2 transactions/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Whole Foods/ })).toHaveCount(
    0,
  );
  await expect(page).toHaveURL(/search=starbucks/);

  await search.fill("no-such-merchant");
  await expect(
    page.getByRole("heading", { name: "Nothing here just yet." }),
  ).toBeVisible();
  await search.fill("");
  await expect(page.getByText(/^3 transactions/)).toBeVisible();

  // Header palette: Enter searches transactions, typing a page name jumps there.
  await mainNav(page, "Overview");
  await page.getByRole("button", { name: /Search anything/ }).click();
  const palette = page.getByRole("dialog", { name: "Find your way" });
  await palette.getByLabel("Search transactions").fill("whole");
  await palette.getByLabel("Search transactions").press("Enter");
  await expect(palette).toBeHidden();
  await expect(page).toHaveURL(/\/transactions\?search=whole/);
  await expect(page.getByText(/^1 transaction ·/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: /^Whole Foods/ }),
  ).toBeVisible();

  await page.getByRole("button", { name: /Search anything/ }).click();
  await palette.getByLabel("Search transactions").fill("budg");
  await palette.getByRole("button", { name: /Budgets/ }).click();
  await expect(page).toHaveURL(/\/budgets$/);
});
