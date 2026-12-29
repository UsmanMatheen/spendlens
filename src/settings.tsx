import { useState } from "react";
import {
  Download,
  ShieldCheck,
  ArrowUpRight,
  Trash2,
  Settings2,
  Activity,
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
} from "./components";
import { useAction, useData, send } from "./api";
import type { Rule } from "../shared/types";
interface Diagnostics {
  environment: string;
  aiEnabled: boolean;
  aiUsage: { operation: string; count: number; success: boolean }[];
  classification: { source: string; count: number }[];
  audit: { id: string; action: string; createdAt: string; entityId: string }[];
}
export default function SettingsPage() {
  const { bootstrap } = useApp(),
    rules = useData<Rule[]>("/rules"),
    diagnostics = useData<Diagnostics>("/diagnostics"),
    [deleting, setDeleting] = useState<string | null>(null);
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
              Export transactions as CSV, or download a structured JSON backup
              with sources, splits, budgets, rules, and people.
            </p>
            <div className="button-group">
              <a href="/api/export?format=json" className="button">
                <Download size={16} />
                JSON backup
              </a>
              <a href="/api/export?format=csv" className="button secondary">
                CSV <ArrowUpRight size={16} />
              </a>
            </div>
          </div>
        </Card>
      </div>
      <Card
        title="The things your ledger has learned"
        action={<Settings2 size={19} />}
      >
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
                      <strong>{r.merchant}</strong>
                      <small>{r.pattern}</small>
                    </div>
                    <select
                      aria-label={"Category for " + r.merchant}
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
                      aria-label={"Delete rule for " + r.merchant}
                      onClick={() => setDeleting(r.id)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState title="Your preferences make this smarter">
                Choose “Always use this category” when reviewing a transaction
                to teach your ledger.
              </EmptyState>
            )
          }
        </QueryState>
      </Card>
      <Card title="Connection & AI diagnostics" action={<Activity size={19} />}>
        <div className="diagnostics-grid">
          <div>
            <span>Environment</span>
            <strong>{bootstrap.plaidEnvironment}</strong>
          </div>
          <div>
            <span>Institutions</span>
            <strong>
              {
                bootstrap.items.filter((i) => i.status !== "disconnected")
                  .length
              }
            </strong>
          </div>
          <div>
            <span>Financial accounts</span>
            <strong>{bootstrap.accounts.length}</strong>
          </div>
          <div>
            <span>Pending reconnects</span>
            <strong>
              {bootstrap.items.filter((i) => i.status === "reconnect").length}
            </strong>
          </div>
          <div>
            <span>Workers AI</span>
            <strong>{bootstrap.aiEnabled ? "Enabled" : "Disabled"}</strong>
          </div>
          <div>
            <span>AI calls today</span>
            <strong>
              {diagnostics.data?.aiUsage.reduce((n, u) => n + u.count, 0) ?? 0}
            </strong>
          </div>
        </div>
        {bootstrap.items.map((i) => (
          <div className="diagnostic-item" key={i.id}>
            <strong>{i.institution}</strong>
            <Badge tone={i.status === "connected" ? "green" : "amber"}>
              {i.status}
            </Badge>
            <small>
              Last success: {i.lastSuccess ?? "Not yet"} · Last webhook:{" "}
              {i.lastWebhook ?? "Not yet"}
              {i.syncError ? " · Error: " + i.syncError : ""}
            </small>
          </div>
        ))}
        <div className="classification-stats">
          {diagnostics.data?.classification.map((c) => (
            <Badge key={c.source}>
              {c.source}: {c.count}
            </Badge>
          ))}
          {diagnostics.data?.aiUsage.map((u) => (
            <Badge
              key={u.operation + u.success}
              tone={u.success ? "neutral" : "amber"}
            >
              {u.operation}: {u.count} {u.success ? "successful" : "failed"}
            </Badge>
          ))}
        </div>
        <p className="help-text">
          When AI is unavailable, bank syncing, CSV imports, manual review,
          budgets, and calculations continue to work.
        </p>
      </Card>
      <Card title="Recent account activity">
        <div className="audit-list">
          {diagnostics.data?.audit.slice(0, 15).map((e) => (
            <div key={e.id}>
              <span>{e.action.replaceAll(".", " ")}</span>
              <time>{new Date(e.createdAt).toLocaleString()}</time>
            </div>
          ))}
        </div>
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
