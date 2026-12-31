import { test, expect } from "@playwright/test";
import { mainNav, signUp, addManualAccount } from "./helpers";

// "Today" is the user's local date, not the UTC date. At 8pm on Dec 28 in Chicago it is
// already Dec 29 in UTC; the app must still treat Dec 28 as today.

test.use({ timezoneId: "America/Chicago" });

test("in the evening west of UTC, today is still the local date", async ({
  page,
}) => {
  await signUp(page, "QA Evening", "evening");
  await addManualAccount(page);

  // 2026-12-29T02:00Z is 8pm on Dec 28 in Chicago.
  await page.clock.setFixedTime(new Date("2026-12-29T02:00:00Z"));
  // The API is told the zone so its "today" matches.
  const request = page.waitForRequest((r) => /\/api\/(?!auth)/.test(r.url()));
  await page.reload();
  expect((await request).headers()["x-timezone"]).toBe("America/Chicago");
  await mainNav(page, "Transactions");
  await page
    .getByRole("main")
    .getByRole("button", { name: "Add expense" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByLabel("Transaction date")).toHaveValue("2026-12-28");
});
