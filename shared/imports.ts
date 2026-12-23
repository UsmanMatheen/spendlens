import Papa from "papaparse";
import { transactionInput, type TransactionInput } from "./types";
import { cents } from "./money";
import { fromBankLabel } from "./categories";
export function parseDate(raw: string): string {
  const value = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})$/.exec(value);
  if (!m) throw new Error("Date must be YYYY-MM-DD or MM/DD/YYYY");
  return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
}
export function parseCSV(
  text: string,
  accountId: string,
  convention: "positive-expense" | "negative-expense" = "positive-expense",
): { rows: TransactionInput[]; errors: string[] } {
  const parsed = Papa.parse<Record<string, string>>(text, {
    header: true,
    skipEmptyLines: "greedy",
    transformHeader: (h) =>
      h
        .replace(/^\uFEFF/, "")
        .trim()
        .toLowerCase(),
  });
  const errors = parsed.errors.map(
      (e) => `Row ${(e.row ?? 0) + 2}: ${e.message}`,
    ),
    rows: TransactionInput[] = [];
  for (const [i, row] of parsed.data.entries()) {
    try {
      const date =
        row["transaction date"] ??
        row["date"] ??
        row["posted date"] ??
        row["posting date"];
      const description =
        row["description"] ?? row["merchant"] ?? row["payee"] ?? row["memo"];
      if (!date || !description)
        throw new Error("Missing date or description column");
      const debit = row["debit"]?.trim(),
        credit = row["credit"]?.trim();
      let amount: number, direction: "debit" | "credit";
      if (debit && credit && cents(debit) !== 0 && cents(credit) !== 0)
        throw new Error("Both debit and credit are nonzero");
      if (credit && cents(credit) !== 0) {
        amount = Math.abs(cents(credit));
        direction = "credit";
      } else if (debit) {
        amount = Math.abs(cents(debit));
        direction = "debit";
      } else {
        const signed = cents(row["amount"] ?? "");
        amount = Math.abs(signed);
        direction = (
          convention === "positive-expense" ? signed >= 0 : signed < 0
        )
          ? "debit"
          : "credit";
      }
      rows.push(
        transactionInput.parse({
          accountId,
          date: parseDate(date),
          description,
          amountCents: amount,
          direction,
          bankCategory: fromBankLabel(row["category"]),
          sourceType: "csv",
          confidence: 1,
        }),
      );
    } catch (e) {
      errors.push(
        `Row ${i + 2}: ${e instanceof Error ? e.message : "Invalid row"}`,
      );
    }
  }
  return { rows, errors };
}
export function parseStatementText(
  text: string,
  accountId: string,
  year: number,
): TransactionInput[] {
  const rows: TransactionInput[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m =
      /^\s*(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\d{4}-\d{2}-\d{2})\s+(.+?)\s+(-?\$?[\d,]+\.\d{2})\s*(CR)?\s*$/.exec(
        line,
      );
    if (!m) continue;
    try {
      const value = cents(m[3]),
        date = m[1].split("/").length === 2 ? m[1] + "/" + year : m[1];
      rows.push(
        transactionInput.parse({
          accountId,
          date: parseDate(date),
          description: m[2],
          amountCents: Math.abs(value),
          direction: value < 0 || m[4] ? "credit" : "debit",
          sourceType: "pdf",
          confidence: 0.85,
        }),
      );
    } catch {
      /* Unrecognized lines are shown in the extraction preview, never persisted. */
    }
  }
  return rows;
}
export const redact = (text: string) =>
  text.replace(/\b(?:\d[ -]?){12,19}\b/g, "[redacted account number]");
export async function sha256(bytes: ArrayBuffer | string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes,
  );
  return Array.from(new Uint8Array(digest), (x) =>
    x.toString(16).padStart(2, "0"),
  ).join("");
}
