import { useState } from "react";
import { Link } from "react-router-dom";
import {
  Download,
  ShieldCheck,
  ArrowRight,
  Trash2,
  Sparkles,
} from "lucide-react";
import {
  useApp,
  PageTitle,
  Card,
  Badge,
  Confirm,
  EmptyState,
  QueryState,
  CategoryOptions,
  sourceLabels,
} from "./components";
import { useAction, useData, send } from "./api";
import { RestoreBackup } from "./restore";
import type { Rule } from "../shared/types";
/** A rule as /rules lists it: an identity rule also names the merchant it follows. */
type ListedRule = Rule & { merchantName?: string | null };
interface Diagnostics {
  environment: string;
  aiEnabled: boolean;
  aiUsage: { operation: string; count: number; success: boolean }[];
  classification: { source: string; count: number }[];
  audit: { id: string; action: string; createdAt: string; entityId: string }[];
}
/** Audit actions as people would say them; unknown ones fall back to humanize(). */
const auditLabels: Record<string, string> = {
  "account.disconnected": "Account disconnected",
  "budget.updated": "Budget updated",
  "budget.deleted": "Budget removed",
  "classification.suggested": "Category suggested",
  "duplicate.merged": "Duplicate merged",
  "import.committed": "Statement imported",
  "import.deleted": "Import deleted",
  "participant.removed": "Shared expense person removed",
  "plaid.synced": "Bank synced",
  "refund.linked": "Refund linked to its purchase",
  "rule.applied": "Merchant rule applied",
  "transaction.edited": "Transaction edited",
};
/** "refund.linked" or "needs_review" -> "Refund linked", "Needs review". */
const humanize = (key: string) => {
  const words = key.replace(/[._]/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};
const environmentLabel = (env: string) =>
  env === "production"
    ? "Live"
    : env === "sandbox"
      ? "Test mode"
      : humanize(env || "Not set up");
export default function SettingsPage() {
  const { bootstrap } = useApp(),
    rules = useData<ListedRule[]>("/rules"),
    diagnostics = useData<Diagnostics>("/diagnostics"),
    [deleting, setDeleting] = useState<string | null>(null),
    connected = bootstrap.items.filter(
      (i) => i.status !== "disconnected",
    ).length,
    // Banks to reconnect, matching the Accounts badges: connections in error, plus bank accounts
    // with no connection behind them (e.g. restored from a backup), counted once per bank.
    reconnect =
      bootstrap.items.filter((i) => ["reconnect", "error"].includes(i.status))
        .length +
      new Set(
        bootstrap.accounts
          .filter(
            (a) =>
              a.source === "plaid" &&
              !bootstrap.items.some((i) => i.id === a.plaidItemId),
          )
          .map((a) => a.institution),
      ).size;
  const preference = useAction((data: unknown) =>
    send("/preferences", data, "PATCH"),
  );
  const update = useAction(
    (data: { id: string; category?: string; active?: boolean }) =>
      send(
        "/rules/" + data.id,
        { category: data.category, active: data.active },
        "PATCH",
      ),
  );
  const remove = useAction(
    () => send("/rules/" + deleting, {}, "DELETE"),
    "Rule removed",
  );
  return (
    <>
      <PageTitle
        eyebrow="MAKE IT YOURS"
        title="A little fine-tuning."
        description="Your preferences, learned rules, and a transparent view of how your workspace is running."
      />
      <div className="two-columns">
        <Card title="Your preferences">
          <div className="setting-row">
            <div>
              <strong>Week starts on</strong>
              <p>Used in weekly spending reports.</p>
            </div>
            <select
              aria-label="Week starts on"
              value={bootstrap.preferences.weekStart}
              onChange={(e) =>
                preference.mutate({ weekStart: Number(e.target.value) })
              }
            >
              <option value={1}>Monday</option>
              <option value={0}>Sunday</option>
            </select>
          </div>
          <div className="setting-row">
            <div>
              <strong>No-spend days</strong>
              <p>
                Exclude fixed and recurring bill categories from this count.
              </p>
            </div>
            <input
              aria-label="Exclude fixed bills from no-spend days"
              type="checkbox"
              checked={bootstrap.preferences.excludeFixedNoSpend}
              onChange={(e) =>
                preference.mutate({ excludeFixedNoSpend: e.target.checked })
              }
            />
          </div>
          <div className="setting-row">
            <div>
              <strong>Currency</strong>
              <p>A single currency keeps the ledger exact.</p>
            </div>
            <Badge>USD</Badge>
          </div>
        </Card>
        <Card title="Your data belongs to you">
          <div className="export-card">
            <ShieldCheck size={27} />
            <h3>A copy, whenever you need it.</h3>
            <p>
              Download your transactions as a spreadsheet, or a full backup with
              sources, splits, budgets, rules, and people. A full backup can be
              restored here later.
            </p>
            <div className="button-group">
              <a href="/api/export?format=json" className="button">
                <Download size={16} />
                Full backup (JSON)
              </a>
              <a href="/api/export?format=csv" className="button secondary">
                <Download size={16} />
                Transactions (CSV)
              </a>
              <RestoreBackup />
            </div>
          </div>
        </Card>
      </div>
      <Card title="The things your ledger has learned">
        <p className="help-text">
          Merchant rules apply before automatic classification. Your explicit
          corrections take priority.
        </p>
        <QueryState query={rules} errorTitle="We couldn’t load your rules">
          {(list) =>
            list.length ? (
              <div className="rules-list">
                {list.map((r) => (
                  <div key={r.id}>
                    <div>
                      <strong>{r.merchantName || r.merchant}</strong>
                      <small>
                        {r.merchantEntityId
                          ? `All names for this merchant, and imports matching “${r.pattern}”`
                          : `Matches “${r.pattern}”`}
                      </small>
                    </div>
                    <select
                      aria-label={
                        "Category for " + (r.merchantName || r.merchant)
                      }
                      value={r.category}
                      onChange={(e) =>
                        update.mutate({ id: r.id, category: e.target.value })
                      }
                    >
                      <CategoryOptions />
                    </select>
                    <label className="checkbox-label">
                      <input
                        type="checkbox"
                        checked={r.active}
                        onChange={(e) =>
                          update.mutate({ id: r.id, active: e.target.checked })
                        }
                      />
                      Active
                    </label>
                    <button
                      className="icon-button"
                      aria-label={
                        "Delete rule for " + (r.merchantName || r.merchant)
                      }
                      onClick={() => setDeleting(r.id)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState
                title="Your preferences make this smarter"
                icon={Sparkles}
              >
                Choose “Always use this category” when reviewing a transaction
                to teach your ledger.
              </EmptyState>
            )
          }
        </QueryState>
      </Card>
      <Card
        title="Connections and automation"
        action={
          <Link className="text-link" to="/accounts">
            Manage accounts <ArrowRight size={15} />
          </Link>
        }
      >
        <div className="diagnostics-grid">
          <div>
            <span>Bank connections</span>
            <strong>{environmentLabel(bootstrap.plaidEnvironment)}</strong>
          </div>
          <div>
            <span>Connected banks</span>
            <strong>{connected}</strong>
          </div>
          <div>
            <span>Need reconnecting</span>
            <strong>{reconnect}</strong>
          </div>
          <div>
            <span>Accounts</span>
            <strong>{bootstrap.accounts.length}</strong>
          </div>
          <div>
            <span>AI categorization</span>
            <strong>{bootstrap.aiEnabled ? "On" : "Off"}</strong>
          </div>
          <div>
            <span>AI requests today</span>
            <strong>
              {diagnostics.data?.aiUsage.reduce((n, u) => n + u.count, 0) ?? 0}
            </strong>
          </div>
        </div>
        {!!diagnostics.data?.classification.length && (
          <div className="classification-summary">
            <h3>How your transactions were categorized</h3>
            <div className="classification-stats">
              {diagnostics.data.classification.map((c) => (
                <Badge key={c.source}>
                  {(sourceLabels[c.source] ?? humanize(c.source)) +
                    " · " +
                    c.count}
                </Badge>
              ))}
              {diagnostics.data.aiUsage.map((u) => (
                <Badge
                  key={u.operation + u.success}
                  tone={u.success ? "neutral" : "amber"}
                >
                  {`AI ${u.operation} · ${u.count} ${u.success ? "succeeded" : "failed"}`}
                </Badge>
              ))}
            </div>
          </div>
        )}
        <p className="help-text">
          When AI is off or unavailable, bank syncing, imports, review, budgets
          and calculations all keep working.
        </p>
      </Card>
      <Card title="Recent account activity">
        <QueryState
          query={diagnostics}
          errorTitle="We couldn’t load recent activity"
        >
          {(d) =>
            d.audit.length ? (
              <div className="audit-list">
                {d.audit.slice(0, 15).map((e) => (
                  <div key={e.id}>
                    <span>{auditLabels[e.action] ?? humanize(e.action)}</span>
                    <time dateTime={e.createdAt}>
                      {new Date(e.createdAt).toLocaleString("en-US", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </time>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState title="Nothing yet">
                Imports, edits and syncs will be listed here.
              </EmptyState>
            )
          }
        </QueryState>
      </Card>
      <Confirm
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete this merchant rule?"
        onConfirm={() =>
          remove.mutate(undefined, { onSuccess: () => setDeleting(null) })
        }
      >
        Future transactions will use the remaining classification rules.
        Existing transactions keep their categories.
      </Confirm>
    </>
  );
}
