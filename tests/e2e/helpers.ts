import { expect, type Page } from "@playwright/test";

export const today = () => new Date().toISOString().slice(0, 10);

export const mainNav = (page: Page, name: string) =>
  page
    .getByRole("navigation", { name: "Main navigation", exact: true })
    .getByRole("link", { name, exact: true })
    .click();

/**
 * Creates a fresh fake user. Auth allows only a few sign-ups per IP in a short
 * window, so when the form reports "Too many requests" we wait and submit again,
 * as a person would.
 */
export async function signUp(page: Page, name: string, tag: string) {
  const email = `qa+${tag}-${Date.now()}@example.com`;
  await page.goto("/");
  await page
    .getByRole("button", { name: "Create an account", exact: true })
    .click();
  await page.getByLabel("Your name").fill(name);
  await page.getByLabel("Email address").fill(email);
  await page
    .getByLabel("Password", { exact: true })
    .fill(crypto.randomUUID() + crypto.randomUUID());
  const home = page.getByRole("heading", { name: "Your money, in focus." }),
    limited = page.getByRole("alert").filter({ hasText: "Too many requests" });
  for (let attempt = 0; attempt < 4; attempt++) {
    await page.getByRole("button", { name: "Create your account" }).click();
    await expect(home.or(limited)).toBeVisible();
    if (await home.isVisible()) return email;
    await page.waitForTimeout(11000);
  }
  await expect(home).toBeVisible();
  return email;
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
