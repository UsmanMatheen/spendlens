import type { Transaction, Budget, Recurring } from "./types";
import { total, spend, spending, spent, spendingTypes } from "./ledger";
import { sum, median, ratio } from "./money";
/**
 * The UTC calendar date of `d`, for date arithmetic on noon-UTC dates. Never use it for
 * "today": in the evening west of UTC it is already tomorrow. Use `localToday` or `todayFor`.
 */
export const iso = (d: Date) => d.toISOString().slice(0, 10);
/**
 * Today's date (YYYY-MM-DD) where the user is. Without a zone it is the runtime's local date:
 * the device's in the browser, UTC in a Worker. With an IANA zone ("America/Chicago") it is
 * that zone's date. Throws RangeError for an unknown zone; `todayFor` validates instead.
 */
export function localToday(now = new Date(), timeZone?: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return part("year") + "-" + part("month") + "-" + part("day");
}
/**
 * Today on the server for a client-supplied IANA time zone (the `X-Timezone` header). A
 * missing, malformed or unknown zone falls back to the UTC date.
 */
export function todayFor(
  timeZone: string | null | undefined,
  now = new Date(),
) {
  if (timeZone && timeZone.length <= 64 && /^[A-Za-z0-9_+\-/]+$/.test(timeZone))
    try {
      return localToday(now, timeZone);
    } catch {
      // Unknown zone: use UTC below.
    }
  return iso(now);
}
export const monthDays = (month: string) =>
  new Date(
    Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0),
  ).getUTCDate();
export function shiftMonth(month: string, delta: number) {
  const d = new Date(month + "-01T12:00:00Z");
  d.setUTCMonth(d.getUTCMonth() + delta);
  return iso(d).slice(0, 7);
}
/**
 * Smallest previous amount a percentage change is measured against. A base under $50 is a
 * coffee or two, and a percentage on it ("6097.7% more") is noise, not a trend.
 */
export const minComparisonBaseCents = 5000;
/**
 * Change from `previous` to `current` in basis points, or null when there is no fair base:
 * the previous amount is under $50, or under a tenth of the current one (more than a tenfold
 * jump, which almost always means history started part-way through that period). The cent
 * difference is still reported separately, so nothing is hidden.
 */
export function changeBps(current: number, previous: number): number | null {
  if (previous < minComparisonBaseCents || previous * 10 < current) return null;
  return ratio(current - previous, 10000, previous);
}
type MerchantRow = Pick<Transaction, "merchant"> & {
  merchantEntityId?: string | null;
};
/**
 * One merchant per Plaid merchant identity, so "AMZN Mktp US*2K4" and "Amazon.com" are one
 * place (FINANCIAL_CALCULATIONS.md, "Merchants"). A row without an identity joins the
 * identity whose rows carry its name, when exactly one does (an imported "Amazon" next to bank
 * rows named Amazon); otherwise it groups by name, case ignored. The display name is the name
 * the identity's rows use most (the bank's merchant name), else the most common spelling;
 * ties go to the first in code-point order, the same on every device. Every name seen is kept in `names`.
 */
export function merchantGroups(rows: MerchantRow[]) {
  const lower = (t: MerchantRow) => t.merchant.toLowerCase(),
    entitiesByName = new Map<string, Set<string>>();
  for (const t of rows)
    if (t.merchantEntityId)
      entitiesByName.set(
        lower(t),
        (entitiesByName.get(lower(t)) ?? new Set()).add(t.merchantEntityId),
      );
  const entityOf = (t: MerchantRow) => {
    if (t.merchantEntityId) return t.merchantEntityId;
    const ids = entitiesByName.get(lower(t));
    return ids?.size === 1 ? [...ids][0] : null;
  };
  const key = (t: MerchantRow) => {
    const id = entityOf(t);
    return id ? "id:" + id : "name:" + lower(t);
  };
  // Names counted per group; for an identity, only its own rows' names choose the display name.
  const counts = new Map<string, Map<string, number>>(),
    names = new Map<string, Set<string>>();
  for (const t of rows) {
    const k = key(t);
    names.set(k, (names.get(k) ?? new Set()).add(t.merchant));
    if (k.startsWith("id:") && !t.merchantEntityId) continue;
    const c = counts.get(k) ?? new Map<string, number>();
    counts.set(k, c.set(t.merchant, (c.get(t.merchant) ?? 0) + 1));
  }
  // Every identity group has rows of its own, so every group has counted names.
  const pick = (k: string) =>
    [...counts.get(k)!].sort(
      (a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1),
    )[0][0];
  return {
    key,
    /** Plaid's merchant identity for a row's group, or null when it groups by name. */
    entityOf,
    name: (k: string) => pick(k),
    names: (k: string) => [...(names.get(k) ?? [])].sort(),
  };
}
export function detectRecurring(
  transactions: Transaction[],
  asOf: string,
): Recurring[] {
  const grouped = new Map<string, Transaction[]>(),
    merchants = merchantGroups(transactions);
  for (const t of transactions) {
    if (
      t.date > asOf ||
      t.pending ||
      t.removed ||
      t.excluded ||
      t.duplicateOf ||
      !spendingTypes.has(t.type)
    )
      continue;
    const key = merchants.key(t) + "|" + t.accountId;
    grouped.set(key, [...(grouped.get(key) ?? []), t]);
  }
  const result: Recurring[] = [];
  for (const rows of grouped.values()) {
    rows.sort((a, b) => a.date.localeCompare(b.date));
    const last = rows.at(-1)!;
    const eligible =
      last.recurring ||
      [
        "Rent",
        "Electricity",
        "Gas Utility",
        "Water",
        "Internet",
        "Phone",
        "Streaming",
        "Subscriptions",
        "Gym",
        "Insurance",
        "Vehicle Insurance",
      ].includes(last.category);
    if (!eligible || rows.length < 2) continue;
    const gaps = rows
      .slice(1)
      .map(
        (t, i) => (Date.parse(t.date) - Date.parse(rows[i].date)) / 86400000,
      );
    const gap = median(gaps.map(Math.round));
    const cadence =
      gap >= 26 && gap <= 35
        ? "monthly"
        : gap >= 6 && gap <= 8
          ? "weekly"
          : gap >= 350 && gap <= 380
            ? "annual"
            : null;
    if (
      !cadence ||
      gaps.some(
        (g) =>
          Math.abs(g - gap) >
          (cadence === "monthly" ? 5 : cadence === "annual" ? 15 : 2),
      )
    )
      continue;
    const typical = median(rows.map((t) => t.amountCents));
    if (
      rows.filter(
        (t) =>
          Math.abs(t.amountCents - typical) >
          Math.max(500, ratio(typical, 30, 100)),
      ).length > 1
    )
      continue;
    const next = new Date(last.date + "T12:00:00Z");
    if (cadence === "monthly") {
      const day = next.getUTCDate();
      next.setUTCDate(1);
      next.setUTCMonth(next.getUTCMonth() + 1);
      next.setUTCDate(Math.min(day, monthDays(iso(next).slice(0, 7))));
    } else if (cadence === "annual")
      next.setUTCFullYear(next.getUTCFullYear() + 1);
    else next.setUTCDate(next.getUTCDate() + 7);
    // A missing expected payment is overdue, not evidence of an endless active subscription.
    if (Date.parse(asOf) - next.getTime() > 45 * 86400000) continue;
    result.push({
      merchant: merchants.name(merchants.key(last)),
      category: last.category,
      amountCents: last.amountCents,
      personalCents: last.personalCents,
      nextDate: iso(next),
      cadence,
      confidence:
        last.recurring || rows.length >= 3 ? "confirmed" : "estimated",
      priceChangeCents: last.amountCents - rows.at(-2)!.amountCents,
      transactionIds: rows.map((t) => t.id),
    });
  }
  return result.sort((a, b) => a.nextDate.localeCompare(b.nextDate));
}
export function analyze(
  transactions: Transaction[],
  budgets: Budget[],
  month: string,
  today = localToday(),
  weekStart = 1,
  excludeFixedNoSpend = false,
  includePending = false,
) {
  const days = monthDays(month),
    isFuture = month > today.slice(0, 7),
    elapsed = isFuture
      ? 0
      : month === today.slice(0, 7)
        ? Number(today.slice(8))
        : days;
  const end = month + "-" + String(Math.max(elapsed, 1)).padStart(2, "0"),
    prev = shiftMonth(month, -1),
    prevEnd =
      prev + "-" + String(Math.min(elapsed, monthDays(prev))).padStart(2, "0");
  const current = isFuture
    ? []
    : transactions.filter((t) => t.date >= month + "-01" && t.date <= end);
  const previous = isFuture
    ? []
    : transactions.filter((t) => t.date >= prev + "-01" && t.date <= prevEnd);
  const history = transactions.filter(
    (t) => t.date >= shiftMonth(month, -3) + "-01" && t.date < month + "-01",
  );
  // Spending figures floor at zero per category; refunds beyond a category's purchases are
  // reported as net refund instead (see FINANCIAL_CALCULATIONS.md, Spending).
  const personalTotals = spending(current, true, includePending),
    grossTotals = spending(current, false, includePending),
    personal = personalTotals.spentCents,
    gross = grossTotals.spentCents,
    previousSpend = spent(previous),
    pending = sum(
      current.filter((t) => t.pending).map((t) => spend(t, true, true)),
    );
  const monthlyBudgets = budgets.filter((b) => b.month === month),
    overall =
      monthlyBudgets.find((b) => b.category === "Overall")?.amountCents ?? 0;
  const recurring = detectRecurring(transactions, end);
  const upcoming = recurring.filter(
    (r) => r.nextDate > end && r.nextDate <= month + "-" + days,
  );
  const obligations = sum(upcoming.map((r) => r.personalCents));
  const fixedCategories = new Set(
    monthlyBudgets.filter((b) => b.fixed).map((b) => b.category),
  );
  for (const r of recurring) fixedCategories.add(r.category);
  const recurringIds = new Set(recurring.flatMap((r) => r.transactionIds));
  const historyVariable = history.filter((t) => !recurringIds.has(t.id));
  // Predict remaining variable spending by weekday, using observed history days including zero-spend days.
  const weekdaySums = Array<number>(7).fill(0),
    weekdayCounts = Array<number>(7).fill(0);
  const firstDate = transactions
    .filter((t) => !t.removed)
    .reduce((d, t) => (t.date < d ? t.date : d), today);
  const startHistory = [shiftMonth(month, -3) + "-01", firstDate]
    .sort()
    .at(-1)!;
  for (
    let d = new Date(startHistory + "T12:00:00Z");
    iso(d) < month + "-01";
    d.setUTCDate(d.getUTCDate() + 1)
  )
    weekdayCounts[d.getUTCDay()]++;
  for (const t of historyVariable)
    weekdaySums[new Date(t.date + "T12:00:00Z").getUTCDay()] += spend(t);
  let variableForecast = 0;
  const historyDays = sum(weekdayCounts),
    currentVariable = spent(current.filter((t) => !recurringIds.has(t.id)));
  for (let day = elapsed + 1; day <= days; day++) {
    const w = new Date(
      month + "-" + String(day).padStart(2, "0") + "T12:00:00Z",
    ).getUTCDay();
    variableForecast +=
      historyDays >= 28 && weekdayCounts[w]
        ? ratio(Math.max(0, weekdaySums[w]), 1, weekdayCounts[w])
        : elapsed
          ? ratio(Math.max(currentVariable, 0), 1, elapsed)
          : 0;
  }
  const projection = personal + obligations + variableForecast,
    margin = ratio(variableForecast, historyDays >= 60 ? 15 : 35, 100);
  const budgetRemaining = overall - personal,
    necessities = new Set([
      "Groceries",
      "Meat & Seafood",
      "Gas",
      "Pharmacy",
      "Medical",
      "Public Transit",
    ]);
  const historyEssential = spent(
    historyVariable.filter((t) => necessities.has(t.category)),
  );
  const essentialReserve = historyDays
    ? ratio(Math.max(0, historyEssential), days - elapsed, historyDays)
    : sum(
        monthlyBudgets
          .filter((b) => necessities.has(b.category))
          .map((b) =>
            Math.max(
              0,
              b.amountCents -
                spent(current.filter((t) => t.category === b.category)),
            ),
          ),
      );
  const pendingReserve = Math.max(0, pending),
    discretionary = overall
      ? Math.max(
          0,
          budgetRemaining -
            obligations -
            essentialReserve -
            (includePending ? 0 : pendingReserve),
        )
      : 0;
  const categoryNames = [
    ...new Set([...current, ...previous, ...history].map((t) => t.category)),
  ];
  const categoryData = categoryNames
    .map((category) => {
      const rows = current.filter((t) => t.category === category),
        amount = personalTotals.byCategory.get(category) ?? 0,
        before = spent(previous.filter((t) => t.category === category));
      const historical = [1, 2, 3].map((i) =>
        spent(
          history.filter(
            (t) =>
              t.category === category &&
              t.date.startsWith(shiftMonth(month, -i)),
          ),
        ),
      );
      const budget =
        monthlyBudgets.find((b) => b.category === category)?.amountCents ?? 0;
      return {
        category,
        amountCents: amount,
        netRefundCents: spending(rows, true, includePending).netRefundCents,
        previousCents: before,
        differenceCents: amount - before,
        changeBps: changeBps(amount, before),
        budgetCents: budget,
        historicalMedianCents: median(historical),
        count: rows.filter((t) => spend(t, true, includePending) > 0).length,
      };
    })
    .filter(
      (c) =>
        c.amountCents ||
        c.netRefundCents ||
        c.previousCents ||
        c.historicalMedianCents,
    )
    .sort((a, b) => b.amountCents - a.amountCents);
  const daily = Array.from({ length: days }, (_, i) => {
    const date = month + "-" + String(i + 1).padStart(2, "0"),
      pd = prev + "-" + String(i + 1).padStart(2, "0"),
      day = spending(
        current.filter((t) => t.date === date),
        true,
        includePending,
      );
    return {
      day: i + 1,
      date,
      amountCents: day.spentCents,
      netRefundCents: day.netRefundCents,
      previousCents:
        i + 1 <= monthDays(prev)
          ? spent(previous.filter((t) => t.date === pd))
          : 0,
      elapsed: i < elapsed,
    };
  });
  // Month-to-date spending at each day, floored per category over the days so far, so the
  // line ends at personalCents. A refund posting can make it dip, never below zero.
  const cumulative = daily.map((d) => {
    const pd = prev + d.date.slice(7);
    return {
      ...d,
      current: d.elapsed
        ? spent(
            current.filter((t) => t.date <= d.date),
            true,
            includePending,
          )
        : null,
      previous: d.elapsed ? spent(previous.filter((t) => t.date <= pd)) : null,
    };
  });
  // Days of the month grouped by the user's week start; each week floors on its own.
  const weekDays = new Map<string, string[]>();
  for (const day of daily) {
    const date = new Date(day.date + "T12:00:00Z");
    date.setUTCDate(
      date.getUTCDate() - ((date.getUTCDay() - weekStart + 7) % 7),
    );
    const key = iso(date);
    weekDays.set(key, [...(weekDays.get(key) ?? []), day.date]);
  }
  const weeks = [...weekDays].map(([week, dates]) => {
    const inWeek = current.filter((t) => dates.includes(t.date)),
      priorDates = dates.map((d) => prev + d.slice(7)),
      totals = spending(inWeek, true, includePending);
    return {
      week,
      amountCents: totals.spentCents,
      grossCents: spent(inWeek, false, includePending),
      previousCents: spent(previous.filter((t) => priorDates.includes(t.date))),
      netRefundCents: totals.netRefundCents,
    };
  });
  // Grouped by Plaid merchant identity when there is one, so name variants are one place.
  const merchants = merchantGroups(transactions),
    byMerchant = new Map<string, Transaction[]>();
  for (const t of current)
    byMerchant.set(merchants.key(t), [
      ...(byMerchant.get(merchants.key(t)) ?? []),
      t,
    ]);
  const merchantData = [...byMerchant]
    .map(([key, all]) => {
      const rows = all.filter((t) => spend(t, true, includePending) > 0),
        amount = total(rows, true, includePending);
      return {
        merchant: merchants.name(key),
        merchantEntityId: merchants.entityOf(all[0]),
        names: merchants.names(key),
        amountCents: amount,
        count: rows.length,
        averageCents: rows.length ? ratio(amount, 1, rows.length) : 0,
        highestCents: Math.max(0, ...rows.map((t) => t.personalCents)),
      };
    })
    .filter((m) => m.count)
    .sort((a, b) => b.amountCents - a.amountCents);
  const recommendations = [
    "Restaurants",
    "Movies",
    "Coffee",
    "Recreation",
    "Shopping",
    "Clothing",
  ].flatMap((category) => {
    const rows = history.filter((t) => t.category === category && spend(t) > 0),
      typical = median(rows.map((t) => t.personalCents));
    if (rows.length < 3 || typical <= 0) return [];
    const categoryBudget = monthlyBudgets.find((b) => b.category === category),
      categoryRemaining = categoryBudget
        ? Math.max(
            0,
            categoryBudget.amountCents -
              spent(current.filter((t) => t.category === category)),
          )
        : discretionary;
    const fits = Math.min(
      3,
      Math.floor(Math.min(categoryRemaining, discretionary) / typical),
    );
    return fits
      ? [
          {
            category,
            typicalCents: typical,
            count: fits,
            categoryRemainingCents: categoryRemaining,
            examples: rows.slice(-3).map((t) => ({
              id: t.id,
              merchant: t.merchant,
              amountCents: t.personalCents,
              date: t.date,
            })),
            confidence: rows.length >= 6 ? "Good history" : "Limited history",
          },
        ]
      : [];
  });
  const anomalies = current
    .filter((t) => spend(t) > 0)
    .flatMap((t) => {
      const peers = history
        .filter((h) => h.category === t.category && spend(h) > 0)
        .map((h) => h.personalCents);
      if (peers.length < 5) return [];
      const typical = median(peers),
        mad = median(peers.map((x) => Math.abs(x - typical)));
      return t.personalCents > typical + Math.max(3 * mad, typical)
        ? [
            {
              id: t.id,
              merchant: t.merchant,
              amountCents: t.personalCents,
              typicalCents: typical,
            },
          ]
        : [];
    });
  const noSpendDays = daily.filter(
    (d) =>
      d.elapsed &&
      !current.some(
        (t) =>
          t.date === d.date &&
          spend(t) > 0 &&
          (!excludeFixedNoSpend || !fixedCategories.has(t.category)),
      ),
  ).length;
  const heatmap = Array.from({ length: 7 }, (_, weekday) => ({
    weekday,
    amountCents: spent(
      current.filter(
        (t) => new Date(t.date + "T12:00:00Z").getUTCDay() === weekday,
      ),
    ),
  }));
  const monthlyTrend = Array.from({ length: 12 }, (_, i) => {
    const m = shiftMonth(month, i - 11),
      rows = transactions.filter((t) => t.date.startsWith(m)),
      totals = spending(rows);
    return {
      month: m,
      amountCents: totals.spentCents,
      grossCents: spent(rows, false),
      netRefundCents: totals.netRefundCents,
    };
  });
  return {
    month,
    through: end,
    days,
    elapsed,
    daysRemaining: days - elapsed,
    personalCents: personal,
    grossCents: gross,
    netRefundCents: personalTotals.netRefundCents,
    grossNetRefundCents: grossTotals.netRefundCents,
    // Statement amounts before refunds, and the refunds, so that
    // grossPurchasesCents − grossRefundCents = grossCents − grossNetRefundCents.
    grossPurchasesCents: sum(
      current.map((t) => Math.max(0, spend(t, false, includePending))),
    ),
    grossRefundCents: sum(
      current.map((t) => Math.max(0, -spend(t, false, includePending))),
    ),
    previousCents: previousSpend,
    changeBps: changeBps(personal, previousSpend),
    pendingCents: pending,
    budgetCents: overall,
    remainingCents: budgetRemaining,
    obligationsCents: obligations,
    essentialReserveCents: essentialReserve,
    discretionaryCents: discretionary,
    projectionLowCents: Math.max(personal, projection - margin),
    projectionHighCents: projection + margin,
    forecastConfidence: historyDays >= 60 ? "Moderate" : "Low",
    historyDays,
    budgetState: !overall
      ? "No budget"
      : personal > overall
        ? "Over budget"
        : projection > overall
          ? "Watch"
          : "On track",
    categories: categoryData,
    daily,
    cumulative,
    weeks,
    merchants: merchantData,
    recurring,
    upcoming,
    recommendations,
    anomalies,
    noSpendDays,
    heatmap,
    monthlyTrend,
    feesCents: total(
      current.filter((t) => t.type === "fee" || t.type === "interest"),
    ),
    refundCents: sum(
      current
        .filter(
          (t) =>
            !t.removed &&
            !t.excluded &&
            !t.duplicateOf &&
            !t.pending &&
            t.type === "refund",
        )
        .map((t) => t.personalCents),
    ),
    sharedCents: sum(
      current
        .filter((t) => spend(t) > 0)
        .map((t) => t.amountCents - t.personalCents),
    ),
    reviewCount: current.filter((t) => t.review && !t.removed && !t.duplicateOf)
      .length,
    transactionCount: current.filter((t) => !t.removed && !t.duplicateOf)
      .length,
  };
}
export type Analytics = ReturnType<typeof analyze>;
