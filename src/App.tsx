import { lazy, Suspense, useEffect, useState } from "react";
import {
  NavLink,
  Routes,
  Route,
  useNavigate,
  useLocation,
  Navigate,
} from "react-router-dom";
import {
  LayoutDashboard,
  ArrowLeftRight,
  Landmark,
  Upload,
  Inbox,
  PieChart,
  Sparkles,
  Repeat,
  FileText,
  Settings,
  Search,
  Plus,
  Moon,
  Sun,
  LogOut,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
  Menu,
  Users,
} from "lucide-react";
import { useForm } from "react-hook-form";
import { motion } from "motion/react";
import {
  authClient,
  useData,
  useAction,
  useReviewCount,
  send,
  queryClient,
  type Bootstrap,
} from "./api";
import {
  AppContext,
  Modal,
  Loading,
  ErrorState,
  ErrorBoundary,
} from "./components";
import { localToday, shiftMonth } from "../shared/analytics";
const Overview = lazy(() => import("./overview"));
const Transactions = lazy(() =>
  import("./transactions").then((m) => ({ default: m.Transactions })),
);
const TransactionEditor = lazy(() =>
  import("./transactions").then((m) => ({ default: m.TransactionEditor })),
);
const Accounts = lazy(() => import("./accounts"));
const Imports = lazy(() => import("./imports"));
const Budgets = lazy(() =>
  import("./planning").then((m) => ({ default: m.Budgets })),
);
const Insights = lazy(() =>
  import("./planning").then((m) => ({ default: m.Insights })),
);
const Recurring = lazy(() =>
  import("./planning").then((m) => ({ default: m.Recurring })),
);
const Reports = lazy(() =>
  import("./planning").then((m) => ({ default: m.Reports })),
);
const SettingsPage = lazy(() => import("./settings"));
const Shared = lazy(() =>
  import("./planning").then((m) => ({ default: m.Shared })),
);
const nav = [
  ["/", "Overview", LayoutDashboard],
  ["/transactions", "Transactions", ArrowLeftRight],
  ["/accounts", "Accounts", Landmark],
  ["/import", "Import", Upload],
  ["/review", "Review inbox", Inbox],
  ["/budgets", "Budgets", PieChart],
  ["/insights", "Insights", Sparkles],
  ["/recurring", "Recurring", Repeat],
  ["/shared", "Shared expenses", Users],
  ["/reports", "Reports", FileText],
] as const;
// Pages that don't depend on the selected month or account, so the global pickers are hidden there.
// The Review inbox covers every month and account.
const pagesWithoutPeriod = new Set([
  "/accounts",
  "/import",
  "/review",
  "/settings",
]);
function Logo() {
  return (
    <span className="brand">
      <span className="brand-icon">
        <span />
        <span />
      </span>
      spendlens<span className="brand-dot">.</span>
    </span>
  );
}
function Auth() {
  const [signup, setSignup] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const { register, handleSubmit } = useForm<{
    name: string;
    email: string;
    password: string;
  }>();
  async function submit(values: {
    name: string;
    email: string;
    password: string;
  }) {
    setBusy(true);
    setError("");
    try {
      const result = signup
        ? await authClient.signUp.email(values)
        : await authClient.signIn.email(values);
      if (result.error) setError(result.error.message ?? "Unable to sign in");
    } catch {
      setError(
        "Unable to reach the server. Check your connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="auth-page">
      <div className="auth-story">
        <Logo />
        <div>
          <span className="eyebrow">YOUR MONEY. IN FOCUS.</span>
          <h1>
            A little clarity.
            <br />A lot more
            <br />
            <em>possibility.</em>
          </h1>
          <p>
            See where your money goes, what’s really yours to spend, and what
            still fits into your plans.
          </p>
          <div className="auth-orbit">
            <span className="orbit-label">A clearer month ahead</span>
            <div className="orbit-core">
              <Sparkles size={34} />
            </div>
            <span className="orbit-pill first">Every dollar, understood.</span>
            <span className="orbit-pill second">
              More room for what matters.
            </span>
          </div>
        </div>
        <small>Thoughtful spending starts with understanding.</small>
      </div>
      <div className="auth-form-side">
        <div className="auth-form">
          <span className="eyebrow">WELCOME TO SPENDLENS</span>
          <h2>
            {signup ? "Make room for clarity." : "Good to see you again."}
          </h2>
          <p>
            {signup
              ? "Your financial picture starts here."
              : "Sign in to pick up where you left off."}
          </p>
          <form onSubmit={handleSubmit(submit)}>
            {signup && (
              <label>
                Your name
                <input autoComplete="name" required {...register("name")} />
              </label>
            )}
            <label>
              Email address
              <input
                type="email"
                autoComplete="email"
                required
                {...register("email")}
              />
            </label>
            <label>
              Password
              <input
                type="password"
                aria-label="Password"
                autoComplete={signup ? "new-password" : "current-password"}
                minLength={12}
                maxLength={128}
                required
                {...register("password")}
              />
              {signup && <small>At least 12 characters.</small>}
            </label>
            {error && (
              <div role="alert" className="inline-error">
                {error}
              </div>
            )}
            <button className="button full" disabled={busy}>
              {busy
                ? "One moment…"
                : signup
                  ? "Create your account"
                  : "Sign in"}
              <ArrowUpRight size={17} />
            </button>
          </form>
          <p className="auth-toggle">
            {signup ? "Already have an account?" : "New to SpendLens?"}{" "}
            <button
              className="text-button"
              onClick={() => {
                setSignup(!signup);
                setError("");
              }}
            >
              {signup ? "Sign in" : "Create an account"}
            </button>
          </p>
          <div className="privacy-note">
            <Landmark size={17} />
            <span>
              Your bank credentials stay with your bank.
              <br />
              Your financial picture belongs to you.
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
function Command({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const navigate = useNavigate();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Find your way"
      description="Search transactions or jump to a page."
    >
      <div className="modal-body">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            navigate("/transactions?search=" + encodeURIComponent(search));
            onClose();
          }}
        >
          <div className="search-field">
            <Search size={19} />
            <input
              autoFocus
              aria-label="Search transactions"
              placeholder="Merchant, date, amount, notes, or tags…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-describedby={search.trim() ? "command-hint" : undefined}
            />
          </div>
          {search.trim() && (
            <p id="command-hint" className="command-hint">
              Press <kbd>Enter</kbd> to search transactions for “{search.trim()}
              ”
            </p>
          )}
        </form>
        <div className="command-links">
          {nav
            .filter(([, label]) =>
              label.toLowerCase().includes(search.toLowerCase()),
            )
            .map(([path, label, Icon]) => (
              <button
                key={path}
                onClick={() => {
                  navigate(path);
                  onClose();
                }}
              >
                <Icon size={18} />
                {label}
                <ArrowUpRight size={15} />
              </button>
            ))}
        </div>
      </div>
    </Modal>
  );
}
export default function App() {
  const { data: session, isPending } = authClient.useSession();
  // Signed-out visitors see only the sign-in page, so nothing is asked of the API until then.
  const bootstrap = useData<Bootstrap>("/bootstrap", !!session);
  const [month, setMonth] = useState(localToday().slice(0, 7)),
    [account, setAccount] = useState(""),
    [includePending, setIncludePending] = useState(false),
    [transaction, setTransaction] = useState<string | null>(null),
    [adding, setAdding] = useState(false),
    [command, setCommand] = useState(false),
    [mobile, setMobile] = useState(false),
    [dark, setDark] = useState(
      () => localStorage.getItem("spendlens-theme") === "dark",
    );
  const location = useLocation(),
    navigate = useNavigate(),
    reviewCount = useReviewCount(!!session) ?? 0,
    showPeriod = !pagesWithoutPeriod.has(location.pathname);
  const seed = useAction(() => send("/demo"), "Your demo ledger is ready");
  const onboarding = useAction(
    () => send("/preferences", { onboarded: true }, "PATCH"),
    "",
  );
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("spendlens-theme", dark ? "dark" : "light");
  }, [dark]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setCommand((x) => !x);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  useEffect(() => {
    if (session) void queryClient.invalidateQueries();
  }, [session]);
  if (isPending)
    return (
      <main className="boot-state">
        <Loading />
      </main>
    );
  if (!session) return <Auth />;
  if (bootstrap.isPending)
    return (
      <main className="boot-state">
        <Loading />
      </main>
    );
  if (bootstrap.error)
    return (
      <main className="boot-state">
        <ErrorState
          error={bootstrap.error}
          title="We couldn’t open your workspace"
          retry={() => void bootstrap.refetch()}
        />
      </main>
    );
  if (!bootstrap.data) return null;
  const data = bootstrap.data,
    monthLabel = new Date(month + "-01T12:00:00Z").toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
    }),
    currentPage = nav.find(([p]) => p === location.pathname)?.[1] ?? "Settings";
  return (
    <AppContext.Provider
      value={{
        month,
        setMonth,
        account,
        setAccount,
        includePending,
        setIncludePending,
        bootstrap: data,
        openTransaction: setTransaction,
        openAdd: () => setAdding(true),
      }}
    >
      <div className="app-shell">
        <a className="skip-link" href="#main-content">
          Skip to content
        </a>
        <aside className={"sidebar " + (mobile ? "mobile-open" : "")}>
          <NavLink to="/" className="logo-link" aria-label="SpendLens home">
            <Logo />
          </NavLink>
          <span className="nav-label">YOUR WORKSPACE</span>
          <nav aria-label="Main navigation">
            {nav.map(([path, label, Icon], i) => (
              <NavLink
                key={path}
                to={path}
                end={path === "/"}
                onClick={() => setMobile(false)}
                className={i === 5 ? "nav-divider" : ""}
                aria-describedby={
                  path === "/review" && reviewCount > 0
                    ? "review-count"
                    : undefined
                }
              >
                <Icon size={19} />
                <span>{label}</span>
                {path === "/review" && reviewCount > 0 && (
                  <span className="nav-dot" aria-hidden="true" />
                )}
              </NavLink>
            ))}
          </nav>
          {/* Outside the link so the link's name stays "Review inbox"; read as its description. */}
          {reviewCount > 0 && (
            <span id="review-count" className="sr-only">
              {reviewCount} to review
            </span>
          )}
          <div className="sidebar-footer">
            <div className="sidebar-tip">
              <span className="tip-icon">
                <Sparkles size={18} />
              </span>
              <strong>A little more perspective.</strong>
              <p>Your next money insight is waiting.</p>
              <NavLink to="/insights">
                Take a look <ArrowUpRight size={15} />
              </NavLink>
            </div>
            <NavLink to="/settings" className="settings-link">
              <Settings size={18} />
              Settings
            </NavLink>
            <div className="profile">
              <span className="avatar">
                {session.user.name.slice(0, 2).toUpperCase()}
              </span>
              <div>
                <strong>{session.user.name}</strong>
                <small>Personal workspace</small>
              </div>
              <button
                className="icon-button"
                title="Sign out"
                onClick={async () => {
                  await authClient.signOut();
                  queryClient.clear();
                }}
              >
                <LogOut size={17} />
              </button>
            </div>
          </div>
        </aside>
        {mobile && (
          <button
            className="sidebar-scrim"
            aria-label="Close navigation"
            onClick={() => setMobile(false)}
          />
        )}
        <div className="workspace">
          <header className="topbar">
            <div className="breadcrumb">
              <button
                className="icon-button mobile-menu"
                aria-label="Open navigation"
                onClick={() => setMobile(true)}
              >
                <Menu size={20} />
              </button>
              <span>Workspace</span>
              <ChevronRight size={13} />
              <strong>{currentPage}</strong>
            </div>
            <div className="topbar-actions">
              <button
                className="search-trigger"
                onClick={() => setCommand(true)}
              >
                <Search size={16} />
                <span>Search anything</span>
                <kbd>⌘ K</kbd>
              </button>
              <button
                className="icon-button"
                aria-label={
                  dark ? "Switch to light mode" : "Switch to dark mode"
                }
                onClick={() => setDark(!dark)}
              >
                {dark ? <Sun size={19} /> : <Moon size={19} />}
              </button>
              <button className="button small" onClick={() => setAdding(true)}>
                <Plus size={16} />
                <span>Add expense</span>
              </button>
            </div>
          </header>
          <main id="main-content" tabIndex={-1}>
            <div
              className={
                "period-bar" + (showPeriod ? "" : " no-period-controls")
              }
            >
              <span className="period-greeting">
                {new Date().getHours() < 12
                  ? "Good morning"
                  : new Date().getHours() < 18
                    ? "Good afternoon"
                    : "Good evening"}
                , {session.user.name.split(" ")[0]}{" "}
                <span className="greeting-dot">✳</span>
              </span>
              {showPeriod && (
                <div className="period-controls">
                  <select
                    aria-label="Filter by account"
                    value={account}
                    onChange={(e) => setAccount(e.target.value)}
                  >
                    <option value="">All accounts</option>
                    {data.accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                  <div className="month-control">
                    <button
                      aria-label="Previous month"
                      onClick={() => setMonth(shiftMonth(month, -1))}
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <label className="month-picker">
                      <span>{monthLabel}</span>
                      <input
                        aria-label="Month"
                        type="month"
                        value={month}
                        onChange={(e) => {
                          if (e.target.value) setMonth(e.target.value);
                        }}
                      />
                    </label>
                    <button
                      aria-label="Next month"
                      disabled={month >= localToday().slice(0, 7)}
                      onClick={() => setMonth(shiftMonth(month, 1))}
                    >
                      <ChevronRight size={16} />
                    </button>
                  </div>
                </div>
              )}
            </div>
            {!data.preferences.onboarded && (
              <section className="onboarding">
                <div>
                  <span className="eyebrow">LET’S GET YOUR WHOLE PICTURE</span>
                  <h2>Welcome to your calmer financial life.</h2>
                  <p>
                    Connect an account for automatic updates, or start with a
                    statement. Your currency is USD.
                  </p>
                </div>
                <div className="onboarding-actions">
                  <button
                    className="button"
                    onClick={() => {
                      onboarding.mutate();
                      navigate("/accounts");
                    }}
                  >
                    Connect an account <ArrowUpRight size={16} />
                  </button>
                  <button
                    className="button secondary"
                    onClick={() => {
                      onboarding.mutate();
                      navigate("/import");
                    }}
                  >
                    Import a statement
                  </button>
                  {data.demoEnabled && (
                    <button
                      className="text-button"
                      disabled={seed.isPending}
                      onClick={() => seed.mutate()}
                    >
                      {seed.isPending
                        ? "Creating demo ledger…"
                        : "Explore with demo data"}
                    </button>
                  )}
                </div>
              </section>
            )}
            <motion.div
              key={location.pathname}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.2 }}
            >
              <ErrorBoundary>
                <Suspense fallback={<Loading />}>
                  <Routes>
                    <Route path="/" element={<Overview />} />
                    <Route path="/transactions" element={<Transactions />} />
                    <Route path="/review" element={<Transactions review />} />
                    <Route path="/accounts" element={<Accounts />} />
                    <Route path="/import" element={<Imports />} />
                    <Route path="/budgets" element={<Budgets />} />
                    <Route path="/insights" element={<Insights />} />
                    <Route path="/recurring" element={<Recurring />} />
                    <Route path="/shared" element={<Shared />} />
                    <Route path="/reports" element={<Reports />} />
                    <Route path="/settings" element={<SettingsPage />} />
                    <Route path="*" element={<Navigate to="/" replace />} />
                  </Routes>
                </Suspense>
              </ErrorBoundary>
            </motion.div>
            <footer className="page-footer">
              <span>Made for a clearer relationship with money.</span>
              <span>
                SpendLens <span className="tiny-dot" /> Your personal ledger
              </span>
            </footer>
          </main>
        </div>
        <nav className="bottom-nav" aria-label="Mobile navigation">
          <NavLink to="/" end>
            <LayoutDashboard size={20} />
            Overview
          </NavLink>
          <NavLink to="/transactions">
            <ArrowLeftRight size={20} />
            Activity
          </NavLink>
          <button onClick={() => setAdding(true)}>
            <Plus size={22} />
            Add
          </button>
          <NavLink to="/insights">
            <Sparkles size={20} />
            Insights
          </NavLink>
          <button onClick={() => setMobile(true)}>
            <Menu size={20} />
            More
          </button>
        </nav>
      </div>
      <Command open={command} onClose={() => setCommand(false)} />
      {(transaction || adding) && (
        <Suspense fallback={null}>
          <TransactionEditor
            id={transaction}
            onClose={() => {
              setTransaction(null);
              setAdding(false);
            }}
          />
        </Suspense>
      )}
    </AppContext.Provider>
  );
}
