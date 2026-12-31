import type { Split } from "./types";
export function cents(value: string): number {
  const clean = value.trim().replace(/[$,\s]/g, "");
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(clean);
  if (!match)
    throw new Error("Use a monetary amount with at most two decimal places");
  const amount =
    BigInt(match[2]) * 100n + BigInt((match[3] ?? "").padEnd(2, "0"));
  const result = Number(match[1] ? -amount : amount);
  if (!Number.isSafeInteger(result))
    throw new Error("Amount exceeds safe range");
  return result;
}
export function sum(values: readonly number[]): number {
  const n = values.reduce((a, b) => a + BigInt(b), 0n);
  const r = Number(n);
  if (!Number.isSafeInteger(r)) throw new Error("Total exceeds safe range");
  return r;
}
export function ratio(
  amount: number,
  numerator: number,
  denominator: number,
): number {
  if (
    !Number.isSafeInteger(amount) ||
    !Number.isSafeInteger(numerator) ||
    !Number.isSafeInteger(denominator) ||
    denominator <= 0
  )
    throw new Error("Invalid ratio");
  const n = BigInt(amount) * BigInt(numerator),
    d = BigInt(denominator),
    sign = n < 0n ? -1n : 1n;
  return Number(sign * ((sign * n + d / 2n) / d));
}
export function equalSplit(amount: number, count: number): number[] {
  if (
    !Number.isSafeInteger(amount) ||
    amount < 0 ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 100
  )
    throw new Error("Invalid split");
  const base = Math.floor(amount / count),
    rem = amount % count;
  // The owner is first and receives the first remainder cent, then participant order.
  return Array.from({ length: count }, (_, i) => base + (i < rem ? 1 : 0));
}
export function personalShare(amount: number, split: Split): number {
  switch (split.mode) {
    case "mine":
      return amount;
    case "others":
      return 0;
    case "equal":
      return equalSplit(amount, split.count)[0];
    case "percent":
      return ratio(amount, split.basisPoints, 10000);
    case "amount":
      if (split.amountCents > amount)
        throw new Error("Personal share cannot exceed the transaction");
      return split.amountCents;
  }
}
/** Formats cents for display. Negatives use a true minus sign (U+2212): "−$5.50", never "-$5.50". */
export const money = (amount: number, currency = "USD") =>
  (amount < 0 ? "\u2212" : "") +
  new Intl.NumberFormat("en-US", { style: "currency", currency }).format(
    Math.abs(amount) / 100,
  );
export const median = (numbers: number[]): number => {
  const a = [...numbers].sort((x, y) => x - y);
  return a.length
    ? a.length % 2
      ? a[Math.floor(a.length / 2)]
      : ratio(a[a.length / 2 - 1] + a[a.length / 2], 1, 2)
    : 0;
};
