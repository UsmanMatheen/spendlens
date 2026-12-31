/** A generated version-1 backup with `count` transactions, each with one provenance record. */
export function fakeBackup(count: number, sourcesPerTransaction = 1) {
  const stamp = "2026-01-01T00:00:00.000Z";
  const accounts = [
    {
      id: "a1",
      name: "Everyday Card",
      institution: "Test Bank",
      type: "credit",
      mask: "1111",
      source: "manual",
      createdAt: stamp,
    },
  ];
  const transactions = [],
    sources = [];
  for (let i = 0; i < count; i++) {
    const day = new Date(Date.UTC(2020, 0, 1) + (i % 2000) * 86_400_000)
      .toISOString()
      .slice(0, 10);
    transactions.push({
      id: "t" + i,
      accountId: "a1",
      date: day,
      postedDate: day,
      description: `CARD PURCHASE ${i} CORNER MARKET #${i % 97} SPRINGFIELD`,
      merchant: "Corner Market",
      merchantEntityId: null,
      amountCents: 100 + (i % 9000),
      personalCents: 100 + (i % 9000),
      currency: "USD",
      direction: "debit",
      type: "expense",
      category: "Groceries",
      pending: false,
      excluded: false,
      removed: false,
      review: false,
      reviewReason: null,
      duplicateOf: null,
      confidence: 0.9,
      classificationSource: "rule",
      bankCategory: null,
      sourceType: "csv",
      sourceId: "csv-row-" + i,
      notes: "",
      tags: [],
      split: { mode: "mine" },
      recurring: false,
      createdAt: stamp,
      updatedAt: stamp,
    });
    for (let k = 0; k < sourcesPerTransaction; k++)
      sources.push({
        id: `s${i}-${k}`,
        transactionId: "t" + i,
        sourceType: "csv",
        sourceId: k ? `csv-row-${i}-${k}` : "csv-row-" + i,
        importId: null,
        filename: "statement.csv",
        page: null,
        confidence: 1,
      });
  }
  return {
    format: "spendlens",
    version: 1,
    exportedAt: stamp,
    accounts,
    transactions,
    sources,
    budgets: [],
    rules: [],
    people: [],
    participants: [],
    refundLinks: [],
    goals: [],
    preferences: [],
    snapshots: [],
    imports: [],
  };
}
