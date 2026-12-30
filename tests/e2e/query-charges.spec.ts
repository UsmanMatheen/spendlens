import { test, expect, type Page } from "@playwright/test";
import { mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Insights questions about charges count only purchases, list exactly the rows they count,
// and never show a refund as spending. Reports and "What changed" add up and avoid empty rows.

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-29T18:00:00Z"));
});

const ROWS = [
  "2026-12-10,WHOLE FOODS MKT 77,82.10",
  "2026-12-11,STARBUCKS STORE 1001,5.50",
  "2026-12-12,SHELL OIL 5544,40.00",
  "2026-12-13,AMAZON REFUND,-150.00",
];

const cents = (text: string) => Math.round(Number(text.replace(/[$,]/g, "")) * 100);

async function ask(page: Page, question: string) {
  await page.getByLabel("Ask about your spending").fill(question);
  await page.getByRole("button", { name: "Ask" }).click();
  const answer = page
    .getByRole("main")
    .locator(".card")
    .filter({ hasText: /matching records?/ });
  await expect(answer).toBeVisible();
  return answer;
}

test("charge questions count purchases only and every listed row is counted", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await signUp(page, "QA Query", "query");
  await addManualAccount(page);
  await importCsv(page, "qa-query.csv", ROWS.join("\n") + "\n");
  const main = page.getByRole("main");

  await mainNav(page, "Insights");

  // Over $50: only Whole Foods; the refund is not a charge and adds no net-refund line.
  let answer = await ask(page, "Show charges over $50");
  await expect(answer).toContainText("$82.10 · 1 matching record");
  await expect(answer).not.toContainText("1 matching records");
  await expect(answer).not.toContainText("Net refund");
  await expect(answer.getByText("charges", { exact: false }).first()).toBeVisible();
  await expect(answer).toContainText(/WHOLE FOODS/i);
  await expect(answer).not.toContainText(/AMAZON|STARBUCKS|SHELL/i);

  // Amazon: the only row is a refund, so the answer is a net refund, never negative spending.
  answer = await ask(page, "How much did I spend at Amazon");
  await expect(answer).toContainText("Net refund $150.00");
  await expect(answer).not.toContainText(/[-\u2212]\s?\$/);

  // Largest purchases: biggest first, refund excluded, count equals rows listed.
  answer = await ask(page, "largest purchases");
  await expect(answer).toContainText("$127.60 · 3 matching records");
  await expect(answer).not.toContainText(/AMAZON/i);
  await expect(answer).not.toContainText("Net refund");
  const text = (await answer.innerText()).toUpperCase();
  const order = ["WHOLE FOODS", "SHELL", "STARBUCKS"].map((m) => text.indexOf(m));
  expect(order.every((i) => i >= 0)).toBe(true);
  expect(order).toEqual([...order].sort((a, b) => a - b));

  // Reports: gross purchases − refunds = statement spend net of refunds − net refund.
  await mainNav(page, "Reports");
  await expect(
    page.getByRole("heading", { name: "A story worth understanding." }),
  ).toBeVisible();
  const statement = main
    .getByText("Statement spend, net of refunds", { exact: true })
    .locator("xpath=ancestor::*[self::article or self::div][1]");
  const stText = await statement.innerText();
  const net = cents(stText.match(/net of refunds\s*\n?\s*(\$[\d,.]+)/)![1]);
  const purchases = cents(stText.match(/Gross purchases\s(\$[\d,.]+)/)![1]);
  const refunds = cents(stText.match(/Refunds\s(\$[\d,.]+)/)![1]);
  const netRefund = cents(stText.match(/Net refund\s*(\$[\d,.]+)/)![1]);
  expect([purchases, refunds, net, netRefund]).toEqual([12760, 15000, 12760, 15000]);
  expect(purchases - refunds).toBe(net - netRefund);

  // "What changed" has no $0 → $0 row; a refund-only category says so.
  await expect(main).not.toContainText("$0.00 → $0.00");

  // Overview shows the same labelled facts.
  await mainNav(page, "Overview");
  const facts = main
    .getByText("Gross purchases", { exact: false })
    .first()
    .locator("xpath=..");
  await expect(facts).toContainText("$127.60");
  await expect(main.getByText("Set your budget").first()).toBeVisible();

  // No plural slips anywhere we visited.
  for (const nav of ["Overview", "Reports", "Insights", "Budgets"]) {
    await mainNav(page, nav);
    await expect(main).not.toContainText(/\b1 (records|days|transactions|charges|elapsed days)\b/);
    await expect(main).not.toContainText(/\b(0|[2-9]|\d{2,}) (record|day|transaction|charge)\b(?!s)/);
  }

  expect(errors).toEqual([]);
});
