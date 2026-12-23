import { useApp, CategoryIcon, Badge } from "./components";
import type { Transaction } from "../shared/types";
import { money } from "../shared/money";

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
          <span>My spend</span>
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
                  ].join(" + ")}
                </span>
              )}
            </div>
            <button
              className="transaction-amount"
              onClick={() => openTransaction(t.id)}
            >
              <strong>
                {t.direction === "credit" ? "−" : ""}
                {money(t.personalCents)}
              </strong>
              {t.personalCents !== t.amountCents ? (
                <small>of {money(t.amountCents)} gross</small>
              ) : (
                <small>
                  {["expense", "fee", "interest", "refund"].includes(t.type)
                    ? ""
                    : t.type.replaceAll("_", " ")}
                </small>
              )}
            </button>
          </div>
        );
      })}
    </div>
  );
}
