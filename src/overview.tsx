import { Link, useNavigate } from "react-router-dom";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from "recharts";
import {
  ArrowUpRight,
  ArrowRight,
  Wallet,
  CalendarDays,
  TrendingUp,
  Sparkles,
  ShieldCheck,
  SlidersHorizontal,
  Landmark,
} from "lucide-react";
import { useData, useReviewCount, type TransactionPage } from "./api";
import {
  Card,
  Metric,
  Progress,
  PageTitle,
  Loading,
  ErrorState,
  EmptyState,
  QueryState,
  CategoryIcon,
  Badge,
  useApp,
  axisMoney,
  chartColors,
  chartTick,
  moneyTicks,
  NetRefund,
  comparedWithLastMonth,
} from "./components";
import { money } from "../shared/money";
import type { Analytics } from "../shared/analytics";
import { TransactionList } from "./transaction-list";
export function useAnalytics() {
  const { month, account, includePending } = useApp();
  return useData<
    Analytics & { snapshot: { stale: boolean; createdAt: string } | null }
  >(
    `/analytics?month=${month}${account ? "&account=" + account : ""}${includePending ? "&pending=true" : ""}`,
  );
}
export default function Overview() {
  const { month, account, includePending, setIncludePending, bootstrap } =
      useApp(),
    query = useAnalytics(),
    navigate = useNavigate(),
    // All months, like the Review inbox, not just the selected month.
    reviewCount = useReviewCount() ?? 0;
  const recent = useData<TransactionPage>(
    `/transactions?from=${month}-01&to=${month}-31&size=5${account ? "&account=" + account : ""}`.replace(
      `${month}-31`,
      `${month}-${new Date(Number(month.slice(0, 4)), Number(month.slice(5)), 0).getDate()}`,
    ),
  );
  if (query.error)
    return (
      <ErrorState error={query.error} retry={() => void query.refetch()} />
    );
  if (query.isLoading) return <Loading />;
  if (!query.data) return null;
  const a = query.data,
    positive = a.categories.filter((c) => c.amountCents > 0),
    // Categories whose refunds exceeded their purchases: $0 spent, money back.
    refunded = a.categories.filter(
      (c) => c.amountCents === 0 && c.netRefundCents > 0,
    ),
    pieTotal = positive.reduce((s, c) => s + c.amountCents, 0),
    // Refunds early in a month can push the running total below zero. The chart is a picture of
    // spend, so its lines stop at $0; the tooltip still shows the real running total.
    trend = a.cumulative.map((d) => ({
      ...d,
      currentShown: d.current === null ? null : Math.max(0, d.current),
      previousShown: d.previous === null ? null : Math.max(0, d.previous),
    })),
    yTicks = moneyTicks(
      Math.max(
        0,
        ...trend.flatMap((d) => [d.currentShown ?? 0, d.previousShown ?? 0]),
      ),
    );
  return (
    <>
      <PageTitle
        eyebrow="THE BIG PICTURE"
        title="Your money, in focus."
        description={`A little perspective on ${new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", { month: "long" })}. Through ${new Date(a.through + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric" })}.`}
        action={
          <label className="toggle-label">
            <SlidersHorizontal size={15} />
            <input
              type="checkbox"
              checked={includePending}
              onChange={(e) => setIncludePending(e.target.checked)}
            />
            Include pending
          </label>
        }
      />
      <div className="metrics-grid">
        <Metric
          featured
          label="My actual spend"
          value={money(a.personalCents)}
          change={a.changeBps}
          detail={
            a.changeBps === null
              ? comparedWithLastMonth(null, a.previousCents)
              : "vs. last month, same period"
          }
          note={<NetRefund cents={a.netRefundCents} />}
        />
        <Metric
          label="Budget remaining"
          value={a.budgetCents ? money(a.remainingCents) : "Set your budget"}
          detail={
            a.budgetCents
              ? `of ${money(a.budgetCents)} planned`
              : "A plan makes room for possibilities"
          }
          icon={Wallet}
        />
        <Metric
          label="Projected month end"
          value={money(a.projectionLowCents)}
          detail={`Up to ${money(a.projectionHighCents)} · ${a.forecastConfidence.toLowerCase()} confidence`}
          icon={TrendingUp}
        />
        <Metric
          label="Days left this month"
          value={String(a.daysRemaining)}
          detail={`${money(a.obligationsCents)} in expected bills`}
          icon={CalendarDays}
        />
      </div>
      {!bootstrap.accounts.length ? (
        <Card>
          <EmptyState
            title="Your picture starts with an account"
            action={
              <Link className="button" to="/accounts">
                Connect an account <ArrowUpRight size={16} />
              </Link>
            }
          >
            Connect through Plaid, add a cash account, or import a statement to
            start seeing your spending.
          </EmptyState>
        </Card>
      ) : (
        <>
          <div className="overview-charts">
            <Card
              title="The month so far"
              action={
                <span className="chart-caption">Cumulative personal spend</span>
              }
            >
              <div className="chart-legend">
                <span>
                  <i style={{ background: chartColors[0] }} />
                  This month
                </span>
                <span>
                  <i style={{ background: "var(--chart-compare)" }} />
                  Last month, same days
                </span>
              </div>
              <div
                className="trend-chart"
                role="img"
                aria-label={`Cumulative personal spending is ${money(a.personalCents)}, compared with ${money(a.previousCents)} last month over equivalent days.`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={trend}
                    // Room on the right so the last day label ("Dec 31") is not cut off.
                    margin={{ top: 15, right: 24, left: 0, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient
                        id="spendGradient"
                        x1="0"
                        y1="0"
                        x2="0"
                        y2="1"
                      >
                        <stop
                          offset="0%"
                          stopColor="var(--chart-fill)"
                          stopOpacity={0.25}
                        />
                        <stop
                          offset="100%"
                          stopColor="var(--chart-fill)"
                          stopOpacity={0}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      vertical={false}
                      stroke="var(--line)"
                      strokeDasharray="3 5"
                    />
                    <XAxis
                      dataKey="day"
                      tickLine={false}
                      axisLine={false}
                      tick={chartTick}
                      interval={5}
                      tickFormatter={(v) =>
                        `${new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", { month: "short" })} ${v}`
                      }
                    />
                    <YAxis
                      tickLine={false}
                      axisLine={false}
                      tick={chartTick}
                      tickFormatter={(v) => axisMoney(Number(v))}
                      // Whole-dollar ticks from $0 to at least $100, even before any spending.
                      ticks={yTicks}
                      domain={[0, yTicks[yTicks.length - 1]]}
                      interval={0}
                      // As wide as the longest label ($2,000), so it is never cut off.
                      width={
                        axisMoney(yTicks[yTicks.length - 1]).length * 7 + 12
                      }
                    />
                    <Tooltip
                      formatter={(value, _name, item) => {
                        const raw = (item.payload as (typeof trend)[number])[
                          item.dataKey === "previousShown"
                            ? "previous"
                            : "current"
                        ];
                        return money(Number(raw ?? value));
                      }}
                      labelFormatter={(day) => `Day ${day}`}
                      contentStyle={{
                        background: "var(--surface)",
                        border: "1px solid var(--line)",
                        borderRadius: 10,
                        color: "var(--text)",
                      }}
                    />
                    <Area
                      type="monotone"
                      dataKey="previousShown"
                      name="Previous period"
                      isAnimationActive={false}
                      stroke="var(--chart-compare)"
                      strokeDasharray="5 5"
                      strokeWidth={2}
                      fill="transparent"
                    />
                    <Area
                      type="monotone"
                      dataKey="currentShown"
                      name="My spend"
                      isAnimationActive={false}
                      stroke={chartColors[0]}
                      strokeWidth={3}
                      fill="url(#spendGradient)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
              <div className="chart-footnote">
                <span>
                  <ShieldCheck size={14} />
                  Calculated from your ledger
                </span>
                <Link to="/reports">
                  Explore your report <ArrowUpRight size={14} />
                </Link>
              </div>
            </Card>
            <Card
              title="Where it went"
              action={
                <Link
                  className="icon-button"
                  aria-label="View spending insights"
                  to="/insights"
                >
                  <ArrowUpRight size={18} />
                </Link>
              }
            >
              <div
                className="donut-wrap"
                role="img"
                aria-label={positive
                  .map((c) => `${c.category}: ${money(c.amountCents)}`)
                  .join(", ")}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={positive}
                      dataKey="amountCents"
                      nameKey="category"
                      isAnimationActive={false}
                      innerRadius={66}
                      outerRadius={84}
                      paddingAngle={4}
                      stroke="none"
                      onClick={(_, index) =>
                        navigate(
                          "/transactions?category=" +
                            encodeURIComponent(positive[index].category),
                        )
                      }
                    >
                      {positive.map((c, i) => (
                        <Cell
                          key={c.category}
                          fill={chartColors[i % chartColors.length]}
                          cursor="pointer"
                        />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v) => money(Number(v))} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="donut-center">
                  <small>My spending</small>
                  <strong>{money(a.personalCents)}</strong>
                </div>
              </div>
              <div className="category-key">
                {positive.slice(0, 4).map((c, i) => (
                  <button
                    key={c.category}
                    onClick={() =>
                      navigate(
                        "/transactions?category=" +
                          encodeURIComponent(c.category),
                      )
                    }
                  >
                    <span>
                      <i style={{ background: chartColors[i] }} />
                      {c.category}
                    </span>
                    <strong>{money(c.amountCents)}</strong>
                    <small>
                      {pieTotal
                        ? Math.round((c.amountCents / pieTotal) * 100)
                        : 0}
                      %
                    </small>
                  </button>
                ))}
                {refunded.map((c) => (
                  <button
                    key={c.category}
                    aria-label={`${c.category}: net refund ${money(c.netRefundCents)}`}
                    onClick={() =>
                      navigate(
                        "/transactions?category=" +
                          encodeURIComponent(c.category),
                      )
                    }
                  >
                    <span>
                      <i style={{ background: "var(--line)" }} />
                      {c.category}
                    </span>
                    <NetRefund cents={c.netRefundCents} />
                  </button>
                ))}
              </div>
            </Card>
          </div>
          <section className="recommendation-section">
            <div className="section-heading">
              <div className="section-heading-icon">
                <Sparkles size={21} />
              </div>
              <div>
                <h2>Still fits this month</h2>
                <p>A few possibilities, grounded in your usual spending.</p>
              </div>
              {a.budgetCents > 0 && (
                <Badge tone="green">
                  {money(a.discretionaryCents)} after reserves
                </Badge>
              )}
            </div>
            {a.recommendations.length ? (
              <div className="recommendation-grid">
                {a.recommendations.slice(0, 3).map((r) => (
                  <button
                    className="recommendation-card"
                    key={r.category}
                    onClick={() => navigate("/insights")}
                  >
                    <CategoryIcon category={r.category} />
                    <div>
                      <h3>
                        {r.count === 1
                          ? "A little room for"
                          : `Room for up to ${r.count}`}{" "}
                        {r.category.toLowerCase()}
                      </h3>
                      <p>Typically {money(r.typicalCents)}</p>
                    </div>
                    <ArrowUpRight size={19} />
                  </button>
                ))}
              </div>
            ) : (
              <div className="quiet-note">
                {a.budgetCents
                  ? "More spending history will make these suggestions more useful."
                  : "Set a monthly budget to see which activities fit your plan."}{" "}
                There’s no need to spend what’s left.
              </div>
            )}
            <p className="recommendation-disclaimer">
              Each possibility uses the same remaining allowance. They are
              alternatives, not a combined spending plan.
            </p>
          </section>
          <div className="overview-bottom">
            <Card
              title="Recent activity"
              action={
                <Link className="text-link" to="/transactions">
                  View all <ArrowRight size={15} />
                </Link>
              }
            >
              <QueryState
                query={recent}
                errorTitle="We couldn’t load recent activity"
              >
                {(page) =>
                  page.rows.length ? (
                    <TransactionList rows={page.rows} compact />
                  ) : (
                    <EmptyState title="No transactions this month">
                      Choose another month or add an expense.
                    </EmptyState>
                  )
                }
              </QueryState>
            </Card>
            <Card title="A plan with breathing room" className="budget-summary">
              {a.budgetCents > 0 ? (
                <>
                  <div className="budget-status">
                    <span>Monthly budget</span>
                    <Badge
                      tone={
                        a.budgetState === "On track"
                          ? "green"
                          : a.budgetState === "Over budget"
                            ? "red"
                            : "amber"
                      }
                    >
                      {a.budgetState}
                    </Badge>
                  </div>
                  <div className="budget-large">
                    {money(a.personalCents)}
                    <span> / {money(a.budgetCents)}</span>
                  </div>
                  <Progress value={a.personalCents} max={a.budgetCents} />
                </>
              ) : (
                <>
                  <div className="budget-status">
                    <span>Monthly budget</span>
                  </div>
                  <div className="budget-large">Set your budget</div>
                  <p className="help-text">
                    {money(a.personalCents)} spent so far. A plan shows how much
                    room is left.
                  </p>
                </>
              )}
              <div className="budget-facts">
                <span>
                  Gross purchases<strong>{money(a.grossPurchasesCents)}</strong>
                </span>
                <span>
                  Refunds<strong>{money(a.grossRefundCents)}</strong>
                </span>
                <span>
                  Statement spend, net of refunds
                  <strong>{money(a.grossCents)}</strong>
                </span>
                {a.grossNetRefundCents > 0 && (
                  // Refunds beyond a category's purchases are not netted into it, so the
                  // excess is listed to make the rows above add up.
                  <span className="net-refund">
                    Net refund<strong>{money(a.grossNetRefundCents)}</strong>
                  </span>
                )}
                <span>
                  Pending activity<strong>{money(a.pendingCents)}</strong>
                </span>
                <span>
                  Expected bills<strong>{money(a.obligationsCents)}</strong>
                </span>
                <span>
                  Essentials reserved
                  <strong>{money(a.essentialReserveCents)}</strong>
                </span>
              </div>
              <Link className="button secondary full" to="/budgets">
                {a.budgetCents > 0
                  ? "Give your budget a look"
                  : "Create a budget"}{" "}
                <ArrowUpRight size={15} />
              </Link>
            </Card>
          </div>
          <div className="data-note">
            <Landmark size={17} />
            <p>
              Your picture is only as complete as your data.{" "}
              {reviewCount
                ? reviewCount === 1
                  ? "1 transaction needs review. "
                  : `${reviewCount} transactions need review. `
                : ""}
              Account connections and statement imports may not include every
              transaction.
            </p>
            <Link to={reviewCount ? "/review" : "/accounts"}>
              {reviewCount ? "Review now" : "View accounts"}{" "}
              <ArrowRight size={14} />
            </Link>
          </div>
        </>
      )}
    </>
  );
}
