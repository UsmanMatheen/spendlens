import { expect, type Page } from "@playwright/test";

/**
 * Every spec runs the browser in this zone (playwright.config.ts sets timezoneId),
 * so dates built here match the app's local "today" whatever the machine's zone is.
 */
export const TEST_TZ = "America/Chicago";

/** A date as YYYY-MM-DD in a zone (the test zone by default). */
export const localDate = (d: Date, timeZone = TEST_TZ) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);

/** Today where the test browser is: the app's "today", not the UTC date. */
export const today = () => localDate(new Date());

export const mainNav = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name, exact: true })
    .click();

const home = (page: Page) =>
  page.getByRole("heading", { name: "Your money, in focus." });

/**
 * Submits an auth form until it lands on the overview. Auth allows only a few
 * sign-ups and sign-ins per IP in a short window, so when the form reports
 * "Too many requests" we wait and submit again, as a person would.
 */
async function submitAuth(page: Page, button: string) {
  const limited = page
    .getByRole("alert")
    .filter({ hasText: "Too many requests" });
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.getByRole("button", { name: button, exact: true }).click();
    await expect(home(page).or(limited)).toBeVisible();
    if (await home(page).isVisible()) return;
    await page.waitForTimeout(11000);
  }
  await expect(home(page)).toBeVisible();
}

/** Creates a fresh fake user and returns its credentials. */
export async function signUp(page: Page, name: string, tag: string) {
  const email = `qa+${tag}-${Date.now()}@example.com`,
    password = crypto.randomUUID() + crypto.randomUUID();
  await page.goto("/");
  await page
    .getByRole("button", { name: "Create an account", exact: true })
    .click();
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await submitAuth(page, "Create your account");
  return { email, password };
}

/** Signs in from the sign-in form that is already on screen. */
export async function signIn(page: Page, email: string, password: string) {
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await submitAuth(page, "Sign in");
}

export async function addManualAccount(page: Page, name = "QA Card") {
  await mainNav(page, "Accounts");
  await page.getByRole("button", { name: "Add a manual account" }).click();
  await page.getByLabel("Account name").fill(name);
  await page.getByLabel("Institution", { exact: true }).fill("QA Bank");
  await page.getByRole("button", { name: "Add account", exact: true }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
}

/** Imports a Date,Description,Amount CSV (positive amounts are expenses). */
export async function importCsv(page: Page, filename: string, rows: string) {
  await mainNav(page, "Import");
  await page.locator("input[type=file]").setInputFiles({
    name: filename,
    mimeType: "text/csv",
    buffer: Buffer.from("Date,Description,Amount\n" + rows),
  });
  await expect(
    page.getByRole("heading", { name: "One last look before importing" }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Confirm import", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page.getByText(filename, { exact: true })).toBeVisible();
}
