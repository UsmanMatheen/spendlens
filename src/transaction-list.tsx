import { useApp, CategoryIcon, Badge } from "./components";
import type { Transaction } from "../shared/types";
import { money } from "../shared/money";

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
      {rows.map((t) => (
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
            </span>
          </button>
          <div className="transaction-category">
            <Badge>{t.category}</Badge>
          </div>
          <div className="transaction-status">
            {t.pending ? (
              <Badge tone="amber">Pending</Badge>
            ) : t.review ? (
              <Badge tone="amber">Needs review</Badge>
            ) : t.duplicateOf ? (
              <Badge>Merged duplicate</Badge>
            ) : t.excluded ? (
              <Badge>Excluded</Badge>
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
      ))}
    </div>
  );
}
