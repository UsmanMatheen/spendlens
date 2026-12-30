import { useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  BarChart,
  Bar,
  CartesianGrid,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import {
  Plus,
  ArrowUpRight,
  Sparkles,
  CalendarDays,
  ArrowRight,
  Printer,
  Download,
  Check,
  Repeat,
  Users,
  Trash2,
  Send,
  AlertCircle,
} from "lucide-react";
import { useData, useAction, send } from "./api";
import {
  useApp,
  PageTitle,
  Card,
  Metric,
  Progress,
  Badge,
  Modal,
  EmptyState,
  Loading,
  LoadingState,
  QueryState,
  ErrorState,
  CategoryIcon,
  Confirm,
  budgetStatus,
  axisMoney,
  compactMoney,
  MoneyBarTooltip,
  NetRefund,
  comparedWithLastMonth,
  countOf,
  chartColors,
  chartTick,
} from "./components";
import { useAnalytics } from "./overview";
import {
  spendingCategories,
  type FinancialQuery,
  type Transaction,
} from "../shared/types";
import { money, cents, sum, ratio } from "../shared/money";
import { localToday } from "../shared/analytics";
import { TransactionList } from "./transaction-list";
export function Budgets() {
  const { month, bootstrap } = useApp(),
    a = useAnalytics(),
    [editing, setEditing] = useState<{
      /** Set when editing a saved budget: the category is then fixed. */
      id?: string;
      category: string;
      amount: string;
      fixed: boolean;
    } | null>(null),
    [deleting, setDeleting] = useState(false),
    [suggestions, setSuggestions] = useState(false);
  const save = useAction(
    (data: { category: string; amount: string; fixed: boolean }) =>
      send("/budgets", {
        month,
        category: data.category,
        amountCents: cents(data.amount),
        fixed: data.fixed,
      }),
    "Budget saved",
  );
  const remove = useAction(
    (id: string) => send("/budgets/" + id, {}, "DELETE"),
    "Budget deleted",
  );
  if (a.error)
    return <ErrorState error={a.error} retry={() => void a.refetch()} />;
  if (a.isLoading) return <Loading />;
  if (!a.data) return null;
  const data = a.data,
    budgets = bootstrap.budgets.filter(
      (b) => b.month === month && b.category !== "Overall",
    );
  return (
    <>
      <PageTitle
        eyebrow="A LITTLE INTENTION GOES A LONG WAY"
        title="Make room for what matters."
        description="A spending plan that respects your real life, your shared expenses, and the month ahead."
        action={
          <button
            className="button"
            onClick={() =>
              setEditing({ category: "Overall", amount: "", fixed: false })
            }
          >
            <Plus size={17} />
            Set a budget
          </button>
        }
      />
      <div className="metrics-grid three">
        <Metric
          featured
          label="Your monthly plan"
          value={money(data.budgetCents)}
          detail="Personal spending · after splits"
        />
        <Metric
          label="Room remaining"
          // Without a plan there is no room to measure: never a negative remaining.
          value={
            data.budgetCents ? money(data.remainingCents) : "Set your budget"
          }
          detail={
            data.budgetCents
              ? `${money(data.obligationsCents)} reserved for expected bills`
              : "A plan makes room for possibilities"
          }
        />
        <Metric
          label="Current outlook"
          value={data.budgetState}
          detail="Based on projected spend and obligations"
        />
      </div>
      <Card
        className="overall-budget"
        title="The whole month"
        action={
          <button
            className="text-link"
            onClick={() =>
              setEditing({
                id: bootstrap.budgets.find(
                  (b) => b.month === month && b.category === "Overall",
                )?.id,
                category: "Overall",
                amount: String(data.budgetCents / 100),
                fixed: false,
              })
            }
          >
            Edit plan <ArrowUpRight size={15} />
          </button>
        }
      >
        <div className="budget-overall-numbers">
          <strong>
            {money(data.personalCents)}
            <small> spent so far</small>
          </strong>
          <span>{money(data.budgetCents)} planned</span>
        </div>
        <Progress value={data.personalCents} max={data.budgetCents} />
        <p className="help-text">
          {data.elapsed} of {data.days} days elapsed. Your forecast includes{" "}
          {money(data.obligationsCents)} in recurring bills and expected
          variable spending.
        </p>
      </Card>
      <div className="section-heading">
        <div>
          <h2>A place for every priority</h2>
          <p>Fixed essentials and flexible everyday spending.</p>
        </div>
        <button
          className="button secondary small"
          onClick={() => setSuggestions(true)}
        >
          <Sparkles size={15} />
          Build from my history
        </button>
      </div>
      <div className="budgets-grid">
        {budgets.map((b) => {
          const spent =
            data.categories.find((c) => c.category === b.category)
              ?.amountCents ?? 0;
          return (
            <Card className="category-budget" key={b.id}>
              <div className="budget-card-title">
                <CategoryIcon category={b.category} />
                <div>
                  <h3>{b.category}</h3>
                  <small>
                    {b.fixed ? "Fixed expense" : "Flexible spending"}
                  </small>
                </div>
                <button
                  className="icon-button"
                  aria-label={"Edit " + b.category + " budget"}
                  onClick={() =>
                    setEditing({
                      id: b.id,
                      category: b.category,
                      amount: String(b.amountCents / 100),
                      fixed: b.fixed,
                    })
                  }
                >
                  <ArrowUpRight size={18} />
                </button>
              </div>
              <div className="budget-amount">
                <strong>{money(spent)}</strong>
                <span>of {money(b.amountCents)}</span>
              </div>
              <Progress
                value={spent}
                max={b.amountCents}
                label={b.category + " budget"}
              />
              <div className="budget-card-bottom">
                <span>
                  {spent > b.amountCents
                    ? money(spent - b.amountCents) + " over"
                    : money(b.amountCents - spent) + " left"}
                </span>
                <Badge tone={budgetStatus(spent, b.amountCents).tone}>
                  {budgetStatus(spent, b.amountCents).label}
                </Badge>
              </div>
            </Card>
          );
        })}
        <button
          className="add-account-card compact-add"
          onClick={() =>
            setEditing({ category: "Groceries", amount: "", fixed: false })
          }
        >
          <Plus size={24} />
          <h3>Add a category budget</h3>
        </button>
      </div>
      <Goals />
      <Modal
        open={!!editing}
        onClose={() => setEditing(null)}
        title={
          editing?.category === "Overall"
            ? "Your monthly spending plan"
            : "A budget for this category"
        }
      >
        <form
          className="modal-body"
          onSubmit={(e) => {
            e.preventDefault();
            if (editing)
              save.mutate(editing, { onSuccess: () => setEditing(null) });
          }}
        >
          <label>
            Category
            <select
              disabled={!!editing?.id}
              value={editing?.category ?? "Overall"}
              onChange={(e) =>
                setEditing((v) =>
                  v ? { ...v, category: e.target.value } : null,
                )
              }
            >
              <option>Overall</option>
              {spendingCategories.map((c) => (
                <option key={c}>{c}</option>
              ))}
              {/* An older budget on a category that is no longer budgetable still shows its name. */}
              {editing?.category &&
                editing.category !== "Overall" &&
                !(spendingCategories as readonly string[]).includes(
                  editing.category,
                ) && <option>{editing.category}</option>}
            </select>
            {editing?.id && (
              <small>To budget a different category, add a new budget.</small>
            )}
          </label>
          <label>
            Monthly amount ($)
            <input
              required
              inputMode="decimal"
              value={editing?.amount ?? ""}
              onChange={(e) =>
                setEditing((v) => (v ? { ...v, amount: e.target.value } : null))
              }
            />
          </label>
          <label className="checkbox-label">
            <input
              type="checkbox"
              checked={editing?.fixed ?? false}
              onChange={(e) =>
                setEditing((v) =>
                  v ? { ...v, fixed: e.target.checked } : null,
                )
              }
            />
            This is a fixed expense
          </label>
          <button className="button full" disabled={save.isPending}>
            Save budget
          </button>
          {editing?.id && editing.category !== "Overall" && (
            <button
              type="button"
              className="button secondary full danger-text"
              onClick={() => setDeleting(true)}
            >
              <Trash2 size={15} />
              Delete budget
            </button>
          )}
        </form>
      </Modal>
      <Confirm
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete the ${editing?.category ?? ""} budget?`}
        action="Delete budget"
        busy={remove.isPending}
        onConfirm={() =>
          editing?.id &&
          remove.mutate(editing.id, {
            onSuccess: () => {
              setDeleting(false);
              setEditing(null);
            },
          })
        }
      >
        <p>
          This removes the {editing?.category} budget for this month. Your
          transactions are not changed.
        </p>
      </Confirm>
      <Modal
        open={suggestions}
        onClose={() => setSuggestions(false)}
        title="Let your history guide you"
        description="Three-month category medians, rounded up to the nearest $10. Nothing changes until you choose a budget."
      >
        <div className="modal-body">
          {data.historyDays < 60 ? (
            <EmptyState title="A little more history will help">
              Import at least two months for useful suggestions.
            </EmptyState>
          ) : (
            data.categories
              .filter((c) => c.historicalMedianCents > 0)
              .map((c) => (
                <div className="suggestion-row" key={c.category}>
                  <div>
                    <strong>{c.category}</strong>
                    <small>Median {money(c.historicalMedianCents)}</small>
                  </div>
                  <button
                    className="button secondary small"
                    onClick={() => {
                      setSuggestions(false);
                      setEditing({
                        category: c.category,
                        amount: String(
                          Math.ceil(c.historicalMedianCents / 1000) * 10,
                        ),
                        fixed: false,
                      });
                    }}
                  >
                    Use{" "}
                    {money(Math.ceil(c.historicalMedianCents / 1000) * 1000)}
                  </button>
                </div>
              ))
          )}
        </div>
      </Modal>
    </>
  );
}
function Goals() {
  const { month } = useApp(),
    a = useAnalytics(),
    goals = useData<
      {
        id: string;
        name: string;
        category: string;
        targetCents: number;
        month: string;
      }[]
    >("/goals"),
    [open, setOpen] = useState(false);
  const add = useAction(
    (data: { name: string; category: string; amount: string }) =>
      send("/goals", {
        name: data.name,
        category: data.category,
        targetCents: cents(data.amount),
        month,
      }),
    "Goal created",
  );
  const remove = useAction(
    (id: string) => send("/goals/" + id, {}, "DELETE"),
    "Goal removed",
  );
  return (
    <Card
      title="Small goals, meaningful progress"
      action={
        <button className="text-link" onClick={() => setOpen(true)}>
          <Plus size={16} />
          Add goal
        </button>
      }
    >
      <QueryState query={goals} loading={<LoadingState rows={2} />}>
        {(all) =>
          all.some((g) => g.month === month) ? (
            all
              .filter((g) => g.month === month)
              .map((g) => {
                const spent =
                  g.category === "Overall"
                    ? (a.data?.personalCents ?? 0)
                    : (a.data?.categories.find((c) => c.category === g.category)
                        ?.amountCents ?? 0);
                return (
                  <div className="goal-row" key={g.id}>
                    <div>
                      <strong>{g.name}</strong>
                      <small>
                        {money(spent)} of {money(g.targetCents)} spending limit
                      </small>
                      <Progress value={spent} max={g.targetCents} />
                    </div>
                    <button
                      className="icon-button"
                      aria-label={"Delete goal " + g.name}
                      onClick={() => remove.mutate(g.id)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                );
              })
          ) : (
            <EmptyState title="No goals this month">
              Set a category or overall spending limit that you want to keep in
              view.
            </EmptyState>
          )
        }
      </QueryState>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="A goal for this month"
      >
        <form
          className="modal-body"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            add.mutate(
              {
                name: String(f.get("name")),
                category: String(f.get("category")),
                amount: String(f.get("amount")),
              },
              { onSuccess: () => setOpen(false) },
            );
          }}
        >
          <label>
            Goal name
            <input name="name" required placeholder="Keep dining intentional" />
          </label>
          <label>
            Category
            <select name="category">
              <option>Overall</option>
              {spendingCategories.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          <label>
            Spending limit ($)
            <input name="amount" required inputMode="decimal" />
          </label>
          <button className="button">Create goal</button>
        </form>
      </Modal>
    </Card>
  );
}
/**
 * What an answer with no matching rows says, from the question's own filters: "No charges at
 * Amazon in December 2026." A charge question never lists refunds or credits, so it says so
 * and points to the spending question that would include them.
 */
function emptyAnswer(q: FinancialQuery) {
  const kind =
    q.category === "Income"
      ? "income"
      : q.category === "Transfers"
        ? "transfers"
        : q.charges
          ? "charges"
          : "spending";
  const sameMonth =
    q.from.endsWith("-01") && q.from.slice(0, 7) === q.to.slice(0, 7);
  const period = sameMonth
    ? "in " +
      new Date(q.from + "T12:00:00Z").toLocaleDateString("en-US", {
        month: "long",
        year: "numeric",
      })
    : `from ${q.from} through ${q.to}`;
  const where = [
    q.merchant ? "at " + q.merchant : "",
    q.category &&
    !["Income", "Transfers"].includes(q.category) &&
    q.category.toLowerCase() !== q.merchant?.toLowerCase()
      ? "in " + q.category
      : "",
    q.minCents ? "over " + money(q.minCents) : "",
  ]
    .filter(Boolean)
    .join(" ");
  const sentence = `No ${kind}${where ? " " + where : ""} ${period}.`;
  return q.charges
    ? `${sentence} Charge questions list purchases only, not refunds or credits. Ask about ${q.merchant ?? q.category ?? "your"} spending to include them.`
    : sentence;
}
export function Insights() {
  const a = useAnalytics(),
    navigate = useNavigate(),
    { month } = useApp(),
    [question, setQuestion] = useState(""),
    [result, setResult] = useState<{
      query: FinancialQuery;
      totalCents: number;
      netRefundCents?: number;
      previousCents: number | null;
      count: number;
      transactions: Transaction[];
    } | null>(null);
  const ask = useAction(
    () => send<NonNullable<typeof result>>("/query", { question }),
    "",
  );
  if (a.error)
    return <ErrorState error={a.error} retry={() => void a.refetch()} />;
  if (a.isLoading) return <Loading />;
  if (!a.data) return null;
  const d = a.data;
  // Biggest moves first, either way (a drop to $0 counts); unchanged categories are left out,
  // and categories with only a net refund follow the moves.
  const changed = d.categories
    .filter(
      (c) =>
        c.differenceCents !== 0 ||
        (c.amountCents === 0 && c.netRefundCents > 0),
    )
    .sort(
      (x, y) =>
        Math.abs(y.differenceCents) - Math.abs(x.differenceCents) ||
        y.netRefundCents - x.netRefundCents,
    )
    .slice(0, 8);
  return (
    <>
      <PageTitle
        eyebrow="LESS GUESSING. MORE UNDERSTANDING."
        title="A fresh perspective."
        description="Patterns, possibilities, and the little things that add up. Every number comes from your ledger."
      />
      <Card className="ask-card">
        <Sparkles size={23} />
        <div>
          <h2>What’s on your mind?</h2>
          <p>
            Try “Compare restaurant spending with last month” or “Show charges
            over $50”.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask.mutate(undefined, { onSuccess: setResult });
            }}
          >
            <input
              aria-label="Ask about your spending"
              required
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="How much did I spend on groceries?"
            />
            <button
              className="button"
              disabled={ask.isPending}
              // The word is hidden on phones, so the button keeps its name there.
              aria-label={ask.isPending ? "Looking…" : "Ask"}
            >
              <Send size={17} />
              <span>{ask.isPending ? "Looking…" : "Ask"}</span>
            </button>
          </form>
        </div>
      </Card>
      {result && (
        <Card
          title={
            result.count
              ? `${money(result.totalCents)} · ${result.count} matching record${result.count === 1 ? "" : "s"}`
              : "Nothing matched"
          }
          action={
            // Income and Transfers answers are money received or moved, never spending.
            <Badge>
              {result.query.metric}{" "}
              {result.query.category === "Income"
                ? "received"
                : result.query.category === "Transfers"
                  ? "moved"
                  : result.query.charges
                    ? "charges"
                    : "spending"}
            </Badge>
          }
        >
          <p className="help-text">
            {result.query.from} through {result.query.to}
            {result.query.category ? " · " + result.query.category : ""}
            {result.query.merchant &&
            result.query.merchant.toLowerCase() !==
              result.query.category?.toLowerCase()
              ? " · " + result.query.merchant
              : ""}
            {result.previousCents !== null
              ? " · Previous equivalent period: " + money(result.previousCents)
              : ""}
          </p>
          <NetRefund cents={result.netRefundCents ?? 0} />
          {result.count ? (
            <TransactionList rows={result.transactions.slice(0, 5)} compact />
          ) : (
            <p className="query-empty" role="status">
              {emptyAnswer(result.query)}
            </p>
          )}
        </Card>
      )}
      <div className="metrics-grid three">
        <Metric
          label="No-spend days"
          value={String(d.noSpendDays)}
          detail={`Out of ${countOf(d.elapsed, "elapsed day")}`}
          icon={CalendarDays}
        />
        <Metric
          label="Fees & interest"
          value={money(d.feesCents)}
          detail="A clear view of avoidable costs"
        />
        <Metric
          label="Shared with others"
          value={money(d.sharedCents)}
          detail="Kept out of your personal spending"
          icon={Users}
        />
      </div>
      <div className="two-columns">
        <Card title="What changed" action={<Badge>Same days last month</Badge>}>
          {changed.length === 0 && (
            <EmptyState title="Nothing moved">
              Spending by category matches the same days last month.
            </EmptyState>
          )}
          <div className="comparison-list">
            {changed.map((c) => (
              <button
                key={c.category}
                onClick={() =>
                  navigate(
                    "/transactions?category=" + encodeURIComponent(c.category),
                  )
                }
              >
                <CategoryIcon category={c.category} />
                <div>
                  <strong>{c.category}</strong>
                  <small>
                    {c.previousCents || c.amountCents
                      ? `${money(c.previousCents)} → ${money(c.amountCents)}`
                      : "Refunds only"}
                  </small>
                </div>
                {c.amountCents === 0 && c.netRefundCents > 0 ? (
                  <NetRefund cents={c.netRefundCents} />
                ) : (
                  <span
                    className={
                      c.differenceCents <= 0 ? "positive-text" : "warning-text"
                    }
                  >
                    {c.differenceCents > 0 ? "+" : ""}
                    {money(c.differenceCents)}
                  </span>
                )}
              </button>
            ))}
          </div>
        </Card>
        <Card title="The places in your everyday">
          <div className="merchant-list">
            {d.merchants.slice(0, 6).map((m, i) => (
              <button
                key={m.merchant}
                onClick={() =>
                  navigate(
                    "/transactions?" +
                      new URLSearchParams(
                        // A merchant with a bank identity opens every name it goes by.
                        m.merchantEntityId
                          ? {
                              merchantEntityId: m.merchantEntityId,
                              merchant: m.merchant,
                            }
                          : { search: m.merchant },
                      ),
                  )
                }
              >
                <span className="rank">{String(i + 1).padStart(2, "0")}</span>
                <div>
                  <strong>{m.merchant}</strong>
                  <small>
                    {countOf(m.count, "purchase")} · {money(m.averageCents)}{" "}
                    average
                  </small>
                  {alsoShownAs(m) && (
                    <small className="also-shown" title={alsoShownAs(m)}>
                      {alsoShownAs(m)}
                    </small>
                  )}
                </div>
                <strong>{money(m.amountCents)}</strong>
                <ArrowUpRight size={16} />
              </button>
            ))}
          </div>
        </Card>
      </div>
      <Card
        title="Your spending calendar"
        action={
          <span className="chart-caption">Click a day to see its story</span>
        }
      >
        <div className="calendar-weekdays">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((w) => (
            <span key={w}>{w}</span>
          ))}
        </div>
        <div className="spending-calendar">
          {Array.from(
            { length: new Date(month + "-01T12:00:00Z").getUTCDay() },
            (_, i) => (
              <div key={"empty" + i} />
            ),
          )}
          {d.daily.map((day) => (
            <button
              key={day.day}
              disabled={!day.elapsed}
              className={day.amountCents ? "has-spend" : ""}
              style={
                {
                  "--intensity": String(
                    Math.max(
                      0.08,
                      Math.min(
                        0.5,
                        (day.amountCents /
                          Math.max(1, ...d.daily.map((x) => x.amountCents))) *
                          0.5,
                      ),
                    ),
                  ),
                } as React.CSSProperties
              }
              onClick={() =>
                navigate(`/transactions?from=${day.date}&to=${day.date}`)
              }
              // The cell may show a compact amount, so its name carries the full one.
              aria-label={`${new Date(day.date + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}: ${
                !day.elapsed
                  ? "still to come"
                  : day.amountCents
                    ? money(day.amountCents)
                    : "no spend"
              }${day.netRefundCents > 0 ? `, net refund ${money(day.netRefundCents)}` : ""}`}
              title={
                day.elapsed && (day.amountCents || day.netRefundCents > 0)
                  ? [
                      day.amountCents ? money(day.amountCents) : "",
                      day.netRefundCents > 0
                        ? `Net refund ${money(day.netRefundCents)}`
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : undefined
              }
            >
              <span>{day.day}</span>
              <strong>
                {day.elapsed ? (
                  day.amountCents ? (
                    <>
                      <span className="amount-full">
                        {money(day.amountCents)}
                      </span>
                      <span className="amount-compact">
                        {compactMoney(day.amountCents)}
                      </span>
                    </>
                  ) : (
                    "—"
                  )
                ) : (
                  ""
                )}
              </strong>
              {day.elapsed && day.netRefundCents > 0 ? (
                // Refunds beyond the day's spending: money back, never negative spending.
                <small className="net-refund">
                  <span className="amount-full">
                    Net refund {money(day.netRefundCents)}
                  </span>
                  <span className="amount-compact">
                    +{compactMoney(day.netRefundCents)}
                  </span>
                </small>
              ) : (
                day.elapsed && !day.amountCents && <small>No spend</small>
              )}
            </button>
          ))}
        </div>
      </Card>
      <div className="two-columns">
        <Card title="A closer look at the unusual">
          {d.anomalies.length ? (
            d.anomalies.map((t) => (
              <button
                className="insight-row"
                key={t.id}
                onClick={() =>
                  navigate(
                    "/transactions?search=" + encodeURIComponent(t.merchant),
                  )
                }
              >
                <AlertCircle size={19} />
                <div>
                  <strong>
                    {t.merchant} · {money(t.amountCents)}
                  </strong>
                  <p>
                    Above the historical category median of{" "}
                    {money(t.typicalCents)} and its usual variation.
                  </p>
                </div>
                <ArrowUpRight size={16} />
              </button>
            ))
          ) : (
            <EmptyState title="No unusual amounts detected">
              We compare purchases with category medians and their normal
              variation.
            </EmptyState>
          )}
        </Card>
        <Card title="Still fits this month">
          {d.recommendations.length ? (
            d.recommendations.map((r) => (
              <details className="recommendation-detail" key={r.category}>
                <summary>
                  <CategoryIcon category={r.category} />
                  <div>
                    <strong>
                      Up to {r.count} {r.category.toLowerCase()}{" "}
                      {r.count === 1 ? "visit" : "visits"}
                    </strong>
                    <small>
                      Typical cost {money(r.typicalCents)} · {r.confidence}
                    </small>
                  </div>
                </summary>
                <p>
                  {money(d.discretionaryCents)} remains after bills, essentials,
                  and pending expenses. This category has{" "}
                  {money(r.categoryRemainingCents)} available. These are
                  alternatives; each uses the same allowance.
                </p>
                <ul>
                  {r.examples.map((e) => (
                    <li key={e.id}>
                      {e.date} · {e.merchant} · {money(e.amountCents)}
                    </li>
                  ))}
                </ul>
              </details>
            ))
          ) : (
            <EmptyState title="A plan grows with your history">
              Set a budget and import previous months for grounded
              recommendations.
            </EmptyState>
          )}
        </Card>
      </div>
      <Card title="The rhythm of your week">
        <WeekdayBars heatmap={d.heatmap} />
        {/* The bars count each day's purchases; refunds are left out, so they can add up to
            more than the month's spending. */}
        <p className="help-text">Purchases before refunds.</p>
      </Card>
    </>
  );
}
/** The other names the bank uses for a merchant, as "also shown as AMZN Mktp US, Amazon.com"; empty when there are none. */
function alsoShownAs(m: { merchant: string; names?: string[] }) {
  const others = (m.names ?? []).filter(
    (n) => n.toLowerCase() !== m.merchant.toLowerCase(),
  );
  return others.length ? "also shown as " + others.join(", ") : "";
}
const weekdayNames = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
/**
 * Spending by weekday as bars scaled to the busiest day. Each bar is named by its day, amount
 * and share of the week's spending; narrow screens show the compact amount ($427).
 */
function WeekdayBars({
  heatmap,
}: {
  heatmap: { weekday: number; amountCents: number }[];
}) {
  const busiest = Math.max(...heatmap.map((h) => h.amountCents), 1),
    total = sum(heatmap.map((h) => Math.max(h.amountCents, 0)));
  return (
    <div className="weekday-bars">
      {heatmap.map((h) => {
        const name = weekdayNames[h.weekday],
          share = total
            ? Math.round((Math.max(h.amountCents, 0) / total) * 100)
            : 0;
        return (
          <div key={h.weekday} title={`${name}: ${money(h.amountCents)}`}>
            <span>{name.slice(0, 3)}</span>
            <Progress
              value={h.amountCents}
              max={busiest}
              limit={false}
              label={`${name}: ${money(h.amountCents)}, ${share}% of spending`}
            />
            <strong>
              <span className="amount-full">{money(h.amountCents)}</span>
              <span className="amount-compact" aria-hidden="true">
                {h.amountCents ? compactMoney(h.amountCents) : "$0"}
              </span>
            </strong>
          </div>
        );
      })}
    </div>
  );
}
export function Recurring() {
  const a = useAnalytics();
  if (a.error)
    return <ErrorState error={a.error} retry={() => void a.refetch()} />;
  if (a.isLoading) return <Loading />;
  if (!a.data) return null;
  const d = a.data,
    monthly = sum(
      d.recurring.map((r) =>
        r.cadence === "annual"
          ? ratio(r.personalCents, 1, 12)
          : r.cadence === "weekly"
            ? ratio(r.personalCents, 52, 12)
            : r.personalCents,
      ),
    );
  return (
    <>
      <PageTitle
        eyebrow="THE FAMILIAR RHYTHM OF YOUR MONEY"
        title="The things that come around."
        description="Bills, subscriptions, and services detected from consistent merchant, amount, and timing patterns."
      />
      <div className="metrics-grid three">
        <Metric
          featured
          label="Monthly recurring"
          value={money(monthly)}
          detail="Normalized personal cost"
          icon={Repeat}
        />
        <Metric
          label="Annualized cost"
          value={money(monthly * 12)}
          detail="At the current recurring amounts"
        />
        <Metric
          label="Still expected this month"
          value={money(d.obligationsCents)}
          detail={`${d.upcoming.length} upcoming payments`}
          icon={CalendarDays}
        />
      </div>
      <Card title="Your recurring picture">
        {d.recurring.length ? (
          <div className="recurring-list">
            {d.recurring.map((r) => (
              <div key={r.merchant + r.transactionIds[0]}>
                <CategoryIcon category={r.category} />
                <div>
                  <strong>{r.merchant}</strong>
                  <small>
                    {r.category} · {r.cadence}
                  </small>
                </div>
                <div>
                  <span>
                    Expected{" "}
                    {new Date(r.nextDate + "T12:00:00Z").toLocaleDateString(
                      "en-US",
                      { month: "short", day: "numeric" },
                    )}
                  </span>
                  <Badge
                    tone={r.confidence === "confirmed" ? "green" : "amber"}
                  >
                    {r.confidence === "confirmed"
                      ? "Consistent pattern"
                      : "Estimated pattern"}
                  </Badge>
                </div>
                <div className="recurring-amount">
                  <strong>{money(r.personalCents)}</strong>
                  {r.priceChangeCents > 0 && (
                    <small className="warning-text">
                      Price increased {money(r.priceChangeCents)}
                    </small>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState title="Patterns need a little history">
            Import previous months or mark known bills as recurring in their
            transaction details.
          </EmptyState>
        )}
      </Card>
      <div className="notice">
        <CalendarDays size={19} />
        <span>
          Dates and amounts are estimates from past activity. A recurring
          pattern is not a guarantee that a bill will be charged.
        </span>
      </div>
    </>
  );
}
export function Reports() {
  const a = useAnalytics(),
    { month } = useApp();
  const finalize = useAction(
    () => send("/snapshots", { month }),
    "Month finalized",
  );
  if (a.error)
    return <ErrorState error={a.error} retry={() => void a.refetch()} />;
  if (a.isLoading) return <Loading />;
  if (!a.data) return null;
  const d = a.data,
    monthName = new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", {
      month: "long",
    });
  return (
    <>
      <PageTitle
        eyebrow="YOUR MONTH, WITH PERSPECTIVE"
        title="A story worth understanding."
        description={`Your ${new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric" })} spending report. Through ${new Date(d.through + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" })}.`}
        action={
          <div className="button-group no-print">
            <button className="button secondary" onClick={() => window.print()}>
              <Printer size={16} />
              Print report
            </button>
            <a className="button" href="/api/export?format=csv">
              <Download size={16} />
              Export ledger
            </a>
          </div>
        }
      />
      <div className="metrics-grid">
        <Metric
          featured
          label="My actual spending"
          value={money(d.personalCents)}
          detail="After shared expenses and refunds"
        />
        <Metric
          label="Statement spend, net of refunds"
          value={money(d.grossCents)}
          detail={
            // Each label stays on one line with its amount.
            `Gross purchases\u00a0${money(d.grossPurchasesCents)} · Refunds\u00a0${money(d.grossRefundCents)}`
          }
          note={<NetRefund cents={d.grossNetRefundCents} />}
        />
        <Metric
          label="Budget outcome"
          // Without a budget there is nothing to come out ahead or behind of: show what was spent.
          value={
            d.budgetCents ? money(d.remainingCents) : money(d.personalCents)
          }
          detail={d.budgetCents ? d.budgetState : "Spent · No budget set"}
        />
        <Metric
          label="No-spend days"
          value={String(d.noSpendDays)}
          detail={`${countOf(d.elapsed, "day")} in this report`}
        />
      </div>
      <div className="two-columns">
        <Card title="Where the month went">
          <div className="report-table">
            {d.categories
              // A category with nothing either period has nothing to report, unless its refunds
              // exceeded its spending (the same rule as "What changed").
              .filter(
                (c) =>
                  c.amountCents !== 0 ||
                  c.previousCents !== 0 ||
                  c.netRefundCents > 0,
              )
              .map((c) => (
                <div key={c.category}>
                  <span>{c.category}</span>
                  <strong>{money(c.amountCents)}</strong>
                  <NetRefund cents={c.netRefundCents} />
                  <small>
                    {comparedWithLastMonth(c.changeBps, c.previousCents)}
                  </small>
                </div>
              ))}
          </div>
        </Card>
        <Card title="Week by week">
          <div className="report-chart">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={d.weeks}>
                <CartesianGrid vertical={false} stroke="var(--line)" />
                <XAxis
                  dataKey="week"
                  tickFormatter={(v) => v.slice(5)}
                  tick={chartTick}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tickFormatter={(v) => axisMoney(v)}
                  tick={chartTick}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ fill: "var(--surface-soft)" }}
                  content={(props) => (
                    <MoneyBarTooltip
                      {...props}
                      formatLabel={(w) => "Week of " + w.slice(5)}
                    />
                  )}
                />
                <Bar
                  dataKey="amountCents"
                  name="Personal spend"
                  fill={chartColors[0]}
                  radius={[5, 5, 0, 0]}
                />
                <Bar
                  dataKey="previousCents"
                  name="Previous month equivalent days"
                  fill={chartColors[2]}
                  radius={[5, 5, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="help-text">
            Weeks use your selected start day. Comparisons align ordinal days in
            each month.
          </p>
          <div className="budget-facts">
            <span>
              Previous period<strong>{money(d.previousCents)}</strong>
            </span>
            <span>
              Shared with others<strong>{money(d.sharedCents)}</strong>
            </span>
            <span>
              Refunds received<strong>{money(d.refundCents)}</strong>
            </span>
            <span>
              Fees & interest<strong>{money(d.feesCents)}</strong>
            </span>
          </div>
        </Card>
      </div>
      <Card title="A longer view">
        <div className="report-chart">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={d.monthlyTrend}>
              <CartesianGrid vertical={false} stroke="var(--line)" />
              <XAxis
                dataKey="month"
                tick={chartTick}
                tickFormatter={(v) => v.slice(5)}
              />
              <YAxis tickFormatter={(v) => axisMoney(v)} tick={chartTick} />
              <Tooltip
                cursor={{ fill: "var(--surface-soft)" }}
                content={(props) => <MoneyBarTooltip {...props} />}
              />
              <Bar
                dataKey="amountCents"
                name="Personal spending"
                fill={chartColors[0]}
                radius={[5, 5, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
        <p className="help-text">
          Current month is partial. Months without recorded transactions may be
          incomplete.
        </p>
      </Card>
      <Card title="Before you close the month">
        <div className="finalize-card">
          <div>
            <Badge tone={d.reviewCount ? "amber" : "green"}>
              {/* This month only: the Review inbox and nav count every month. */}
              {d.reviewCount
                ? `${d.reviewCount} in ${monthName} need${d.reviewCount === 1 ? "s" : ""} review`
                : `Nothing in ${monthName} needs review`}
            </Badge>
            <p>
              Confirm that every account and statement is represented before
              finalizing. A snapshot records this report; later ledger changes
              mark it as out of date.
            </p>
            {d.snapshot && (
              <small>
                Snapshot saved {new Date(d.snapshot.createdAt).toLocaleString()}{" "}
                ·{" "}
                {d.snapshot.stale
                  ? "Ledger changed since finalization"
                  : "Current"}
              </small>
            )}
          </div>
          <button
            className="button no-print"
            disabled={finalize.isPending || month >= localToday().slice(0, 7)}
            onClick={() => finalize.mutate()}
          >
            <Check size={16} />
            Finalize month
          </button>
        </div>
      </Card>
      <details className="calculation-notes">
        <summary>How this report is calculated</summary>
        <p>
          Money is stored in integer cents. Spending excludes payments,
          transfers, income, rewards, reimbursements, duplicates, removed
          transactions, and excluded accounts. Refunds reduce spending. Pending
          transactions are separate by default.
        </p>
        <p>
          Income and Transfers never count as spending, whatever their amount:
          they stay out of totals, budgets, goals and forecasts.
        </p>
        <p>
          Forecasts combine weekday spending history with expected recurring
          bills. With fewer than 28 history days, the variable spending forecast
          falls back to current pace with a wider uncertainty range. Data
          completeness is never inferred from activity alone.
        </p>
      </details>
    </>
  );
}
interface PeopleData {
  people: { id: string; name: string }[];
  participants: {
    id: string;
    personId: string;
    transactionId: string;
    amountCents: number;
    direction: string;
    settled: boolean;
    settlementId: string | null;
  }[];
}
export function Shared() {
  const data = useData<PeopleData>("/people"),
    [adding, setAdding] = useState(false),
    [assigning, setAssigning] = useState(false);
  const add = useAction(
    (name: string) => send("/people", { name }),
    "Person added",
  );
  const assign = useAction(
    (values: Record<string, string>) =>
      send("/participants", {
        transactionId: values.transactionId,
        personId: values.personId,
        amountCents: cents(values.amount),
        direction: values.direction,
      }),
    "Share assigned",
  );
  const settle = useAction(
    (id: string) => send("/participants/" + id, { settled: true }, "PATCH"),
    "Marked as settled",
  );
  const owed = sum(
      data.data?.participants
        .filter((p) => !p.settled && p.direction === "owed_to_me")
        .map((p) => p.amountCents) ?? [],
    ),
    owe = sum(
      data.data?.participants
        .filter((p) => !p.settled && p.direction === "i_owe")
        .map((p) => p.amountCents) ?? [],
    );
  if (data.error)
    return <ErrorState error={data.error} retry={() => void data.refetch()} />;
  if (data.isPending) return <Loading />;
  return (
    <>
      <PageTitle
        eyebrow="A FAIR SHARE OF THE PICTURE"
        title="Shared moments. Clear balances."
        description="Split an expense in its details, then assign what’s owed to the people involved."
        action={
          <button className="button" onClick={() => setAdding(true)}>
            <Plus size={16} />
            Add a person
          </button>
        }
      />
      <div className="metrics-grid three">
        <Metric
          featured
          label="Owed to you"
          value={money(owed)}
          detail="Outstanding participant shares"
        />
        <Metric
          label="You owe"
          value={money(owe)}
          detail="Outstanding amounts to settle"
        />
        <Metric
          label="Settled"
          value={money(
            sum(
              data.data?.participants
                .filter((p) => p.settled)
                .map((p) => p.amountCents) ?? [],
            ),
          )}
          detail="Resolved participant shares"
        />
      </div>
      <Card
        title="The people in your picture"
        action={
          <button className="text-link" onClick={() => setAssigning(true)}>
            Assign a share <ArrowUpRight size={16} />
          </button>
        }
      >
        {data.data?.people.length ? (
          data.data.people.map((p) => (
            <div className="person-section" key={p.id}>
              <h3>
                <Users size={19} />
                {p.name}
              </h3>
              {data.data.participants
                .filter((x) => x.personId === p.id)
                .map((x) => (
                  <div className="settlement-row" key={x.id}>
                    <span>
                      {x.direction === "owed_to_me" ? "Owes you" : "You owe"}{" "}
                      <strong>{money(x.amountCents)}</strong>
                    </span>
                    {x.settled ? (
                      <Badge tone="green">Settled</Badge>
                    ) : (
                      <button
                        className="button secondary small"
                        onClick={() => settle.mutate(x.id)}
                      >
                        Mark settled
                      </button>
                    )}
                  </div>
                ))}
            </div>
          ))
        ) : (
          <EmptyState title="Money feels better when it’s clear">
            Add your roommate, partner, or a friend to track shared expenses.
          </EmptyState>
        )}
      </Card>
      <Modal open={adding} onClose={() => setAdding(false)} title="Add someone">
        <form
          className="modal-body"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate(String(new FormData(e.currentTarget).get("name")), {
              onSuccess: () => setAdding(false),
            });
          }}
        >
          <label>
            Name
            <input
              name="name"
              required
              placeholder="Roommate, partner, friend…"
            />
          </label>
          <button className="button">Add person</button>
        </form>
      </Modal>
      <Modal
        open={assigning}
        onClose={() => setAssigning(false)}
        title="Assign a share"
        description="First set the personal split on the transaction, then assign the remaining share here."
      >
        <form
          className="modal-body"
          onSubmit={(e) => {
            e.preventDefault();
            assign.mutate(
              Object.fromEntries(new FormData(e.currentTarget)) as Record<
                string,
                string
              >,
              { onSuccess: () => setAssigning(false) },
            );
          }}
        >
          <label>
            Person
            <select required name="personId">
              {data.data?.people.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Transaction ID
            <input
              name="transactionId"
              required
              placeholder="From transaction → Source & evidence"
            />
          </label>
          <label>
            Amount ($)
            <input name="amount" required inputMode="decimal" />
          </label>
          <label>
            Direction
            <select name="direction">
              <option value="owed_to_me">They owe me</option>
              <option value="i_owe">I owe them</option>
            </select>
          </label>
          <button className="button">Assign share</button>
        </form>
      </Modal>
      <div className="notice">
        <ArrowRight size={18} />
        <span>
          Reimbursements are separate ledger entries. Receiving a reimbursement
          does not reduce personal spending a second time after a split.
        </span>
      </div>
    </>
  );
}
