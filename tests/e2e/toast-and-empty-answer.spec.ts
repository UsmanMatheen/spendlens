import { test, expect, type Page } from "@playwright/test";
import { mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// A success toast closes on its own even when the pointer rests on it, sits clear of the
// phone nav, and an Insights question with no matches says so in a sentence.

async function hoverToastAndWaitGone(page: Page, text: string) {
  const toast = page
    .getByRole("listitem")
    .filter({ hasText: text })
    .first();
  await expect(toast).toBeVisible();
  // Rest the pointer on the toast: sonner alone would pause its timer here forever.
  await toast.hover();
  await page.waitForTimeout(1000);
  await toast.hover();
  await expect(toast).toBeVisible();
  // NOTICE_MS is 4s; allow for the exit animation.
  await expect(toast).toBeHidden({ timeout: 8000 });
}

test("a hovered success toast still closes on its own (desktop)", async ({
  page,
}) => {
  await signUp(page, "QA Toast", "toast");
  await mainNav(page, "Accounts");
  await page.getByRole("button", { name: "Add a manual account" }).click();
  await page.getByLabel("Account name").fill("QA Toast Card");
  await page.getByLabel("Institution", { exact: true }).fill("QA Bank");
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  await hoverToastAndWaitGone(page, "Account added");
});

test("on a phone a success toast sits above the nav and closes while hovered", async ({
  page,
}) => {
  await signUp(page, "QA Toast Phone", "toastphone");
  await mainNav(page, "Accounts");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Add a manual account" }).click();
  await page.getByLabel("Account name").fill("QA Phone Card");
  await page.getByLabel("Institution", { exact: true }).fill("QA Bank");
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  const toast = page
    .getByRole("listitem")
    .filter({ hasText: "Account added" })
    .first();
  await expect(toast).toBeVisible();
  const nav = page.getByRole("navigation", {
    name: "Mobile navigation",
    exact: true,
  });
  await expect(nav).toBeVisible();
  // Let the slide-in finish before measuring.
  await page.waitForTimeout(600);
  const t = (await toast.boundingBox())!;
  const n = (await nav.boundingBox())!;
  // The toast's bottom edge is above the bottom nav's top edge and inside the viewport.
  expect(t.y + t.height).toBeLessThanOrEqual(n.y);
  expect(t.x).toBeGreaterThanOrEqual(0);
  expect(t.x + t.width).toBeLessThanOrEqual(390);
  await hoverToastAndWaitGone(page, "Account added");
});

test("a question with no matches says 'Nothing matched' in a sentence", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-12-29T18:00:00Z") });
  await signUp(page, "QA Empty Answer", "emptyq");
  await addManualAccount(page);
  await importCsv(
    page,
    "qa-empty-answer.csv",
    "2026-12-10,WHOLE FOODS MKT 77,82.10\n2026-12-13,AMAZON REFUND,-150.00\n",
  );
  await mainNav(page, "Insights");
  const main = page.getByRole("main");
  const askFor = async (q: string) => {
    await page.getByLabel("Ask about your spending").fill(q);
    await page.getByRole("button", { name: "Ask" }).click();
  };

  // Only a refund at Amazon: a charge question finds nothing and explains refunds are left out.
  await askFor("biggest charges at Amazon");
  const status = main.getByRole("status").filter({ hasText: /^No charges/ });
  await expect(main.getByText("Nothing matched", { exact: true })).toBeVisible();
  await expect(status).toContainText(/No charges at Amazon in December 2026\./i);
  await expect(status).toContainText(/refund/i);
  await expect(main).not.toContainText("0 matching records");
  await expect(main).not.toContainText("$0.00 ·");

  // A merchant with no rows at all: the sentence names it and the period.
  await askFor("How much did I spend at Netflix");
  const none = main.getByRole("status").filter({ hasText: /^No spending/ });
  await expect(main.getByText("Nothing matched", { exact: true })).toBeVisible();
  await expect(none).toContainText(/Netflix/i);
  await expect(none).toContainText(/December 2026|through/);

  // A question that does match goes back to the count title.
  await askFor("Show charges over $50");
  await expect(main).toContainText("$82.10 · 1 matching record");
  await expect(main.getByText("Nothing matched", { exact: true })).toBeHidden();
});
