import {
  createContext,
  useContext,
  useRef,
  type ReactNode,
  Component,
  type ErrorInfo,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import {
  X,
  ArrowUpRight,
  ArrowDownRight,
  SearchX,
  RotateCw,
  AlertCircle,
  Wallet,
  ShoppingBasket,
  Utensils,
  House,
  Film,
  Coffee,
  ShoppingBag,
  Zap,
  CircleHelp,
  Banknote,
  ArrowLeftRight,
  Percent,
  Fish,
  Sandwich,
  Truck,
  Cookie,
  Briefcase,
  Fuel,
  CircleParking,
  Milestone,
  CarTaxiFront,
  TrainFront,
  Wrench,
  ShieldCheck,
  Flame,
  Droplet,
  Wifi,
  Smartphone,
  SprayCan,
  Ticket,
  Gamepad2,
  Tv,
  TreePine,
  Shirt,
  Laptop,
  Backpack,
  Sofa,
  Dumbbell,
  Pill,
  Stethoscope,
  Smile,
  Scissors,
  Plane,
  Shield,
  Repeat,
  GraduationCap,
  Gift,
  HeartHandshake,
  Shapes,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { money } from "../shared/money";
import {
  nonSpendingCategories,
  spendingCategories,
  type categories,
} from "../shared/types";
import type { Bootstrap } from "./api";
export interface AppState {
  month: string;
  setMonth: (v: string) => void;
  account: string;
  setAccount: (v: string) => void;
  includePending: boolean;
  setIncludePending: (v: boolean) => void;
  bootstrap: Bootstrap;
  openTransaction: (id: string | null) => void;
  openAdd: () => void;
}
export const AppContext = createContext<AppState | null>(null);
export function useApp() {
  const value = useContext(AppContext);
  if (!value) throw new Error("App context missing");
  return value;
}
export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  wide = false,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  wide?: boolean;
}) {
  // Our dialogs open from plain buttons, not Dialog.Trigger, so Radix has nothing to return focus
  // to on close. Remember what was focused when the dialog opened and go back to it.
  const opener = useRef<HTMLElement | null>(null);
  return (
    <Dialog.Root
      open={open}
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="modal-overlay" />
        <Dialog.Content
          className={"modal " + (wide ? "wide" : "")}
          onOpenAutoFocus={() => {
            const active = document.activeElement;
            opener.current =
              active instanceof HTMLElement && active !== document.body
                ? active
                : null;
          }}
          onCloseAutoFocus={(e) => {
            const target = opener.current;
            opener.current = null;
            if (target?.isConnected) {
              e.preventDefault();
              target.focus();
            }
          }}
        >
          <div className="modal-header">
            <div>
              <Dialog.Title>{title}</Dialog.Title>
              <Dialog.Description>
                {description ?? "Make changes and save when you are ready."}
              </Dialog.Description>
            </div>
            <Dialog.Close className="icon-button" aria-label="Close dialog">
              <X size={20} />
            </Dialog.Close>
          </div>
          {children}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
export function Confirm({
  open,
  onClose,
  onConfirm,
  title,
  children,
  busy = false,
  action = "Confirm",
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  children: ReactNode;
  busy?: boolean;
  action?: string;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      <div className="modal-body">
        {children}
        <div className="form-actions">
          <button className="button secondary" onClick={onClose}>
            Cancel
          </button>
          <button className="button danger" disabled={busy} onClick={onConfirm}>
            {action}
          </button>
        </div>
      </div>
    </Modal>
  );
}
export function PageTitle({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <span className="eyebrow">{eyebrow}</span>}
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </div>
  );
}
export function Card({
  children,
  className = "",
  title,
  action,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
  action?: ReactNode;
}) {
  return (
    <section className={"card " + className}>
      {title && (
        <div className="card-heading">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
export function Metric({
  label,
  value,
  detail,
  change,
  featured = false,
  icon: Icon = Wallet,
  note,
}: {
  label: string;
  value: string;
  detail?: string;
  change?: number | null;
  featured?: boolean;
  icon?: LucideIcon;
  /** A quiet extra line under the detail, such as a net refund. */
  note?: ReactNode;
}) {
  return (
    <div className={"metric " + (featured ? "featured" : "")}>
      <div className="metric-label">
        {label}
        <Icon size={17} />
      </div>
      <strong>{value}</strong>
      <div className="metric-detail">
        {change !== undefined && change !== null ? (
          <span className={"change " + (change <= 0 ? "good" : "bad")}>
            {change <= 0 ? (
              <ArrowDownRight size={14} aria-hidden="true" />
            ) : (
              <ArrowUpRight size={14} aria-hidden="true" />
            )}{" "}
            {signedPercent(change)}
          </span>
        ) : null}
        {detail}
      </div>
      {note}
    </div>
  );
}
/**
 * How an amount compares with the same days last month. The server leaves `changeBps` null
 * when last month's base is too small for a fair percentage; the amount is still shown then,
 * and "Not enough history" is kept for when there was nothing last month at all.
 */
export function comparedWithLastMonth(
  changeBps: number | null,
  previousCents: number,
) {
  if (changeBps !== null) return `${signedPercent(changeBps)} vs previous`;
  return previousCents > 0
    ? `vs ${money(previousCents)} same days last month`
    : "Not enough history to compare";
}
/**
 * A change in basis points as a signed percent with one decimal and a true minus sign
 * (U+2212): "+4.2%", "−21.5%", "0.0%". The same rule `money` follows for negatives.
 */
export const signedPercent = (bps: number) => {
  const shown = (Math.abs(bps) / 100).toFixed(1);
  if (shown === "0.0") return "0.0%";
  return (bps < 0 ? "\u2212" : "+") + shown + "%";
};
/** A count with its noun in the right number: "1 purchase", "3 purchases". */
export const countOf = (n: number, one: string, many = one + "s") =>
  `${n} ${n === 1 ? one : many}`;
/**
 * Refunds beyond what was spent (spending floors at $0, so the excess is reported beside it),
 * in the money-in style. Nothing when there is none.
 */
export function NetRefund({
  cents,
  children = "Net refund",
}: {
  cents: number;
  children?: ReactNode;
}) {
  if (cents <= 0) return null;
  return (
    <span className="net-refund">
      {children} {money(cents)}
    </span>
  );
}
/**
 * Tooltip for money bars: each series in dollars, and the period's net refund when refunds
 * exceeded spending, so a $0 bar explains itself.
 */
export function MoneyBarTooltip({
  active,
  payload,
  label,
  formatLabel = String,
}: {
  active?: boolean;
  payload?: readonly {
    name?: string | number;
    value?: unknown;
    color?: string;
    payload?: { netRefundCents?: number };
  }[];
  label?: string | number;
  formatLabel?: (label: string) => string;
}) {
  if (!active || !payload?.length) return null;
  const netRefund = payload[0].payload?.netRefundCents ?? 0;
  return (
    <div className="chart-tooltip">
      <strong>{formatLabel(String(label))}</strong>
      {payload.map((p) => (
        <span key={String(p.name)}>
          <i style={{ background: p.color }} />
          {p.name}: {money(Number(p.value))}
        </span>
      ))}
      <NetRefund cents={netRefund} />
    </div>
  );
}
/** The categorical chart palette, as theme tokens from styles.css. */
export const chartColors = [1, 2, 3, 4, 5, 6, 7].map(
  (n) => `var(--chart-${n})`,
);
/** Axis tick text for every chart: muted, and never below the 12px type floor. */
export const chartTick = { fill: "var(--muted)", fontSize: 12 };
/** Chart axis money: whole dollars with a real minus sign before the $ ("−$130", not "$-130"). */
export const axisMoney = (cents: number) =>
  (cents < 0 ? "−" : "") +
  "$" +
  Math.abs(Number(cents) / 100).toLocaleString("en-US");
/**
 * Money in as few characters as it reads well, for tight spaces such as a calendar cell:
 * 50¢, $300, $1.2k, $3.4M. Always shown with the full amount in an accessible label.
 */
export const compactMoney = (cents: number) => {
  const sign = cents < 0 ? "\u2212" : "",
    abs = Math.abs(cents);
  if (abs < 100) return `${sign}${abs}¢`;
  const dollars = abs / 100;
  if (dollars < 1000) return `${sign}$${Math.round(dollars)}`;
  const [value, unit] =
    dollars < 1e6 ? [dollars / 1e3, "k"] : [dollars / 1e6, "M"];
  // One decimal below 100 ($1.2k), none above ($120k); a trailing .0 is dropped.
  const shown = value < 100 ? Number(value.toFixed(1)) : Math.round(value);
  return `${sign}$${shown}${unit}`;
};
/**
 * Y-axis ticks for a money chart, in cents: whole dollars at a round step (1, 2, 2.5 or 5 times a
 * power of ten), from $0 to at least `floorCents`. A chart of nothing yet still reads $0 to $100
 * instead of $0.00 to $0.04.
 */
export function moneyTicks(maxCents: number, floorCents = 10000): number[] {
  const top = Math.max(maxCents, floorCents) / 100,
    raw = top / 4,
    magnitude = 10 ** Math.floor(Math.log10(raw)),
    step = [1, 2, 2.5, 5, 10]
      .map((m) => m * magnitude)
      .find((s) => s >= raw && Number.isInteger(s))!;
  return Array.from(
    { length: Math.ceil(top / step) + 1 },
    (_, i) => i * step * 100,
  );
}
export type BudgetStatus = {
  key: "within" | "at" | "over";
  label: string;
  tone: "green" | "amber" | "red";
};
/** How each classification source is named to people, everywhere in the app. */
export const sourceLabels: Record<string, string> = {
  user: "Your choice",
  rule: "Your learned rule",
  bank: "Bank category",
  keyword: "SpendLens keywords",
  embedding: "AI (similar merchants)",
  ai: "AI suggestion",
  // Rows no classifier was sure of. Not "needs review": that names the Review inbox count.
  review: "Left for you to categorize",
  type: "Transaction type",
};
/** Where spending stands against a limit: within it, exactly at it ($0 left), or over it. */
export function budgetStatus(spent: number, max: number): BudgetStatus {
  if (spent > max) return { key: "over", label: "Over budget", tone: "red" };
  if (max > 0 && spent === max)
    return { key: "at", label: "At limit", tone: "amber" };
  return { key: "within", label: "Within plan", tone: "green" };
}
export function Progress({
  value,
  max,
  label,
  limit = true,
}: {
  value: number;
  max: number;
  label?: string;
  /** False when max is a scale, not a limit (for example the busiest day), so no at-limit or over tones. */
  limit?: boolean;
}) {
  return (
    <div
      className="progress"
      role="progressbar"
      aria-label={label ?? "Budget used"}
      aria-valuemin={0}
      aria-valuemax={max || 1}
      aria-valuenow={Math.min(Math.max(value, 0), max || 1)}
    >
      <div
        className={limit ? budgetStatus(value, max).key : undefined}
        style={{
          width: `${max ? Math.max(0, Math.min(100, (value / max) * 100)) : 0}%`,
        }}
      />
    </div>
  );
}
/**
 * The one empty state: an icon, a short title, an optional explanation and an optional action.
 * Use it wherever a list, chart or section has nothing to show yet.
 */
export function EmptyState({
  title,
  children,
  action,
  icon: Icon = SearchX,
}: {
  title: string;
  children?: ReactNode;
  action?: ReactNode;
  icon?: LucideIcon;
}) {
  return (
    <div className="empty">
      <div className="empty-icon" aria-hidden="true">
        <Icon size={24} />
      </div>
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
/**
 * The one loading state: skeleton blocks shaped like the content on the way, announced once to
 * screen readers. `page` stands in for a whole screen, `section` for a list inside a card.
 */
export function LoadingState({
  label = "Loading…",
  variant = "section",
  rows = 3,
}: {
  label?: string;
  variant?: "page" | "section";
  rows?: number;
}) {
  return (
    <div
      className={"loading-state " + variant}
      role="status"
      aria-live="polite"
    >
      <span className="sr-only">{label}</span>
      {variant === "page" && (
        <div className="skeleton-cards" aria-hidden="true">
          {[0, 1, 2, 3].map((i) => (
            <div className="skeleton-card" key={i}>
              <span className="skeleton line short" />
              <span className="skeleton line figure" />
              <span className="skeleton line" />
            </div>
          ))}
        </div>
      )}
      <div className="skeleton-rows" aria-hidden="true">
        {Array.from({ length: rows }, (_, i) => (
          <div className="skeleton-row" key={i}>
            <span className="skeleton dot" />
            <span className="skeleton line" />
            <span className="skeleton line short" />
          </div>
        ))}
      </div>
    </div>
  );
}
/** Full-screen loading, for app start and lazy screens. */
export function Loading() {
  return <LoadingState variant="page" label="Loading SpendLens…" rows={4} />;
}
/** The one error state: what failed, the reason, and a way to try again. */
export function ErrorState({
  error,
  retry,
  title = "We couldn’t load this view",
  children,
}: {
  error: Error;
  retry?: () => void;
  title?: string;
  /** More about the failure under the message, such as a list of problems found. */
  children?: ReactNode;
}) {
  return (
    <div className="error-state" role="alert">
      <div className="empty-icon error" aria-hidden="true">
        <AlertCircle size={24} />
      </div>
      <h3>{title}</h3>
      <p>{error.message || "Something went wrong. Please try again."}</p>
      {children}
      {retry && (
        <button className="button secondary" onClick={retry}>
          <RotateCw size={16} />
          Try again
        </button>
      )}
    </div>
  );
}
/**
 * Renders a query's loading and error states the same way everywhere, and its data once it
 * arrives. Errors offer a retry that refetches only this query.
 */
export function QueryState<T>({
  query,
  children,
  loading,
  errorTitle,
}: {
  query: {
    data: T | undefined;
    error: Error | null;
    isPending: boolean;
    refetch: () => unknown;
  };
  children: (data: T) => ReactNode;
  loading?: ReactNode;
  errorTitle?: string;
}) {
  if (query.error)
    return (
      <ErrorState
        error={query.error}
        title={errorTitle}
        retry={() => void query.refetch()}
      />
    );
  if (query.isPending || query.data === undefined)
    return <>{loading ?? <LoadingState />}</>;
  return <>{children(query.data)}</>;
}
export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: "neutral" | "green" | "amber" | "red";
}) {
  return <span className={"badge " + tone}>{children}</span>;
}
/** One icon per category (every entry in shared/types `categories`); unknown names get "?". */
type Category = (typeof categories)[number];
const categoryIcons: Record<Category, LucideIcon> = {
  Groceries: ShoppingBasket,
  "Meat & Seafood": Fish,
  Restaurants: Utensils,
  "Fast Food": Sandwich,
  Coffee: Coffee,
  Delivery: Truck,
  Snacks: Cookie,
  "Work Food": Briefcase,
  Gas: Fuel,
  Parking: CircleParking,
  Tolls: Milestone,
  "Ride Share": CarTaxiFront,
  "Public Transit": TrainFront,
  "Vehicle Maintenance": Wrench,
  "Vehicle Insurance": ShieldCheck,
  Rent: House,
  Electricity: Zap,
  "Gas Utility": Flame,
  Water: Droplet,
  Internet: Wifi,
  Phone: Smartphone,
  "Home Supplies": SprayCan,
  Movies: Film,
  Events: Ticket,
  Gaming: Gamepad2,
  Streaming: Tv,
  Recreation: TreePine,
  Amazon: ShoppingBag,
  Clothing: Shirt,
  Electronics: Laptop,
  "Personal Items": Backpack,
  Household: Sofa,
  Gym: Dumbbell,
  Pharmacy: Pill,
  Medical: Stethoscope,
  Dental: Smile,
  "Personal Care": Scissors,
  Travel: Plane,
  Insurance: Shield,
  Subscriptions: Repeat,
  Education: GraduationCap,
  "Fees & Interest": Percent,
  Gifts: Gift,
  Charity: HeartHandshake,
  Income: Banknote,
  Transfers: ArrowLeftRight,
  Other: Shapes,
};
export const categoryIcon = (category: string): LucideIcon =>
  categoryIcons[category as Category] ?? CircleHelp;
/**
 * Every category as <option>s: spending first, then Income and Transfers in their own group,
 * since they are never spending. For pickers that may file any row (filters, edits, rules).
 */
export function CategoryOptions() {
  return (
    <>
      {spendingCategories.map((c) => (
        <option key={c}>{c}</option>
      ))}
      <optgroup label="Money in & transfers">
        {nonSpendingCategories.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </optgroup>
    </>
  );
}
export function CategoryIcon({ category }: { category: string }) {
  const Icon = categoryIcon(category);
  return (
    <span className={"category-icon tone-" + (category.length % 5)}>
      <Icon size={19} />
    </span>
  );
}
export function Amount({ value }: { value: number }) {
  return <span className="amount">{money(value)}</span>;
}
export class ErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(_error: Error, _info: ErrorInfo) {
    /* Error details may contain financial data; do not emit them to telemetry. */
  }
  render() {
    return this.state.error ? (
      <ErrorState
        error={this.state.error}
        retry={() => {
          this.setState({ error: null });
          window.location.reload();
        }}
      />
    ) : (
      this.props.children
    );
  }
}
