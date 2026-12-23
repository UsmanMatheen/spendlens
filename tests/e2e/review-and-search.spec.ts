import { test, expect, type Page } from "@playwright/test";

// Journeys: clear the review inbox for an uncertain import, and find transactions
// with the list search and the header "Search anything" palette.

const today = () => new Date().toISOString().slice(0, 10);
const mainNav = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name, exact: true })
    .click();

async function signUpAndImport(page: Page, rows: string) {
  await page.goto("/");
  await page
    .getByRole("button", { name: "Create an account", exact: true })
    .click();
  await page.getByLabel("Your name").fill("QA Review");
  await page.getByLabel("Email address").fill(`qa+rev-${Date.now()}@example.com`);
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
  await mainNav(page, "Import");
  await page.locator("input[type=file]").setInputFiles({
    name: "qa-review.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Date,Description,Amount\n" + rows),
  });
  await page
    .getByRole("button", { name: "Confirm import", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeHidden();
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
  await expect(page.getByText(/^1 transactions/)).toBeVisible();
  await expect(page.getByText("Needs review", { exact: true })).toBeVisible();
  // The confident Starbucks row is not asking for review.
  await expect(page.getByRole("button", { name: /^Starbucks/ })).toHaveCount(0);

  await page.getByRole("button", { name: /^Zqx Trading/i }).click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByText("Confirm the merchant, category, and transaction type"),
  ).toBeVisible();
  // An unknown merchant falls back to Other until the user decides.
  await expect(dialog.getByLabel("Category", { exact: true })).toHaveValue("Other");
  await dialog.getByLabel("Category", { exact: true }).selectOption("Home Supplies");
  await dialog.getByRole("button", { name: /Save & confirm/ }).click();
  await expect(dialog).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "All caught up. A clearer picture." }),
  ).toBeVisible();

  // The dashboard no longer reports anything waiting for review.
  await mainNav(page, "Overview");
  await expect(page.getByText(/transactions? need review/)).toHaveCount(0);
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
  const search = page
    .getByRole("main")
    .getByLabel("Search transactions");
  await search.fill("starbucks");
  await expect(page.getByText(/^2 transactions/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Whole Foods/ })).toHaveCount(0);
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
  await expect(page.getByText(/^1 transactions/)).toBeVisible();
  await expect(page.getByRole("button", { name: /^Whole Foods/ })).toBeVisible();

  await page.getByRole("button", { name: /Search anything/ }).click();
  await palette.getByLabel("Search transactions").fill("budg");
  await palette.getByRole("button", { name: /Budgets/ }).click();
  await expect(page).toHaveURL(/\/budgets$/);
});
