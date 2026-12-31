import { TransactionList, flow, isIncomeReversal } from "./transaction-list";
import { Fragment, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useForm } from "react-hook-form";
import { useQuery } from "@tanstack/react-query";
import { toast } from "./toast";
import {
  Search,
  Plus,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  SlidersHorizontal,
  Check,
  Link2,
  Landmark,
  PencilLine,
  FileText,
  Image as ImageIcon,
  Download,
} from "lucide-react";
import { api, useData, useAction, send, type TransactionPage } from "./api";
import {
  sourceLabels,
  CategoryOptions,
  useApp,
  Modal,
  Card,
  PageTitle,
  EmptyState,
  LoadingState,
  ErrorState,
} from "./components";
import {
  type Transaction,
  type Split,
  type Source,
  typeSchema,
} from "../shared/types";
import { cents, money, personalShare } from "../shared/money";
import { localToday, monthDays } from "../shared/analytics";
import {
  reconcileCreate,
  reconcileEdit,
  ruleFits,
  typeCategory,
} from "../shared/ledger";
// Plaid personal finance category primaries, longest first so the prefix match is unambiguous.
const plaidPrimaries = [
  "GOVERNMENT_AND_NON_PROFIT",
  "GENERAL_MERCHANDISE",
  "RENT_AND_UTILITIES",
  "LOAN_DISBURSEMENTS",
  "HOME_IMPROVEMENT",
  "GENERAL_SERVICES",
  "TRANSPORTATION",
  "FOOD_AND_DRINK",
  "ENTERTAINMENT",
  "PERSONAL_CARE",
  "LOAN_PAYMENTS",
  "TRANSFER_OUT",
  "TRANSFER_IN",
  "BANK_FEES",
  "MEDICAL",
  "INCOME",
  "TRAVEL",
  "OTHER",
];
const sentence = (code: string) => {
  const words = code.toLowerCase().replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
/** Plaid codes like FOOD_AND_DRINK_FAST_FOOD become "Food and drink · Fast food"; CSV labels stay as-is. */
function readableBankCategory(label: string): string {
  if (!/^[A-Z0-9]+(_[A-Z0-9]+)*$/.test(label)) return label;
  const primary = plaidPrimaries.find(
    (p) => label === p || label.startsWith(p + "_"),
  );
  if (!primary) return sentence(label);
  const detail = label.slice(primary.length + 1);
  return detail && detail !== primary
    ? sentence(primary) + " · " + sentence(detail)
    : sentence(primary);
}
const documentSources = new Set(["csv", "pdf", "screenshot", "receipt"]);
/** Plain-language description of where a ledger row came from. */
function describeSource(s: Source): {
  icon: typeof Link2;
  title: string;
  detail: string;
} {
  const page = s.page ? " · page " + s.page : "";
  switch (s.sourceType) {
    case "manual":
      return {
        icon: PencilLine,
        title: "Added manually",
        detail: "Entered in SpendLens",
      };
    case "plaid":
      return {
        icon: Landmark,
        title: "Synced from your bank",
        detail: "Through your Plaid connection",
      };
    case "csv":
      return {
        icon: FileText,
        title: s.filename ?? "CSV statement",
        detail: "Imported from a CSV statement",
      };
    case "pdf":
      return {
        icon: FileText,
        title: s.filename ?? "PDF statement",
        detail: "Imported from a PDF statement" + page,
      };
    case "screenshot":
      return {
        icon: ImageIcon,
        title: s.filename ?? "Screenshot",
        detail: "Read from a statement screenshot" + page,
      };
    case "receipt":
      return {
        icon: ImageIcon,
        title: s.filename ?? "Receipt",
        detail: "Read from a receipt photo",
      };
    default:
      return {
        icon: Link2,
        title: s.filename ?? s.sourceType,
        detail: s.sourceType + page,
      };
  }
}
const tabOrder = ["details", "source"] as const;
export function Transactions({ review = false }: { review?: boolean }) {
  const { month, account, openAdd } = useApp(),
    [params, setParams] = useSearchParams(),
    [page, setPage] = useState(1),
    [selected, setSelected] = useState(new Set<string>()),
    [bulkCategory, setBulkCategory] = useState("Groceries");
  const search = params.get("search") ?? "",
    category = params.get("category") ?? "",
    // One merchant across every name the bank uses for it (from "The places in your everyday").
    merchantEntityId = params.get("merchantEntityId") ?? "",
    merchantName = params.get("merchant") || "this merchant",
    // A search looks through every date unless the person set a date range themselves.
    allDates = !!search && !params.has("from") && !params.has("to"),
    from = params.get("from") ?? (allDates ? "" : month + "-01"),
    to = params.get("to") ?? (allDates ? "" : month + "-" + monthDays(month));
  const query = useData<TransactionPage>(
    `/transactions?${new URLSearchParams({ page: String(page), search, category, ...(merchantEntityId ? { merchantEntityId } : {}), ...(review ? { review: "true" } : allDates ? {} : { from, to }), ...(params.get("account") || (!review && account) ? { account: params.get("account") || account } : {}) })}`,
  );
  // What applying the bulk category would do to each selected row on this page (same rule as the
  // server), so type changes are announced and an impossible change is stopped before saving.
  const bulkPlan = (() => {
    const changes: { merchant: string; from: string; to: string }[] = [];
    for (const row of query.data?.rows ?? []) {
      if (!selected.has(row.id)) continue;
      const result = reconcileEdit(row, { category: bulkCategory });
      if ("error" in result)
        return { error: `${row.merchant}: ${result.error}`, changes };
      if (result.type !== row.type)
        changes.push({
          merchant: row.merchant,
          from: row.type,
          to: result.type,
        });
    }
    return { error: "", changes };
  })();
  const bulk = useAction(
    (changes: unknown) =>
      send("/transactions/bulk", { ids: [...selected], changes }),
    "Transactions updated",
  );
  const setFilter = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next);
    setPage(1);
    setSelected(new Set());
  };
  return (
    <>
      <PageTitle
        eyebrow={
          review ? "A LITTLE HUMAN PERSPECTIVE" : "EVERY DOLLAR HAS A STORY"
        }
        title={review ? "Needs your attention." : "Your everyday, in detail."}
        description={
          review
            ? "Help your ledger learn. Confirm uncertain merchants, categories, and possible duplicates."
            : "Your full ledger, with a clear distinction between the statement amount and your share."
        }
        action={
          <button className="button" onClick={openAdd}>
            <Plus size={17} />
            Add expense
          </button>
        }
      />
      <Card>
        <div className="transaction-toolbar">
          <div className="search-field">
            <Search size={18} />
            <input
              aria-label="Search transactions"
              placeholder="Search merchants, notes, tags…"
              value={search}
              onChange={(e) => setFilter("search", e.target.value)}
            />
          </div>
          <select
            aria-label="Filter by category"
            value={category}
            onChange={(e) => setFilter("category", e.target.value)}
          >
            <option value="">All categories</option>
            <CategoryOptions />
          </select>
          <a href="/api/export?format=csv" className="button secondary small">
            <Download size={15} />
            Export
          </a>
        </div>
        {!review && (
          <div className="date-filters">
            <SlidersHorizontal size={15} />
            <label>
              From{" "}
              <input
                aria-label="From date"
                type="date"
                value={from}
                onChange={(e) => setFilter("from", e.target.value)}
              />
            </label>
            <label>
              To{" "}
              <input
                aria-label="To date"
                type="date"
                value={to}
                onChange={(e) => setFilter("to", e.target.value)}
              />
            </label>
            {allDates && (
              <span className="search-scope" role="status">
                Searching all dates
              </span>
            )}
          </div>
        )}
        {merchantEntityId && (
          <p className="filter-chip" role="status">
            Showing all names for {merchantName}
            <button
              type="button"
              className="text-button"
              aria-label={`Clear the ${merchantName} filter`}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.delete("merchantEntityId");
                next.delete("merchant");
                setParams(next);
                setPage(1);
                setSelected(new Set());
              }}
            >
              Clear
            </button>
          </p>
        )}
        {selected.size > 0 && (
          <>
            <div className="bulk-bar">
              <strong>{selected.size} selected</strong>
              <select
                aria-label="Bulk category"
                value={bulkCategory}
                onChange={(e) => setBulkCategory(e.target.value)}
              >
                <CategoryOptions />
              </select>
              <button
                className="button small"
                disabled={bulk.isPending || !!bulkPlan.error}
                onClick={() =>
                  bulk.mutate(
                    { category: bulkCategory, learn: true, review: false },
                    { onSuccess: () => setSelected(new Set()) },
                  )
                }
              >
                <Check size={14} />
                Apply
              </button>
              <button
                className="text-button"
                onClick={() =>
                  bulk.mutate(
                    { type: "internal_transfer" },
                    { onSuccess: () => setSelected(new Set()) },
                  )
                }
              >
                Mark transfer
              </button>
              <button
                className="text-button"
                onClick={() =>
                  bulk.mutate(
                    { excluded: true },
                    { onSuccess: () => setSelected(new Set()) },
                  )
                }
              >
                Exclude
              </button>
            </div>
            {bulkPlan.error ? (
              <p role="alert" className="inline-error bulk-note">
                {bulkPlan.error}
              </p>
            ) : (
              bulkPlan.changes.length > 0 && (
                <p className="notice amber bulk-note" role="status">
                  {bulkPlan.changes.length === 1
                    ? "This will change 1 transaction's type: "
                    : `This will change ${bulkPlan.changes.length} transactions' types: `}
                  {bulkPlan.changes
                    .slice(0, 3)
                    .map(
                      (c) =>
                        `${c.merchant} from ${typeName(c.from)} to ${typeName(c.to)}`,
                    )
                    .join("; ")}
                  {bulkPlan.changes.length > 3 ? "; …" : ""}.
                </p>
              )
            )}
          </>
        )}
        {query.error ? (
          <ErrorState
            error={query.error}
            title="We couldn’t load your transactions"
            retry={() => void query.refetch()}
          />
        ) : query.isLoading ? (
          <LoadingState label="Loading transactions…" rows={6} />
        ) : query.data?.rows.length ? (
          <>
            <TransactionList
              rows={query.data.rows}
              selected={selected}
              onSelect={(id) =>
                setSelected((prev) => {
                  const next = new Set(prev);
                  if (next.has(id)) next.delete(id);
                  else next.add(id);
                  return next;
                })
              }
            />
            <div className="pagination">
              <span>
                {query.data.count} transaction
                {query.data.count === 1 ? "" : "s"} · Page {page}
              </span>
              <div>
                <button
                  className="icon-button"
                  aria-label="Previous page"
                  disabled={page === 1}
                  onClick={() => setPage((p) => p - 1)}
                >
                  <ChevronLeft size={18} />
                </button>
                <button
                  className="icon-button"
                  aria-label="Next page"
                  disabled={page * 30 >= query.data.count}
                  onClick={() => setPage((p) => p + 1)}
                >
                  <ChevronRight size={18} />
                </button>
              </div>
            </div>
          </>
        ) : (
          <EmptyState
            title={
              review
                ? "All caught up. A clearer picture."
                : "Nothing here just yet."
            }
          >
            {review
              ? "New uncertain transactions will appear here."
              : allDates
                ? `No transactions match “${search}” on any date.`
                : "Try another filter or add your first expense."}
          </EmptyState>
        )}
      </Card>
    </>
  );
}
interface FormValues {
  merchant: string;
  description: string;
  amount: string;
  date: string;
  accountId: string;
  category: string;
  type: string;
  notes: string;
  tags: string;
  splitMode: string;
  splitValue: string;
  learn: boolean;
  applyToPast: boolean;
  excluded: boolean;
  recurring: boolean;
  refundPurchaseId: string;
}
export function TransactionEditor({
  id,
  onClose,
}: {
  id: string | null;
  onClose: () => void;
}) {
  const query = useData<Transaction>(
    id ? "/transactions/" + id : "/transactions?size=1",
  );
  // The add form reports its type, so the title says what is being added.
  const [newType, setNewType] = useState<Transaction["type"]>("expense");
  return (
    <Modal
      open
      onClose={onClose}
      title={id ? "A closer look" : addWording(newType).title}
      description={
        id
          ? "Every detail, down to your share."
          : addDescriptions[flow(newType)]
      }
      wide
    >
      {id && query.error ? (
        <ErrorState
          error={query.error}
          title="We couldn’t load this transaction"
          retry={() => void query.refetch()}
        />
      ) : id && query.isLoading ? (
        <LoadingState label="Loading transaction…" rows={4} />
      ) : (
        <TransactionForm
          key={id ?? "new"}
          transaction={id ? query.data : undefined}
          onClose={onClose}
          onTypeChange={setNewType}
        />
      )}
    </Modal>
  );
}
/** Refunds and reimbursements belong to the purchase category they pay back. */
const moneyBack = (type: string) =>
  type === "refund" || type === "reimbursement";
const typeName = (type: string) => {
  const words = type.replaceAll("_", " ");
  return words[0].toUpperCase() + words.slice(1);
};
/**
 * The shared rules explain every pairing of category and type at once. When the refusal is a
 * category that doesn't go with the type, the dialog names only that pair and how to fix it.
 */
function conflictReason(error: string, category: string, type: string) {
  const conflict = `${category} doesn't go with the type ${type.replaceAll("_", " ")}.`;
  if (!error.startsWith(conflict)) return error;
  const own = typeCategory(type as Transaction["type"]);
  if (own === "Income")
    return `${conflict} Choose Income or Other, or change the type to Refund.`;
  if (own === "Transfers")
    return `${conflict} Choose Transfers or Other, or change the type to Expense.`;
  return `${conflict} Choose a spending category, or change the type to ${
    category === "Income" ? "Income" : "Internal transfer"
  }.`;
}
/** How a row of this type will count, in words, for the note shown when an edit changes type. */
function typeEffect(
  type: string,
  category: string,
  cents: number,
  direction: "debit" | "credit",
) {
  const amount = money(cents);
  if (isIncomeReversal({ type, direction }))
    return `${amount} will reduce your income`;
  if (type === "refund" || type === "reimbursement")
    return `it will lower ${category} spending by ${amount}`;
  if (type === "income" || type === "reward")
    return `${amount} will count as money received, not spending`;
  if (flow(type) === "transfer")
    return "it will count as neither spending nor income";
  return `it will count as ${amount} of ${category} spending`;
}
/** What to call a row being added, by its type: the dialog title, button and toast follow it. */
function addWording(type: string) {
  switch (flow(type)) {
    case "in":
      return type === "refund"
        ? {
            title: "Add a refund",
            button: "Add refund",
            done: "Refund added",
          }
        : type === "reimbursement"
          ? {
              title: "Add a reimbursement",
              button: "Add reimbursement",
              done: "Reimbursement added",
            }
          : {
              title: "Add income",
              button: "Add income",
              done: "Income added",
            };
    case "transfer":
      return {
        title: "Add a transfer",
        button: "Add transfer",
        done: "Transfer added",
      };
    default:
      return {
        title: "Add an expense",
        button: "Add expense",
        done: "Expense added",
      };
  }
}
const addDescriptions = {
  in: "Money you received that isn’t in a statement yet.",
  transfer:
    "Money moving between your own accounts. It never counts as spending.",
  out: "Cash, a missing charge, or a little something along the way.",
};
function TransactionForm({
  transaction: t,
  onClose,
  onTypeChange,
}: {
  transaction?: Transaction;
  onClose: () => void;
  onTypeChange?: (type: Transaction["type"]) => void;
}) {
  const { bootstrap } = useApp(),
    [tab, setTab] = useState("details"),
    [mergeId, setMergeId] = useState(""),
    [error, setError] = useState("");
  const {
    register,
    handleSubmit,
    watch,
    setValue,
    getValues,
    formState: { dirtyFields },
  } = useForm<FormValues>({
    defaultValues: {
      merchant: t?.merchant ?? "",
      description: t?.description ?? "",
      amount: t ? (t.amountCents / 100).toFixed(2) : "",
      date: t?.date ?? localToday(),
      accountId: t?.accountId ?? bootstrap.accounts[0]?.id ?? "",
      category: t?.category ?? "Other",
      type: t?.type ?? "expense",
      notes: t?.notes ?? "",
      tags: t?.tags.join(", ") ?? "",
      splitMode: t?.split.mode ?? "mine",
      splitValue:
        t?.split.mode === "equal"
          ? String(t.split.count)
          : t?.split.mode === "percent"
            ? String(t.split.basisPoints / 100)
            : t?.split.mode === "amount"
              ? String(t.split.amountCents / 100)
              : "2",
      // A rule is a deliberate choice, so it always starts off.
      learn: false,
      applyToPast: false,
      excluded: t?.excluded ?? false,
      recurring: t?.recurring ?? false,
      refundPurchaseId: "",
    },
  });
  const previousType = useRef<Transaction["type"]>(t?.type ?? "expense");
  // Which of type and category the person chose themselves; the other one may follow it.
  const userSet = useRef({ type: false, category: false });
  const action = useAction(
    async (data: FormValues) => {
      const amount = cents(data.amount);
      if (amount < 0)
        throw new Error(
          "Enter a positive amount and choose the transaction type.",
        );
      const split = makeSplit(data.splitMode, data.splitValue);
      personalShare(amount, split);
      const common = {
        merchant: data.merchant,
        amountCents: amount,
        date: data.date,
        accountId: data.accountId,
        // On an edit, a category the user left alone is not sent, so the row keeps where it came
        // from (a rule, the bank, the transaction type) instead of becoming the user's choice.
        ...(!t || dirtyFields.category ? { category: data.category } : {}),
        type: data.type,
        notes: data.notes,
        tags: data.tags
          .split(",")
          .map((x) => x.trim())
          .filter(Boolean),
        split,
        learn: data.learn,
        // Only with a rule, and only when there are past rows to refile (the API rejects it alone).
        ...(data.learn && data.applyToPast && pastCount > 0
          ? { applyToPast: true }
          : {}),
        excluded: data.excluded,
        recurring: data.recurring,
        // "Save & confirm" on a row in review is the confirmation, even when nothing else changed.
        ...(t?.review ? { review: false } : {}),
        ...(data.refundPurchaseId
          ? { refundPurchaseId: data.refundPurchaseId }
          : {}),
      };
      if (t)
        return send<{ appliedToPast?: number }>(
          "/transactions/" + t.id,
          common,
          "PATCH",
        );
      const result = await send<{ id: string }>("/transactions", {
        ...common,
        description: data.description || data.merchant,
        direction: ["income", "refund", "reward", "reimbursement"].includes(
          data.type,
        )
          ? "credit"
          : "debit",
      });
      return send(
        "/transactions/" + result.id,
        { split, excluded: data.excluded, recurring: data.recurring },
        "PATCH",
      );
      // The dialog shows a refusal inline, next to the fields it is about; no toast as well.
    },
    "",
    { inlineError: true },
  );
  const merge = useAction(
    () => send("/transactions/" + t?.id + "/merge", { targetId: mergeId }),
    "Duplicate merged",
  );
  const suggest = useAction(
    () =>
      send<{ category: string; confidence: number }>(
        "/transactions/" + t?.id + "/suggest",
      ),
    "Category suggestion ready for your review",
  );
  const learn = watch("learn"),
    ruleMerchant = watch("merchant").trim(),
    ruleCategory = watch("category");
  // How many past transactions a new rule would refile; asked again when merchant or category change.
  const rulePreview = useQuery({
    queryKey: ["rule-preview", ruleMerchant, ruleCategory, t?.id],
    queryFn: () =>
      api<{ pattern: string; merchantEntityId: string | null; count: number }>(
        // excludeId leaves out the row being edited: saving makes it your own choice, so it is
        // not one of the past rows the rule would refile.
        `/rules/preview?${new URLSearchParams({ merchant: ruleMerchant, category: ruleCategory, ...(t ? { excludeId: t.id } : {}) })}`,
      ),
    enabled: !!t && learn && !!ruleMerchant,
  });
  const pastCount = learn ? (rulePreview.data?.count ?? 0) : 0;
  // Transfers are your own money moving, so there is no share to split.
  const type = watch("type"),
    kind = flow(type),
    category = watch("category");
  // What saving would do to this row's type and category, or why it can't be saved.
  // A new row is judged as the server will judge it (reconcileCreate), with the direction its
  // type gives it; a money-back row with no category yet is left to the required field.
  const coherent = t
    ? reconcileEdit(t, { type: type as Transaction["type"], category })
    : category
      ? reconcileCreate(flow(type) === "in" ? "credit" : "debit", {
          type: type as Transaction["type"],
          category,
        })
      : null;
  const coherenceError =
    coherent && "error" in coherent
      ? conflictReason(coherent.error, category, type)
      : "";
  const splitMode = watch("splitMode"),
    amount = watch("amount"),
    splitValue = watch("splitValue");
  let preview = 0;
  try {
    preview = personalShare(
      cents(amount || "0"),
      makeSplit(splitMode, splitValue),
    );
  } catch {
    /* Show field errors on submission; incomplete typing is allowed. */
  }
  return (
    <>
      <div
        className="tabs"
        role="tablist"
        aria-label="Transaction sections"
        onKeyDown={(e) => {
          // Arrow keys, Home and End move between tabs, as in the WAI-ARIA tabs pattern.
          const keys: readonly string[] = t ? tabOrder : ["details"];
          const i = keys.indexOf(tab);
          const next =
            e.key === "ArrowRight"
              ? keys[(i + 1) % keys.length]
              : e.key === "ArrowLeft"
                ? keys[(i - 1 + keys.length) % keys.length]
                : e.key === "Home"
                  ? keys[0]
                  : e.key === "End"
                    ? keys[keys.length - 1]
                    : null;
          if (!next) return;
          e.preventDefault();
          setTab(next);
          document.getElementById("tx-tab-" + next)?.focus();
        }}
      >
        <button
          type="button"
          role="tab"
          id="tx-tab-details"
          aria-selected={tab === "details"}
          aria-controls="tx-panel-details"
          tabIndex={tab === "details" ? 0 : -1}
          className={tab === "details" ? "active" : ""}
          onClick={() => setTab("details")}
        >
          Details & share
        </button>
        {t && (
          <button
            type="button"
            role="tab"
            id="tx-tab-source"
            aria-selected={tab === "source"}
            aria-controls="tx-panel-source"
            tabIndex={tab === "source" ? 0 : -1}
            className={tab === "source" ? "active" : ""}
            onClick={() => setTab("source")}
          >
            Source & evidence
          </button>
        )}
      </div>
      {/* Both panels stay mounted and share one grid cell, so the dialog keeps its height
          when switching tabs and unsaved edits survive a look at the source. */}
      <div className="tab-panels">
        {t && (
          <div
            className={"modal-body" + (tab === "source" ? "" : " inactive")}
            role="tabpanel"
            id="tx-panel-source"
            aria-labelledby="tx-tab-source"
            inert={tab !== "source"}
          >
            <dl className="detail-list">
              <dt>Original description</dt>
              <dd>{t.description}</dd>
              <dt>Classification</dt>
              <dd>
                {sourceLabels[t.classificationSource] ?? t.classificationSource}{" "}
                · {Math.round(t.confidence * 100)}% confidence
              </dd>
              {t.bankCategory && (
                <>
                  <dt>Bank said</dt>
                  <dd title={t.bankCategory}>
                    {readableBankCategory(t.bankCategory)}
                  </dd>
                </>
              )}
            </dl>
            {t.sources?.map((s) => {
              const d = describeSource(s);
              return (
                <div className="source-card" key={s.id}>
                  <d.icon size={18} />
                  <div>
                    <strong>{d.title}</strong>
                    <small>{d.detail}</small>
                  </div>
                </div>
              );
            })}
            {t.sources?.some((s) => documentSources.has(s.sourceType)) && (
              <p className="help-text">
                Original documents are discarded after extraction. Where each
                row came from stays attached to it.
              </p>
            )}
            <details className="advanced">
              <summary>Advanced</summary>
              <dl className="detail-list">
                <dt>Ledger ID</dt>
                <dd className="mono">{t.id}</dd>
                {t.sources
                  ?.filter((s) => s.sourceType !== "manual")
                  .map((s) => (
                    <Fragment key={s.id}>
                      <dt>Extraction</dt>
                      <dd>
                        {s.sourceType} · {Math.round(s.confidence * 100)}%
                        confidence
                      </dd>
                    </Fragment>
                  ))}
              </dl>
              <label>
                Merge into another transaction
                <input
                  placeholder="Ledger ID of the transaction to keep"
                  value={mergeId}
                  onChange={(e) => setMergeId(e.target.value)}
                />
              </label>
              <button
                type="button"
                className="button secondary"
                disabled={!mergeId || merge.isPending}
                onClick={() => merge.mutate(undefined, { onSuccess: onClose })}
              >
                Merge duplicate
              </button>
            </details>
          </div>
        )}
        <form
          className={"modal-body" + (tab === "details" ? "" : " inactive")}
          role="tabpanel"
          id="tx-panel-details"
          aria-labelledby="tx-tab-details"
          inert={tab !== "details"}
          onSubmit={handleSubmit((data) => {
            setError("");
            try {
              makeSplit(data.splitMode, data.splitValue);
              action.mutate(data, {
                onSuccess: (result) => {
                  const past =
                    (result as { appliedToPast?: number } | undefined)
                      ?.appliedToPast ?? 0;
                  toast.success(
                    !t
                      ? addWording(data.type).done
                      : past
                        ? `Transaction updated. Updated ${past} past transaction${past === 1 ? "" : "s"}`
                        : "Transaction updated",
                  );
                  onClose();
                },
              });
            } catch (e) {
              setError((e as Error).message);
            }
          })}
        >
          {t?.reviewReason && (
            <div className="notice amber">{t.reviewReason}</div>
          )}
          {t && bootstrap.aiEnabled && (
            <button
              type="button"
              className="button secondary"
              disabled={suggest.isPending}
              onClick={() =>
                suggest.mutate(undefined, {
                  onSuccess: (r) =>
                    // Dirty, so accepting a suggestion sends the category on save.
                    setValue("category", r.category, { shouldDirty: true }),
                })
              }
            >
              {suggest.isPending
                ? "Considering your merchant history…"
                : "Suggest a category with AI"}
            </button>
          )}
          <div className="form-grid">
            <label>
              Merchant
              <input required maxLength={200} {...register("merchant")} />
            </label>
            <label>
              Statement amount ($)
              <input required inputMode="decimal" {...register("amount")} />
            </label>
            <label>
              Transaction date
              <input required type="date" {...register("date")} />
            </label>
            <label>
              Account
              <select required {...register("accountId")}>
                <option value="" disabled>
                  Choose an account
                </option>
                {bootstrap.accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Category
              <select
                aria-label="Category"
                {...register("category", {
                  // Choosing Income or Transfers (or a spending category on such a row) moves the
                  // type with it, the same way the server will on save.
                  onChange: (e) => {
                    if (!t) return;
                    userSet.current.category = true;
                    const result = reconcileEdit(t, {
                      category: e.target.value,
                      type: userSet.current.type
                        ? (getValues("type") as Transaction["type"])
                        : undefined,
                    });
                    if (!("error" in result)) setValue("type", result.type);
                  },
                })}
                required={!t && moneyBack(type)}
                aria-describedby={
                  !t && moneyBack(type) ? "money-back-hint" : undefined
                }
              >
                {/* Always there on a new row, so an empty value always has text to show. */}
                {!t && (
                  <option value="" disabled hidden={!moneyBack(type)}>
                    Choose a category
                  </option>
                )}
                <CategoryOptions />
              </select>
              {!t && moneyBack(type) && (
                <small id="money-back-hint" className="field-hint">
                  Which purchase category is this money back from?
                </small>
              )}
            </label>
            <label>
              Transaction type
              <select
                {...register("type", {
                  // The category follows the type (Income, Transfers, Fees & Interest) when the
                  // row has none of its own (Other, or the old type's category) or its category
                  // no longer fits the type. The server applies the same rule on save, so the
                  // dialog shows the result right away.
                  onChange: (e) => {
                    const next = e.target.value as Transaction["type"],
                      current = getValues("category");
                    if (t) {
                      // An edit follows the server's own rule (reconcileEdit) as you choose.
                      userSet.current.type = true;
                      const result = reconcileEdit(t, {
                        type: next,
                        category: userSet.current.category
                          ? current
                          : undefined,
                      });
                      if (!("error" in result))
                        setValue("category", result.category);
                      return;
                    }
                    if (
                      current === "" ||
                      current === "Other" ||
                      current === typeCategory(previousType.current) ||
                      !ruleFits(current, next)
                    )
                      // Money back sits with the purchase it came from, so the person picks it.
                      setValue(
                        "category",
                        moneyBack(next) ? "" : (typeCategory(next) ?? "Other"),
                      );
                    previousType.current = next;
                    onTypeChange?.(next);
                  },
                })}
              >
                {typeSchema.options.map((type) => (
                  <option key={type} value={type}>
                    {type.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {coherenceError ? (
            <p id="tx-coherence" role="alert" className="inline-error">
              {coherenceError}
            </p>
          ) : (
            t &&
            type !== t.type && (
              <p className="notice amber type-change-note" role="status">
                This will change the type from {typeName(t.type)} to{" "}
                {typeName(type)}:{" "}
                {typeEffect(type, category, preview, t.direction)}.
              </p>
            )
          )}
          {kind !== "transfer" && (
            <div className="split-box">
              <div>
                <span className="eyebrow">WHAT’S REALLY YOURS</span>
                <h3>
                  Your share <strong>{money(preview)}</strong>
                </h3>
              </div>
              <div className="form-grid">
                <label>
                  {kind === "in" ? "Split this amount" : "Split this expense"}
                  <select {...register("splitMode")}>
                    <option value="mine">Mine · 100%</option>
                    <option value="equal">Split equally</option>
                    <option value="percent">Custom percentage</option>
                    <option value="amount">My dollar amount</option>
                    <option value="others">Entirely someone else’s</option>
                  </select>
                </label>
                {["equal", "percent", "amount"].includes(splitMode) && (
                  <label>
                    {splitMode === "equal"
                      ? "Number of people"
                      : splitMode === "percent"
                        ? "My percentage"
                        : "My amount ($)"}
                    <input
                      inputMode="decimal"
                      required
                      {...register("splitValue")}
                    />
                  </label>
                )}
              </div>
              <small>
                Original statement amount stays intact. Equal splits assign
                remainder cents starting with you.
              </small>
            </div>
          )}
          <label>
            Notes
            <textarea rows={2} maxLength={2000} {...register("notes")} />
          </label>
          <label>
            Tags <span className="optional">comma separated</span>
            <input
              placeholder="Shared, Work, Chicago trip"
              {...register("tags")}
            />
          </label>
          {watch("type") === "refund" && (
            <label>
              Original purchase ID <span className="optional">optional</span>
              <input {...register("refundPurchaseId")} />
            </label>
          )}
          <div className="checkbox-stack">
            <label>
              <input type="checkbox" {...register("learn")} />
              Always use this category for this merchant
            </label>
            {learn && rulePreview.data && (
              // What the rule will match, as the server will save it (it may be an existing rule).
              <p className="sub-option rule-scope">
                {rulePreview.data.merchantEntityId
                  ? `Applies to every name your bank uses for this merchant, and to imports matching “${rulePreview.data.pattern}”.`
                  : `Applies to transactions matching “${rulePreview.data.pattern}”.`}
              </p>
            )}
            {pastCount > 0 && (
              <label className="sub-option">
                <input type="checkbox" {...register("applyToPast")} />
                Also update {pastCount} past transaction
                {pastCount === 1 ? "" : "s"} from{" "}
                {rulePreview.data?.merchantEntityId
                  ? "this merchant (all its names)"
                  : ruleMerchant}
              </label>
            )}
            <label>
              <input type="checkbox" {...register("recurring")} />
              This is a recurring bill or subscription
            </label>
            <label>
              <input type="checkbox" {...register("excluded")} />
              Exclude this transaction from spending
            </label>
          </div>
          {error && (
            <p role="alert" className="inline-error">
              {error}
            </p>
          )}
          {/* A live refusal above already says why; a stale server one would repeat it. */}
          {action.error && !coherenceError && (
            <p role="alert" className="inline-error">
              {conflictReason(action.error.message, category, type)}
            </p>
          )}
          <div className="form-actions">
            <button
              type="button"
              className="button secondary"
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              className="button"
              disabled={
                action.isPending ||
                !bootstrap.accounts.length ||
                !!coherenceError
              }
              aria-describedby={coherenceError ? "tx-coherence" : undefined}
            >
              {action.isPending
                ? "Saving…"
                : t
                  ? "Save & confirm"
                  : addWording(type).button}
              <ArrowUpRight size={16} />
            </button>
          </div>
          {!bootstrap.accounts.length && (
            <p className="help-text">
              Create an account on the Accounts page first.
            </p>
          )}
        </form>
      </div>
    </>
  );
}
function makeSplit(mode: string, value: string): Split {
  if (mode === "mine" || mode === "others") return { mode };
  if (mode === "equal") {
    const count = Number(value);
    if (!Number.isInteger(count) || count < 2 || count > 100)
      throw new Error("Use between 2 and 100 people");
    return { mode, count };
  }
  if (mode === "percent") {
    const basisPoints = cents(value);
    if (basisPoints < 0 || basisPoints > 10000)
      throw new Error("Percentage must be between 0 and 100");
    return { mode, basisPoints };
  }
  return { mode: "amount", amountCents: cents(value) };
}
