import { test, expect } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
test("demo screens work at mobile, tablet, desktop and large desktop sizes", async ({
  page,
}) => {
  const login = JSON.parse(readFileSync(".local/demo-login.json", "utf8")) as {
    email: string;
    password: string;
  };
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await page.getByLabel("Email address").fill(login.email);
  await page.getByLabel("Password", { exact: true }).fill(login.password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Your money, in focus." }),
  ).toBeVisible();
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
      await expect(
        page.getByRole("heading", { name: "We couldn’t load this view" }),
      ).toHaveCount(0);
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        )
        .toBe(true);
    }
  }
  mkdirSync("docs/screenshots", { recursive: true });
  await page.setViewportSize({ width: 1440, height: 1050 });
  await page.goto("/");
  await expect(page.locator(".trend-chart .recharts-surface")).toBeVisible();
  await expect(page.locator(".trend-chart .recharts-area path").first()).toBeVisible();
  await expect(page.locator(".donut-wrap .recharts-pie-sector").first()).toBeVisible();
  await page.screenshot({
    path: "docs/screenshots/overview.png",
    fullPage: true,
    animations: "disabled",
  });
  await page.getByRole("button", { name: "Switch to dark mode" }).click();
  await page.screenshot({
    path: "docs/screenshots/dark.png",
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
    path: "docs/screenshots/mobile.png",
    fullPage: true,
    animations: "disabled",
  });
  expect(errors).toEqual([]);
});
