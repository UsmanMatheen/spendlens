import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, FileJson, Landmark, Upload } from "lucide-react";
import { ApiError, api, useAction } from "./api";
import {
  Modal,
  ErrorState,
  LoadingState,
  EmptyState,
  countOf,
} from "./components";

/** Rows per kind of record, as the restore endpoints count them. */
export type Counts = Record<
  | "accounts"
  | "transactions"
  | "sources"
  | "budgets"
  | "rules"
  | "people"
  | "participants"
  | "refundLinks"
  | "goals"
  | "preferences"
  | "snapshots"
  | "imports",
  number
>;
type Reconnect = { name: string; institution: string }[];
type Outcome = { inserted: Counts; skipped: Counts; deleted: Counts };
type PlanOutcome = Outcome & { reconnect?: Reconnect };
type Mode = "merge" | "replace";
interface Preview {
  valid: true;
  format: string;
  version: number;
  exportedAt: string | null;
  counts: Counts;
  dateRange: { from: string; to: string } | null;
  existing: Counts;
  reconnect: Reconnect;
  merge: PlanOutcome;
  replace: PlanOutcome;
}
interface Restored extends Outcome {
  restored: true;
  mode: Mode;
  counts: Counts;
  dateRange: { from: string; to: string } | null;
  reconnect: Reconnect;
}

/** The records people think about, in the order they would list them, with their nouns. */
const nouns: [keyof Counts, string, string?][] = [
  ["transactions", "transaction"],
  ["accounts", "account"],
  ["rules", "merchant rule"],
  ["budgets", "budget"],
  ["goals", "goal"],
  ["people", "person", "people"],
  ["imports", "statement import"],
];
/** "a, b and c". */
const listOf = (parts: string[]) =>
  parts.length < 2
    ? (parts[0] ?? "")
    : parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
/** The non-zero main counts in words, or `none` when there are none. */
const describe = (counts: Counts, none: string) =>
  listOf(
    nouns
      .filter(([key]) => counts[key] > 0)
      .map(([key, one, many]) => countOf(counts[key], one, many)),
  ) || none;
const day = (iso: string) =>
  new Date(iso.length === 10 ? iso + "T12:00:00" : iso).toLocaleDateString(
    "en-US",
    { month: "short", day: "numeric", year: "numeric" },
  );
/** Posts the file as multipart form data, the way both restore endpoints read it. */
const upload = <T,>(path: string, file: File, mode: Mode) => {
  const body = new FormData();
  body.append("file", file);
  body.append("mode", mode);
  return api<T>(path, { method: "POST", body });
};

/** The server's own error text, then each problem it found in a list that opens on demand. */
function RestoreError({ error, title }: { error: Error; title: string }) {
  const details = error instanceof ApiError ? error.details : [];
  const shown = error instanceof ApiError ? new Error(error.title) : error;
  return (
    <ErrorState error={shown} title={title}>
      {details.length > 0 && (
        <details className="error-details">
          <summary>
            {countOf(details.length, "problem")} found in the file
          </summary>
          <ul>
            {details.map((d, i) => (
              <li key={i}>
                {d.path && <code>{d.path}</code>} {d.message}
              </li>
            ))}
          </ul>
        </details>
      )}
    </ErrorState>
  );
}

function ReconnectList({
  banks,
  onNavigate,
}: {
  banks: Reconnect;
  onNavigate: () => void;
}) {
  if (!banks.length) return null;
  return (
    <div className="restore-reconnect">
      <h4>Reconnect these banks in Accounts</h4>
      <p>
        Bank connections are never stored in a backup. These accounts came back
        with their history; connect them again to keep syncing.
      </p>
      <ul>
        {banks.map((b, i) => (
          <li key={i}>
            <Landmark size={15} aria-hidden="true" />
            <span>
              {b.name}
              {b.institution && <small> · {b.institution}</small>}
            </span>
          </li>
        ))}
      </ul>
      <Link className="text-link" to="/accounts" onClick={onNavigate}>
        Go to Accounts
      </Link>
    </div>
  );
}

/**
 * Restoring from a JSON backup: choose a file, see what is in it, pick merge or replace, see
 * exactly what that will add, skip and delete, then restore and refresh every view.
 */
export function RestoreBackup() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="button secondary" onClick={() => setOpen(true)}>
        <Upload size={16} />
        Restore from backup
      </button>
      {open && <RestoreDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function RestoreDialog({ onClose }: { onClose: () => void }) {
  const [file, setFile] = useState<File | null>(null),
    [mode, setMode] = useState<Mode>("merge"),
    [typed, setTyped] = useState(""),
    previewHeading = useRef<HTMLHeadingElement>(null),
    doneHeading = useRef<HTMLHeadingElement>(null);
  const preview = useMutation({
    mutationFn: (f: File) => upload<Preview>("/restore/preview", f, "merge"),
  });
  const restore = useAction(
    (input: { file: File; mode: Mode }) =>
      upload<Restored>("/restore", input.file, input.mode),
    "Backup restored",
    { inlineError: true },
  );
  const p = preview.data,
    done = restore.data,
    confirmed = mode === "merge" || typed.trim() === "REPLACE",
    outcome = p?.[mode];
  // Move focus to what just appeared, so keyboard and screen reader users land on it.
  useEffect(() => {
    if (p) previewHeading.current?.focus();
  }, [p]);
  useEffect(() => {
    if (done) doneHeading.current?.focus();
  }, [done]);
  const choose = (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setMode("merge");
    setTyped("");
    restore.reset();
    preview.mutate(f);
  };
  return (
    <Modal
      open
      onClose={onClose}
      wide
      title="Restore from a backup"
      description="Bring back a SpendLens backup file (.json). Nothing changes until you confirm."
    >
      <div className="modal-body restore">
        {done ? (
          <div className="restore-done">
            <div className="restore-done-heading">
              <CheckCircle2 size={22} aria-hidden="true" />
              <h3 ref={doneHeading} tabIndex={-1}>
                Your backup is restored
              </h3>
            </div>
            <p>
              Added {describe(done.inserted, "nothing new")}.
              {done.mode === "merge" &&
                describe(done.skipped, "") &&
                ` Skipped ${describe(done.skipped, "")} you already had.`}
              {done.mode === "replace" &&
                ` Removed ${describe(done.deleted, "nothing")} first.`}
            </p>
            <ReconnectList banks={done.reconnect} onNavigate={onClose} />
            <div className="form-actions">
              <button className="button" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            <label className="restore-file">
              Backup file (.json)
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => choose(e.target.files?.[0])}
              />
              <small>
                The “Full backup (JSON)” download, up to 10 MB. Bank connections
                are not part of a backup.
              </small>
            </label>
            {preview.isPending && (
              <LoadingState label="Checking your backup…" rows={2} />
            )}
            {preview.error && (
              <RestoreError
                error={preview.error}
                title="We couldn’t use this file"
              />
            )}
            {!file && !preview.isPending && (
              <EmptyState
                title="Choose a backup to see what’s in it"
                icon={FileJson}
              >
                You’ll see its dates and contents, and choose how to restore,
                before anything changes.
              </EmptyState>
            )}
            {p && file && !preview.isPending && outcome && (
              <>
                <section
                  className="restore-preview"
                  aria-labelledby="restore-preview-title"
                >
                  <h3
                    id="restore-preview-title"
                    ref={previewHeading}
                    tabIndex={-1}
                  >
                    {file.name}
                  </h3>
                  <dl className="detail-list">
                    <dt>Exported</dt>
                    <dd>
                      {p.exportedAt ? day(p.exportedAt) : "Date not recorded"}
                    </dd>
                    <dt>Transactions dated</dt>
                    <dd>
                      {p.dateRange
                        ? p.dateRange.from === p.dateRange.to
                          ? day(p.dateRange.from)
                          : `${day(p.dateRange.from)} to ${day(p.dateRange.to)}`
                        : "No transactions"}
                    </dd>
                    <dt>Contains</dt>
                    <dd>
                      {listOf([
                        countOf(p.counts.transactions, "transaction"),
                        countOf(p.counts.accounts, "account"),
                        countOf(p.counts.rules, "merchant rule"),
                        countOf(p.counts.budgets, "budget"),
                      ])}
                    </dd>
                  </dl>
                </section>
                <fieldset className="choice-list">
                  <legend>How should we restore it?</legend>
                  <label className={mode === "merge" ? "selected" : ""}>
                    <input
                      type="radio"
                      name="restore-mode"
                      value="merge"
                      checked={mode === "merge"}
                      onChange={() => setMode("merge")}
                    />
                    <span>
                      <strong>Merge</strong>
                      <small>
                        Add what’s missing, keep everything you have
                      </small>
                    </span>
                  </label>
                  <label className={mode === "replace" ? "selected" : ""}>
                    <input
                      type="radio"
                      name="restore-mode"
                      value="replace"
                      checked={mode === "replace"}
                      onChange={() => setMode("replace")}
                    />
                    <span>
                      <strong>Replace</strong>
                      <small>Replace your current data with this backup</small>
                    </span>
                  </label>
                </fieldset>
                <div className={"restore-summary " + mode} aria-live="polite">
                  {mode === "merge" ? (
                    <>
                      <p>
                        <strong>Adds</strong>{" "}
                        {describe(
                          outcome.inserted,
                          "nothing — you already have all of it",
                        )}
                        .
                      </p>
                      {describe(outcome.skipped, "") && (
                        <p>
                          <strong>Skips</strong> {describe(outcome.skipped, "")}{" "}
                          already in your ledger.
                        </p>
                      )}
                      <p>Nothing is deleted.</p>
                    </>
                  ) : (
                    <>
                      <p>
                        <strong>Deletes</strong>{" "}
                        {describe(outcome.deleted, "nothing")} from your current
                        data.
                      </p>
                      <p>
                        <strong>Adds</strong>{" "}
                        {describe(outcome.inserted, "nothing")} from the backup.
                      </p>
                      <p>
                        Bank connections and accounts linked to them stay. This
                        can’t be undone.
                      </p>
                    </>
                  )}
                </div>
                {(p[mode].reconnect ?? (mode === "replace" ? p.reconnect : [])).length > 0 && (
                  <p className="help-text">
                    {countOf((p[mode].reconnect ?? p.reconnect).length, "bank account")} will need
                    reconnecting in Accounts afterwards.
                  </p>
                )}
                {mode === "replace" && (
                  <label>
                    Type REPLACE to confirm
                    <input
                      value={typed}
                      onChange={(e) => setTyped(e.target.value)}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </label>
                )}
                {restore.error && (
                  <RestoreError
                    error={restore.error}
                    title="Nothing was restored"
                  />
                )}
                <div className="form-actions">
                  <button className="button secondary" onClick={onClose}>
                    Cancel
                  </button>
                  <button
                    className={"button " + (mode === "replace" ? "danger" : "")}
                    disabled={!confirmed || restore.isPending}
                    onClick={() => restore.mutate({ file, mode })}
                  >
                    {restore.isPending
                      ? "Restoring…"
                      : mode === "replace"
                        ? "Replace my data"
                        : "Restore backup"}
                  </button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
