import { test, expect } from "@playwright/test";

test("signup, cash ledger, splits, learning, budget, CSV reconciliation, dark mode and mobile", async ({
  page,
}, testInfo) => {
  const email = `e2e-${Date.now()}@example.test`,
    password = crypto.randomUUID() + crypto.randomUUID(),
    consoleErrors: string[] = [];
  page.on("pageerror", (e) => consoleErrors.push(e.message));
  await page.goto("/");
  await page
    .getByRole("button", { name: "Create an account", exact: true })
    .click();
  await page.getByLabel("Your name").fill("Alex Test");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Create your account" }).click();
  await expect(
    page.getByRole("heading", { name: "Your money, in focus." }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name: "Accounts", exact: true })
    .click();
  await page.getByRole("button", { name: "Add a manual account" }).click();
  await page.getByLabel("Account name").fill("Test cash");
  await page.getByLabel("Institution", { exact: true }).fill("Cash");
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Test cash" })).toBeVisible();
  await page
    .getByRole("button", { name: "Add expense", exact: true })
    .first()
    .click();
  await page.getByLabel("Merchant", { exact: true }).fill("ComEd");
  await page.getByLabel("Statement amount ($)").fill("217.37");
  await page
    .getByLabel("Category", { exact: true })
    .selectOption("Electricity");
  await page.getByLabel("Split this expense").selectOption("equal");
  await page.getByLabel("Number of people").fill("4");
  await expect(
    page.getByRole("dialog").getByText("$54.35", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Add expense", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name: "Transactions", exact: true })
    .click();
  await expect(page.getByText("ComEd", { exact: true })).toBeVisible();
  await expect(page.getByText("$54.35", { exact: true })).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name: "Budgets", exact: true })
    .click();
  await page.getByRole("button", { name: "Set a budget" }).click();
  await page.getByLabel("Monthly amount ($)").fill("2000");
  await page.getByRole("button", { name: "Save budget" }).click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name: "Import", exact: true })
    .click();
  const date = new Date().toISOString().slice(0, 10);
  await page
    .locator("input[type=file]")
    .setInputFiles({
      name: "test-statement.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        `Date,Description,Amount\n${date},PATEL BROS 1234,75.32\n${date},STARBUCKS 8391,6.25`,
      ),
    });
  await expect(
    page.getByRole("heading", { name: "One last look before importing" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Confirm import", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(
    page.getByText("test-statement.csv", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name: "Overview", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "Your money, in focus." }),
  ).toBeVisible();
  await expect(page.locator(".metric.featured>strong")).toHaveText("$135.92");
  await page.screenshot({
    path: testInfo.outputPath("overview-desktop.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({
    path: testInfo.outputPath("overview-dark.png"),
    fullPage: true,
  });
  for (const width of [390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .poll(() =>
        page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      )
      .toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: testInfo.outputPath("overview-mobile.png"),
    fullPage: true,
  });
  await page
    .getByRole("navigation", { name: "Mobile navigation", exact: true })
    .getByRole("button", { name: "More", exact: true })
    .click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Good to see you again." }),
  ).toBeVisible();
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your money, in focus." }),
  ).toBeVisible();
  expect(consoleErrors).toEqual([]);
});
