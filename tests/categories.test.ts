import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { testDatabase } from "./d1";
import { database, ingest } from "../worker/store";
import * as s from "../worker/schema";
import { transactionInput } from "../shared/types";
let fixture: ReturnType<typeof testDatabase>;
beforeEach(async () => {
  fixture = testDatabase();
  const db = database(fixture.binding);
  await db.insert(s.user).values({
    id: "u",
    name: "User",
    email: "u@example.test",
    emailVerified: false,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await db.insert(s.accounts).values([
    {
      id: "card",
      userId: "u",
      name: "Card",
      institution: "Bank",
      type: "credit",
      source: "manual",
      createdAt: "",
    },
    {
      id: "checking",
      userId: "u",
      name: "Checking",
      institution: "Bank",
      type: "depository",
      source: "manual",
      createdAt: "",
    },
  ]);
});
afterEach(() => fixture.close());
const credit = (accountId: string, description: string) =>
  transactionInput.parse({
    accountId,
    date: "2026-12-01",
    description,
    amountCents: 2500,
    direction: "credit",
    sourceType: "csv",
    sourceId: accountId + description,
  });
describe("type categories when saving", () => {
  it("files a card credit as a refund with its merchant, and a bank credit as Income", async () => {
    const db = database(fixture.binding);
    const refund = await ingest(db, "u", credit("card", "STARBUCKS 8391"));
    const pay = await ingest(db, "u", credit("checking", "ACME CORP"));
    const rows = await db.select().from(s.transactions);
    expect(rows.find((t) => t.id === refund.id)).toMatchObject({
      type: "refund",
      category: "Coffee",
    });
    expect(rows.find((t) => t.id === pay.id)).toMatchObject({
      type: "income",
      category: "Income",
      classificationSource: "type",
    });
  });
});
