import { test, expect } from "@playwright/test";
import { today, mainNav, signUp, addManualAccount, importCsv } from "./helpers";

// Specs for defects found in the QA audit (2026-12-23). Each is marked fixme until
// the product is fixed; remove the fixme to turn it into a regression test.

const lastMonthDay = () => {
  const [y, m] = today().split("-").map(Number);
  const prev = m === 1 ? [y - 1, 12] : [y, m - 1];
  return `${prev[0]}-${String(prev[1]).padStart(2, "0")}-15`;
};

// Broken: the Review inbox nav item always shows the "waiting" dot, even with nothing to review
// (src/App.tsx renders it unconditionally for /review).
test("review inbox dot only shows when something needs review", async ({
  page,
}) => {
  await signUp(page, "QA Dot", "dot");
  const reviewLink = page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name: "Review inbox", exact: true });
  await expect(reviewLink).toBeVisible();
  await expect(reviewLink.locator(".nav-dot")).toHaveCount(0);
});

// Confusing: the overview says "N transactions need review" for the selected month,
// while the Review inbox lists every month, so the two numbers disagree.
test("overview review count matches the review inbox", async ({ page }) => {
  await signUp(page, "QA Count", "cnt");
  await addManualAccount(page);
  await importCsv(
    page,
    "qa-review-months.csv",
    `${today()},ZQX TRADING 4471,27.54\n${lastMonthDay()},QWV OUTLET 9902,12.00\n`,
  );
  await mainNav(page, "Review inbox");
  await expect(page.getByText(/^2 transactions/)).toBeVisible();
  await mainNav(page, "Overview");
  await expect(page.getByText(/\b2 in your Review inbox/)).toBeVisible();
});

// Polish: the last x-axis label of "The month so far" chart is clipped
// ("Dec 31" renders as "Dec 3") because it overflows the chart's right edge.
test("overview trend chart labels fit inside the chart", async ({ page }) => {
  await signUp(page, "QA Chart", "chart");
  await addManualAccount(page);
  await importCsv(
    page,
    "qa-chart.csv",
    `${today()},WHOLE FOODS MKT 77,82.10\n`,
  );
  await mainNav(page, "Overview");
  const svg = page.locator(".trend-chart svg").first();
  await expect(svg).toBeVisible();
  const overflow = await svg.evaluate((el) => {
    const right = el.getBoundingClientRect().right;
    return [...el.querySelectorAll("text")]
      .filter((t) => t.getBoundingClientRect().right > right + 0.5)
      .map((t) => t.textContent);
  });
  expect(overflow).toEqual([]);
});
