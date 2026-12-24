import { and, eq } from "drizzle-orm";
import type { Env } from "./env";
import { database, ingest, newId, now } from "./store";
import * as s from "./schema";
import { transactionInput } from "../shared/types";
import { shiftMonth, iso, monthDays } from "../shared/analytics";
import { personalShare } from "../shared/money";
export async function seedDemo(env: Env, userId: string) {
  const db = database(env.DB),
    existing = await db
      .select()
      .from(s.accounts)
      .where(
        and(
          eq(s.accounts.userId, userId),
          eq(s.accounts.institution, "Demo · Chase"),
        ),
      )
      .get();
  if (existing) return;
  const ids = [newId(), newId(), newId()];
  await db.insert(s.accounts).values([
    {
      id: ids[0],
      userId,
      name: "Freedom Unlimited",
      institution: "Demo · Chase",
      type: "credit",
      mask: "3814",
      source: "manual",
      createdAt: now(),
    },
    {
      id: ids[1],
      userId,
      name: "Discover it",
      institution: "Demo · Discover",
      type: "credit",
      mask: "8271",
      source: "manual",
      createdAt: now(),
    },
    {
      id: ids[2],
      userId,
      name: "Everyday Checking",
      institution: "Demo · Chase",
      type: "checking",
      mask: "4221",
      source: "manual",
      createdAt: now(),
    },
  ]);
  const today = iso(new Date()),
    current = today.slice(0, 7);
  for (let back = 3; back >= 0; back--) {
    const month = shiftMonth(current, -back),
      last = back ? monthDays(month) : Number(today.slice(8));
    const events: [number, string, number, string, number][] = [
      [1, "RENT PAYMENT", 120000, "Rent", 2],
      [4, "ComEd PAYMENT", 21737, "Electricity", 2],
      [6, "Netflix", 2299, "Streaming", 1],
      [12, "Xfinity Internet", 6500, "Internet", 2],
      [20, "Spotify", 1199, "Subscriptions", 1],
      [27, "Planet Fitness", 2500, "Gym", 1],
    ];
    for (let day = 2; day <= last; day += 5)
      events.push([
        day,
        "PATEL BROS 1234",
        6532 + ((day * 137 + back * 511) % 3800),
        "Groceries",
        0,
      ]);
    for (let day = 3; day <= last; day += 6)
      events.push([day, "FRESH MEAT FACTORY", 7793, "Meat & Seafood", 1]);
    for (let day = 2; day <= last; day += 7)
      events.push([day, "SHELL OIL 02183", 3821 + day * 23, "Gas", 0]);
    for (let day = 5; day <= last; day += 6)
      events.push([
        day,
        "DD *DOORDASH",
        2834 + day * 41 + back * 180,
        "Delivery",
        1,
      ]);
    for (let day = 4; day <= last; day += 4)
      events.push([day, "STARBUCKS 8391", 625 + day * 3, "Coffee", 0]);
    events.push(
      [8, "Lula Cafe Restaurant", 6435 + back * 100, "Restaurants", 0],
      [18, "Sushi Kitchen", 4720, "Restaurants", 1],
      [16, "AMC 0876", 3198, "Movies", 0],
      [19, "AMAZON MKTPLACE", 6987, "Amazon", 1],
      [21, "AMAZON REFUND", 1999, "Amazon", 1],
      [22, "PURCHASE INTEREST", 1234, "Fees & Interest", 0],
      [23, "CHASE CREDIT CARD PAYMENT", 90000, "Transfers", 2],
      [24, "CASHBACK REWARD", 1522, "Income", 1],
      [25, "INTERNAL TRANSFER TO SAVINGS", 50000, "Transfers", 2],
    );
    for (const [day, description, amountCents, category, a] of events) {
      if (day > last) continue;
      const date = month + "-" + String(day).padStart(2, "0"),
        credit = /REFUND|CASHBACK/.test(description);
      const result = await ingest(
        db,
        userId,
        transactionInput.parse({
          accountId: ids[a],
          date,
          description,
          amountCents,
          category,
          direction: credit ? "credit" : "debit",
          sourceType: "manual",
          sourceId: `demo:${month}:${day}:${description}`,
          confidence: 1,
        }),
      );
      if (
        ["Rent", "Electricity", "Groceries", "Meat & Seafood"].includes(
          category,
        )
      ) {
        const split = { mode: "equal" as const, count: 4 };
        await db
          .update(s.transactions)
          .set({ split, personalCents: personalShare(amountCents, split) })
          .where(eq(s.transactions.id, result.id));
      }
      if (category === "Movies" && back === 0)
        await db
          .update(s.transactions)
          .set({ split: { mode: "others" }, personalCents: 0 })
          .where(eq(s.transactions.id, result.id));
    }
    for (const [category, amountCents, fixed] of [
      ["Overall", 220000, false],
      ["Groceries", 28000, false],
      ["Restaurants", 18000, false],
      ["Delivery", 15000, false],
      ["Gas", 20000, false],
      ["Rent", 30000, true],
      ["Movies", 7500, false],
      ["Coffee", 6500, false],
    ] as const)
      await db
        .insert(s.budgets)
        .values({ id: newId(), userId, month, category, amountCents, fixed });
  }
  await ingest(
    db,
    userId,
    transactionInput.parse({
      accountId: ids[0],
      date: today,
      description: "AL BAYAN GROCERY INC",
      amountCents: 2754,
      confidence: 0.55,
      sourceType: "manual",
      sourceId: "demo:review",
    }),
  );
  await ingest(
    db,
    userId,
    transactionInput.parse({
      accountId: ids[1],
      date: today,
      description: "LOCAL MERCHANT 782",
      amountCents: 1890,
      pending: true,
      sourceType: "manual",
      sourceId: "demo:pending",
    }),
  );
  await db
    .insert(s.preferences)
    .values({ userId, onboarded: true })
    .onConflictDoUpdate({
      target: s.preferences.userId,
      set: { onboarded: true },
    });
}
