import { test, expect, type Page } from "@playwright/test";
import { mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// A refund bigger than the category's spending floors that category at $0 and shows the
// excess as "Net refund", never as negative spending. Overview, budgets, reports and
// insights must agree on the same spending total.

// The CSV is December 2026; the browser clock is pinned there so the app opens on it.
test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-29T18:00:00Z"));
});

const noNegativeMoney = async (page: Page) =>
  expect(page.getByRole("main")).not.toContainText(/[-\u2212]\s?\$/);

test("a refund larger than its category's spending shows as net refund everywhere", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await signUp(page, "QA Net Refund", "netrefund");
  await addManualAccount(page);
  await importCsv(
    page,
    "qa-net-refund.csv",
    [
      "2026-12-10,WHOLE FOODS MKT 77,82.10",
      "2026-12-11,STARBUCKS STORE 1001,5.50",
      "2026-12-12,SHELL OIL 5544,40.00",
      "2026-12-13,AMAZON REFUND,-150.00",
    ].join("\n") + "\n",
  );
  const main = page.getByRole("main");

  // Overview: spending is the three purchases; the refund is reported beside it.
  await mainNav(page, "Overview");
  await expect(main.getByText("December 2026").first()).toBeVisible();
  const spend = main
    .getByText("My actual spend", { exact: true })
    .locator(
      "xpath=ancestor::*[self::article or self::section or self::div][1]",
    );
  await expect(spend).toContainText("$127.60");
  await expect(spend).toContainText("Net refund $150.00");
  const breakdown = page
    .getByRole("heading", { name: "Where it went" })
    .locator("xpath=ancestor::section[1]");
  await expect(breakdown).toContainText("$127.60");
  await expect(breakdown).toContainText("Net refund $150.00");
  await noNegativeMoney(page);

  // Budgets: the same spent figure, and no budget yet.
  await mainNav(page, "Budgets");
  await expect(main.getByText("$127.60 spent so far")).toBeVisible();
  await expect(main.getByText("Set your budget").first()).toBeVisible();
  await noNegativeMoney(page);

  // Reports: same total; Amazon is $0.00 with its net refund, refunds received $150.
  await mainNav(page, "Reports");
  await expect(
    page.getByRole("heading", { name: "A story worth understanding." }),
  ).toBeVisible();
  await expect(main.getByText("$127.60").first()).toBeVisible();
  const monthWent = page
    .getByRole("heading", { name: "Where the month went" })
    .locator("xpath=ancestor::section[1]");
  await expect(monthWent).toContainText("Net refund $150.00");
  await expect(main.getByText("Refunds received")).toBeVisible();
  await noNegativeMoney(page);

  // Insights: asking for the month gives the same total and the net refund; the calendar
  // shows the refund day as money back.
  await mainNav(page, "Insights");
  await page
    .getByLabel("Ask about your spending")
    .fill("How much did I spend this month?");
  await page.getByRole("button", { name: "Ask" }).click();
  await expect(main.getByText(/^\$127\.60 · 4 matching records/)).toBeVisible();
  const answer = main
    .locator(".card")
    .filter({ hasText: /4 matching records/ });
  await expect(answer.getByText("Net refund $150.00")).toBeVisible();
  await expect(
    main.getByRole("button", { name: /^December 13: .*net refund \$150\.00$/ }),
  ).toContainText("Net refund $150.00");
  await noNegativeMoney(page);

  expect(errors).toEqual([]);
});
