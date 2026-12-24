import { useApp, CategoryIcon, Badge } from "./components";
import type { Transaction } from "../shared/types";
import { money } from "../shared/money";

/** Money coming in, money moving between your own accounts, or money going out. */
export type Flow = "in" | "transfer" | "out";
export function flow(type: string, direction?: "debit" | "credit"): Flow {
  // Income or a reward going out is an income reversal (a clawback): money out, not in.
  if ((type === "income" || type === "reward") && direction === "debit")
    return "out";
  if (["income", "refund", "reward", "reimbursement"].includes(type))
    return "in";
  if (type === "internal_transfer" || type === "credit_card_payment")
    return "transfer";
  return "out";
}
/** Income or a reward on money going out: it reduces income rather than adding to it. */
export const isIncomeReversal = (t: {
  type: string;
  direction: "debit" | "credit";
}) => (t.type === "income" || t.type === "reward") && t.direction === "debit";
const sourceNames: Record<string, string> = {
  csv: "CSV",
  pdf: "PDF",
  plaid: "Plaid",
  manual: "Manual",
  screenshot: "Screenshot",
  receipt: "Receipt",
};
/** The amount cell: + and green for money in, neutral for transfers, plain for spending. */
export function AmountCell({ t }: { t: Transaction }) {
  const kind = flow(t.type, t.direction),
    reversal = isIncomeReversal(t),
    total = money(t.amountCents),
    shared = t.personalCents !== t.amountCents;
  // Said before the amount, so "+" and colour are not the only cue.
  const label =
    kind === "in" ? "Money in: " : kind === "transfer" ? "Transfer: " : ""; // A reversal is named by the line under the amount.
  return (
    <>
      <strong className={"amount-" + kind}>
        {label && <span className="sr-only">{label}</span>}
        {kind === "in" && <span aria-hidden="true">+</span>}
        {reversal && <span aria-hidden="true">−</span>}
        {total}
      </strong>
      {shared ? (
        <small>Your share {money(t.personalCents)}</small>
      ) : reversal ? (
        <small>Income reversal</small>
      ) : (
        <small>
          {["expense", "fee", "interest"].includes(t.type)
            ? ""
            : t.type.replaceAll("_", " ")}
        </small>
      )}
    </>
  );
}

type RowStatus = { label: string; tone: "amber" | "neutral" };
/** The one status a row shows, most urgent first. */
function rowStatus(t: Transaction): RowStatus | null {
  if (t.pending) return { label: "Pending", tone: "amber" };
  if (t.review) return { label: "Needs review", tone: "amber" };
  if (t.duplicateOf) return { label: "Merged duplicate", tone: "neutral" };
  if (t.excluded) return { label: "Excluded", tone: "neutral" };
  return null;
}

export function TransactionList({
  rows,
  compact = false,
  selected,
  onSelect,
}: {
  rows: Transaction[];
  compact?: boolean;
  selected?: Set<string>;
  onSelect?: (id: string) => void;
}) {
  const { openTransaction } = useApp();
  return (
    <div className={"transaction-list " + (compact ? "compact" : "")}>
      {!compact && (
        <div className="transaction-table-head">
          <span>Transaction</span>
          <span>Category</span>
          <span>Source / status</span>
          <span>Amount</span>
        </div>
      )}
      {rows.map((t) => {
        const status = rowStatus(t);
        return (
          <div
            className={"transaction-row " + (t.excluded ? "excluded-row" : "")}
            key={t.id}
          >
            {onSelect && (
              <input
                className="row-checkbox"
                aria-label={`Select ${t.merchant}`}
                type="checkbox"
                checked={selected?.has(t.id)}
                onChange={() => onSelect(t.id)}
              />
            )}
            <button
              className="transaction-main"
              onClick={() => openTransaction(t.id)}
            >
              <CategoryIcon category={t.category} />
              <span>
                <strong>{t.merchant}</strong>
                <small>
                  {new Date(t.date + "T12:00:00Z").toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                  })}
                  {t.accountName ? " · " + t.accountName : ""}
                </small>
                {/* Shown only where the status column is hidden (narrow screens, compact lists). */}
                {status && (
                  <span className="inline-status">
                    <Badge tone={status.tone}>{status.label}</Badge>
                  </span>
                )}
              </span>
            </button>
            <div className="transaction-category">
              <Badge>{t.category}</Badge>
            </div>
            <div className="transaction-status">
              {status ? (
                <Badge tone={status.tone}>{status.label}</Badge>
              ) : (
                <span className="source-label">
                  {[
                    ...new Set(
                      t.sources?.map((s) => s.sourceType) ?? [t.sourceType],
                    ),
                  ]
                    .map((s) => sourceNames[s] ?? s)
                    .join(" + ")}
                </span>
              )}
            </div>
            <button
              className="transaction-amount"
              onClick={() => openTransaction(t.id)}
            >
              <AmountCell t={t} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
