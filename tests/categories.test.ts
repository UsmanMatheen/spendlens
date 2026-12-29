import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { testDatabase } from "./d1";
import { database, ingest } from "../worker/store";
import * as s from "../worker/schema";
import { transactionInput } from "../shared/types";
import { WorkersAIProvider } from "../worker/ai";
import { app } from "../worker/index";
import type { Env } from "../worker/env";
let fixture: ReturnType<typeof testDatabase>;
const env = () =>
  ({
    DB: fixture.binding,
    APP_URL: "http://localhost:5173",
    BETTER_AUTH_SECRET: "test-secret-with-at-least-thirty-two-characters",
    TOKEN_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    PLAID_ENV: "sandbox",
    AI_ENABLED: "false",
    DEMO_ENABLED: "false",
    AI_TEXT_MODEL: "text",
    AI_VISION_MODEL: "vision",
    AI_EMBEDDING_MODEL: "embedding",
    INTERNAL_USER: "u",
  }) as Env;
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
describe("Income and Transfers outside spending", () => {
  it("answers an Income question with the money received, and spending questions without it", async () => {
    const db = database(fixture.binding);
    const month = new Date().toISOString().slice(0, 7);
    const row = (description: string, amountCents: number, extra = {}) =>
      transactionInput.parse({
        accountId: "checking",
        date: month + "-01",
        description,
        amountCents,
        sourceType: "csv",
        sourceId: description,
        ...extra,
      });
    await ingest(db, "u", row("ACME CORP", 500000, { direction: "credit" }));
    await ingest(db, "u", row("INTERNAL TRANSFER TO SAVINGS", 20000));
    await ingest(db, "u", row("PATEL BROS 1234", 4000));
    // An income reversal going out reduces income.
    await ingest(
      db,
      "u",
      row("ACME CORP PAYROLL CORRECTION", 10000, { type: "income" }),
    );
    const ask = async (question: string) =>
      (await (
        await app.request(
          "http://localhost:5173/api/query",
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Origin: "http://localhost:5173",
            },
            body: JSON.stringify({ question }),
          },
          env(),
        )
      ).json()) as { totalCents: number; count: number };
    expect(await ask("income this month")).toMatchObject({
      totalCents: 490000,
      count: 2,
    });
    expect(await ask("show transfers this month")).toMatchObject({
      totalCents: 20000,
      count: 1,
    });
    expect((await ask("spending this month")).totalCents).toBe(4000);
  });
  it("never lets AI suggest Income or Transfers", async () => {
    const e = env();
    e.AI_ENABLED = "true";
    let prompt = "";
    e.AI = {
      run: async (_model: string, payload: unknown) => {
        prompt = JSON.stringify(payload);
        return { response: '{"category":"Income","confidence":0.9}' };
      },
    } as unknown as Env["AI"];
    await expect(
      new WorkersAIProvider(e, "u").classifyTransaction("ACME PAYROLL"),
    ).rejects.toThrow("AI_INVALID_OUTPUT");
    expect(prompt).not.toContain("Income");
    expect(prompt).not.toContain("Transfers");
  });
});
describe("income_transfers_categories migration", () => {
  it("refiles old non-spending rows by type and leaves your choices and rules alone", async () => {
    const db = database(fixture.binding);
    const base = {
      userId: "u",
      accountId: "checking",
      date: "2026-11-01",
      postedDate: null,
      description: "x",
      merchant: "x",
      amountCents: 100,
      personalCents: 100,
      currency: "USD",
      direction: "credit" as const,
      confidence: 1,
      sourceType: "csv" as const,
      tags: [],
      split: { mode: "mine" as const },
      createdAt: "",
      updatedAt: "",
    };
    const old = [
      ["pay", "income", "Other", "keyword"],
      ["comcast", "income", "Internet", "keyword"],
      ["cash", "reward", "Other", "keyword"],
      ["card", "credit_card_payment", "Other", "keyword"],
      ["save", "internal_transfer", "Other", "bank"],
      ["mine", "income", "Other", "user"],
      ["ruled", "income", "Gifts", "rule"],
      ["refund", "refund", "Amazon", "keyword"],
      ["bare", "refund", "Other", "keyword"],
      ["fee", "fee", "Fees & Interest", "keyword"],
      ["food", "expense", "Other", "review"],
      ["demo:2026-11:23:CARD", "credit_card_payment", "Other", "user"],
    ] as const;
    await db.insert(s.transactions).values(
      old.map(([id, type, category, classificationSource]) => ({
        ...base,
        id,
        sourceId: id,
        sourceType: id.startsWith("demo:")
          ? ("manual" as const)
          : base.sourceType,
        type,
        category,
        classificationSource,
      })),
    );
    fixture.sqlite.exec(
      readFileSync("migrations/0002_income_transfers_categories.sql", "utf8"),
    );
    const after = Object.fromEntries(
      (await db.select().from(s.transactions)).map((t) => [
        t.id,
        t.category + "/" + t.classificationSource,
      ]),
    );
    expect(after).toEqual({
      pay: "Income/type",
      comcast: "Income/type",
      cash: "Income/type",
      card: "Transfers/type",
      save: "Transfers/type",
      mine: "Other/user",
      ruled: "Gifts/rule",
      refund: "Amazon/keyword",
      bare: "Other/type",
      fee: "Fees & Interest/type",
      food: "Other/review",
      "demo:2026-11:23:CARD": "Transfers/user",
    });
  });
});
