// Screens smoke test on the seeded demo account (run `npm run db:seed` first).
//
// Screenshots go to Playwright's output folder (test-results/, gitignored) so a
// normal run leaves git clean. To refresh the README images in docs/screenshots,
// run: UPDATE_SCREENSHOTS=1 npx playwright test screens
import { test, expect } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { signIn } from "./helpers";
test("demo screens work at mobile, tablet, desktop and large desktop sizes", async ({
  page,
}, testInfo) => {
  const shots =
    process.env.UPDATE_SCREENSHOTS === "1"
      ? "docs/screenshots"
      : testInfo.outputPath("screenshots");
  const login = JSON.parse(readFileSync(".local/demo-login.json", "utf8")) as {
    email: string;
    password: string;
  };
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await signIn(page, login.email, login.password);
  for (const width of [390, 768, 1440, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const path of [
      "/transactions",
      "/accounts",
      "/import",
      "/review",
      "/budgets",
      "/insights",
      "/recurring",
      "/shared",
      "/reports",
      "/settings",
      "/",
    ]) {
      await page.goto(path);
      await expect(page.locator(".page-heading h1")).toBeVisible();
      // Every error state (ErrorState and inline errors) uses role="alert",
      // whatever its title says.
      await expect(page.getByRole("alert")).toHaveCount(0);
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        )
        .toBe(true);
    }
  }
  mkdirSync(shots, { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto("/");
  await expect(page.locator(".trend-chart .recharts-surface")).toBeVisible();
  await expect(
    page.locator(".trend-chart .recharts-area path").first(),
  ).toBeVisible();
  await expect(
    page.locator(".donut-wrap .recharts-pie-sector").first(),
  ).toBeVisible();
  await page.screenshot({
    path: `${shots}/overview.png`,
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.screenshot({
    path: `${shots}/dark.png`,
    fullPage: true,
    animations: "disabled",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
    )
    .toBe(true);
  await page.screenshot({
    path: `${shots}/mobile.png`,
    fullPage: true,
    animations: "disabled",
  });
  expect(errors).toEqual([]);
});
