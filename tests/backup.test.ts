import { describe, it, expect } from "vitest";
import {
  BackupError,
  contentKey,
  parseBackupText,
  validateBackup,
} from "../shared/backup";
const account = {
  id: "a1",
  name: "Card",
  institution: "Bank",
  type: "credit",
  mask: null,
  source: "manual",
  createdAt: "2026-01-01T00:00:00.000Z",
};
const tx = {
  id: "t1",
  accountId: "a1",
  date: "2026-03-01",
  description: "COFFEE",
  merchant: "Coffee",
  amountCents: 450,
  personalCents: 450,
  direction: "debit",
  type: "expense",
  category: "Coffee",
  confidence: 1,
  classificationSource: "keyword",
  sourceType: "manual",
  sourceId: "s1",
  split: { mode: "mine" },
  createdAt: "x",
  updatedAt: "x",
};
const file = (extra: Record<string, unknown> = {}) => ({
  format: "spendlens",
  version: 1,
  accounts: [account],
  transactions: [tx],
  ...extra,
});
const rejects = (raw: unknown, message: RegExp) => {
  let error: unknown;
  try {
    validateBackup(raw);
  } catch (e) {
    error = e;
  }
  expect(error).toBeInstanceOf(BackupError);
  expect((error as Error).message).toMatch(message);
  return error as BackupError;
};
describe("version-1 backup validation", () => {
  it("accepts a minimal file and fills defaults", () => {
    const backup = validateBackup(file());
    expect(backup.transactions[0]).toMatchObject({
      tags: [],
      notes: "",
      duplicateOf: null,
      merchantEntityId: null,
    });
    expect(backup.budgets).toEqual([]);
  });
  it("accepts an overall monthly budget alongside category budgets", () => {
    const backup = validateBackup(
      file({
        budgets: [
          { id: "b1", month: "2026-03", category: "Overall", amountCents: 200000 },
          { id: "b2", month: "2026-03", category: "Coffee", amountCents: 5000 },
        ],
      }),
    );
    expect(backup.budgets.map((b) => b.category)).toEqual(["Overall", "Coffee"]);
  });
  it("accepts an older file whose imports lack account, source type and status", () => {
    const backup = validateBackup(
      file({
        imports: [{ id: "i", filename: "a.csv", hash: "h", createdAt: "x" }],
      }),
    );
    expect(backup.imports[0]).toMatchObject({ report: null });
    expect(backup.imports[0].accountId).toBeUndefined();
  });
  it("drops fields it does not restore, including any user id", () => {
    const backup = validateBackup(
      file({ transactions: [{ ...tx, userId: "someone-else", extra: 1 }] }),
    );
    expect(backup.transactions[0]).not.toHaveProperty("userId");
    expect(backup.transactions[0]).not.toHaveProperty("extra");
  });
  it("rejects unknown versions and foreign files", () => {
    rejects(file({ version: 2 }), /version 2/);
    rejects(file({ format: "mint" }), /not a SpendLens backup/);
    rejects([], /not a SpendLens backup/);
  });
  it("rejects malformed rows with paths to the problem", () => {
    const error = rejects(
      file({ transactions: [{ ...tx, amountCents: 4.5, category: "Nope" }] }),
      /missing or invalid/,
    );
    expect(error.details.map((d) => d.path)).toEqual(
      expect.arrayContaining([
        "transactions.0.amountCents",
        "transactions.0.category",
      ]),
    );
  });
  it("rejects missing references and duplicate identities", () => {
    expect(
      rejects(
        file({ transactions: [{ ...tx, duplicateOf: "ghost" }] }),
        /don't fit together/,
      ).details[0],
    ).toEqual({
      path: "transactions.0.duplicateOf",
      message: "Refers to a transaction not in the backup",
    });
    rejects(
      file({ transactions: [tx, { ...tx, id: "t2" }] }),
      /don't fit together/,
    );
    rejects(
      file({
        refundLinks: [{ id: "r", refundId: "t1", purchaseId: "missing" }],
      }),
      /don't fit together/,
    );
  });
  it("refuses tokens, passwords and prototype keys while parsing", () => {
    expect(() => parseBackupText('{"password":"x"}')).toThrow(/bank tokens/);
    expect(() => parseBackupText('{"a":{"encrypted_token":"x"}}')).toThrow(
      /bank tokens/,
    );
    expect(() => parseBackupText('{"a":["access-production-123"]}')).toThrow(
      /bank tokens/,
    );
    expect(() => parseBackupText('{"__proto__":{"x":1}}')).toThrow(
      /disallowed key/,
    );
    expect(() =>
      parseBackupText('{"a":{"constructor":{"prototype":{}}}}'),
    ).toThrow(/disallowed key/);
    expect(() => parseBackupText("nope")).toThrow(/not valid JSON/);
  });
  it("fingerprints content case-insensitively on the description", () => {
    const base = { ...tx, description: "Coffee Shop " };
    expect(contentKey(base)).toBe(
      contentKey({ ...base, description: "COFFEE SHOP" }),
    );
    expect(contentKey(base)).not.toBe(
      contentKey({ ...base, amountCents: 451 }),
    );
  });
});
