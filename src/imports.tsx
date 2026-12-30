import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  UploadCloud,
  FileText,
  ArrowUpRight,
  Check,
  ShieldCheck,
  Trash2,
  RefreshCw,
  Image,
  Table,
  AlertCircle,
} from "lucide-react";
import { toast } from "./toast";
import { api, send, useAction, useData } from "./api";
import {
  PageTitle,
  Card,
  useApp,
  Badge,
  EmptyState,
  QueryState,
  Modal,
  Confirm,
  sourceLabels,
  countOf,
} from "./components";
import { ConnectButton } from "./accounts";
import { parseCSV, parseStatementText, sha256 } from "../shared/imports";
import { money, cents } from "../shared/money";
import { categories, type TransactionInput } from "../shared/types";
interface ImportReport {
  detected: number;
  matched: number;
  new: number;
  possible: number;
  needsReview: number;
  quality: number;
  from: string;
  to: string;
  differenceCents: number | null;
  plaidOnly: {
    id: string;
    date: string;
    merchant: string;
    amountCents: number;
  }[];
}
interface ImportRecord {
  id: string;
  filename: string;
  sourceType: string;
  status: string;
  report: ImportReport;
  createdAt: string;
  rows?: TransactionInput[];
}
/** A preview row: `prediction` is what commit would choose; `category` is only the person's own pick. */
type PreviewRow = TransactionInput & {
  prediction?: {
    category: string;
    classificationSource: string;
    type: string;
  };
};
interface Preview {
  id: string;
  duplicateFile: boolean;
  rows: PreviewRow[];
  report: ImportReport;
  status?: string;
}
export default function Imports() {
  const { bootstrap } = useApp(),
    [tab, setTab] = useState("manual"),
    [account, setAccount] = useState(bootstrap.accounts[0]?.id ?? ""),
    [convention, setConvention] = useState<
      "positive-expense" | "negative-expense"
    >("positive-expense"),
    [year, setYear] = useState(new Date().getFullYear()),
    [busy, setBusy] = useState(""),
    [preview, setPreview] = useState<Preview | null>(null),
    [report, setReport] = useState<ImportRecord | null>(null),
    [deleting, setDeleting] = useState<string | null>(null),
    [statementTotal, setStatementTotal] = useState(""),
    [imageKind, setImageKind] = useState<"screenshot" | "receipt">(
      "screenshot",
    ),
    // Which file the person is about to import; decides which reading option is shown.
    [fileKind, setFileKind] = useState<"csv" | "pdf" | "image">("csv"),
    [queued, setQueued] = useState(0),
    queue = useRef<File[]>([]),
    input = useRef<HTMLInputElement>(null);
  const history = useData<ImportRecord[]>("/imports");
  const commit = useAction(
    () => send("/imports/" + preview?.id + "/commit", { rows: preview?.rows }),
    "Statement reconciled and added to your ledger",
  );
  const remove = useAction(
    () => send("/imports/" + deleting, {}, "DELETE"),
    "Import removed",
  );
  function nextFile() {
    setPreview(null);
    const next = queue.current.shift();
    setQueued(queue.current.length);
    if (next) void processFile(next);
  }
  function startFiles(files: File[]) {
    if (!files.length) return;
    queue.current = files.slice(1);
    setQueued(queue.current.length);
    void processFile(files[0]);
  }
  async function processFile(file: File) {
    if (!account) {
      toast.error("Choose an account before importing.");
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      toast.error("Files must be smaller than 8 MB.");
      return;
    }
    try {
      setBusy("Reading " + file.name);
      const bytes = await file.arrayBuffer(),
        hash = await sha256(bytes);
      let rows: TransactionInput[] = [],
        sourceType: "csv" | "pdf" | "screenshot" | "receipt" = "csv";
      if (/\.csv$/i.test(file.name)) {
        setFileKind("csv");
        const parsed = parseCSV(await file.text(), account, convention);
        if (parsed.errors.length)
          throw new Error(parsed.errors.slice(0, 5).join("\n"));
        rows = parsed.rows;
      } else if (/\.pdf$/i.test(file.name)) {
        setFileKind("pdf");
        sourceType = "pdf";
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
        const loadingTask = pdfjs.getDocument({ data: new Uint8Array(bytes) });
        const document = await loadingTask.promise;
        if (document.numPages > 30)
          throw new Error(
            "Split this PDF into documents of 30 pages or fewer.",
          );
        try {
          for (let p = 1; p <= document.numPages; p++) {
            setBusy(`Reading page ${p} of ${document.numPages}`);
            const page = await document.getPage(p),
              content = await page.getTextContent();
            const lines = new Map<number, string[]>();
            for (const item of content.items) {
              if ("str" in item) {
                const y = Math.round(item.transform[5]);
                lines.set(y, [...(lines.get(y) ?? []), item.str]);
              }
            }
            const text = [...lines.entries()]
              .sort((a, b) => b[0] - a[0])
              .map(([, v]) => v.join(" "))
              .join("\n");
            const parsed = parseStatementText(text, account, year);
            if (parsed.length) {
              rows.push(...parsed.map((r) => ({ ...r, sourcePage: p })));
              continue;
            }
            if (text.trim().length > 100) {
              if (bootstrap.aiEnabled) {
                const result = await send<{ rows: TransactionInput[] }>(
                  "/extract/text",
                  { accountId: account, text, year },
                );
                rows.push(...result.rows.map((r) => ({ ...r, sourcePage: p })));
              } else
                throw new Error(
                  `Page ${p} has no recognized transaction rows. Enable Workers AI, use CSV, or manually transcribe the statement. No partial import was saved.`,
                );
            } else {
              const viewport = page.getViewport({ scale: 1.5 }),
                canvas = documentElementCanvas();
              canvas.width = viewport.width;
              canvas.height = viewport.height;
              const context = canvas.getContext("2d");
              if (!context)
                throw new Error("Your browser could not render the PDF");
              await page.render({ canvasContext: context, canvas, viewport })
                .promise;
              const blob = await new Promise<Blob>((resolve, reject) =>
                canvas.toBlob(
                  (b) =>
                    b ? resolve(b) : reject(new Error("Page rendering failed")),
                  "image/png",
                ),
              );
              const form = new FormData();
              form.set("file", blob, `page-${p}.png`);
              form.set("accountId", account);
              form.set("year", String(year));
              const result = await api<{ rows: TransactionInput[] }>(
                "/extract",
                { method: "POST", body: form },
              );
              rows.push(
                ...result.rows.map((r) => ({
                  ...r,
                  sourceType: "pdf" as const,
                  sourcePage: p,
                })),
              );
            }
            page.cleanup();
          }
        } finally {
          await loadingTask.destroy();
        }
      } else if (/\.(png|jpe?g)$/i.test(file.name)) {
        setFileKind("image");
        sourceType = imageKind;
        const form = new FormData();
        form.set("file", file);
        form.set("accountId", account);
        form.set("year", String(year));
        setBusy("Extracting visible transactions…");
        const result = await api<{ rows: TransactionInput[] }>("/extract", {
          method: "POST",
          body: form,
        });
        rows = result.rows;
      } else
        throw new Error(
          "Choose a CSV, PDF, PNG, or JPEG. Convert HEIC images to JPEG first.",
        );
      if (!rows.length)
        throw new Error(
          "No transactions were detected. Try a CSV export or a clearer document.",
        );
      setBusy("Matching your ledger and checking duplicates…");
      const result = await send<Preview>("/imports/preview", {
        accountId: account,
        filename: file.name,
        hash,
        sourceType,
        rows,
        ...(statementTotal
          ? { statementTotalCents: cents(statementTotal) }
          : {}),
      });
      if (result.duplicateFile) {
        toast.info(
          "This exact file has already been imported. Opening its existing record.",
        );
        const existing = await api<ImportRecord>("/imports/" + result.id);
        if (existing.status === "committed") setReport(existing);
        else
          setPreview({
            ...result,
            rows: existing.rows ?? [],
            report: existing.report,
          });
      } else setPreview(result);
    } catch (error) {
      toast.error((error as Error).message, { duration: 10000 });
    } finally {
      setBusy("");
      if (input.current) input.current.value = "";
    }
  }
  return (
    <>
      <PageTitle
        eyebrow="EVERY PIECE OF YOUR PICTURE"
        title="Bring it all together."
        description="Automatic updates for the everyday. Statements and screenshots for everything else."
      />
      <div className="tabs large">
        <button
          className={tab === "connected" ? "active" : ""}
          onClick={() => setTab("connected")}
        >
          Connected accounts
        </button>
        <button
          className={tab === "manual" ? "active" : ""}
          onClick={() => setTab("manual")}
        >
          Manual import
        </button>
      </div>
      {tab === "connected" ? (
        <Card>
          <div className="connected-import">
            <ShieldCheck size={35} />
            <h2>Let your accounts do the updating.</h2>
            <p>
              Connect your bank or credit card through Plaid for incremental
              transaction syncing.
            </p>
            <ConnectButton />
            <Link className="text-link" to="/accounts">
              Manage connected accounts <ArrowUpRight size={15} />
            </Link>
          </div>
        </Card>
      ) : (
        <>
          <Card className="import-card">
            <div className="import-options">
              <label>
                Import into
                <select
                  aria-label="Import account"
                  value={account}
                  onChange={(e) => setAccount(e.target.value)}
                >
                  <option value="">Choose an account</option>
                  {bootstrap.accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                      {a.mask ? " · " + a.mask : ""}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                File type
                <select
                  value={fileKind}
                  onChange={(e) =>
                    setFileKind(e.target.value as typeof fileKind)
                  }
                >
                  <option value="csv">CSV export</option>
                  <option value="pdf">PDF statement</option>
                  <option value="image">Screenshot or receipt</option>
                </select>
              </label>
              {fileKind === "csv" && (
                <label>
                  CSV amount convention
                  <select
                    value={convention}
                    onChange={(e) =>
                      setConvention(e.target.value as typeof convention)
                    }
                  >
                    <option value="positive-expense">
                      Positive amounts are expenses
                    </option>
                    <option value="negative-expense">
                      Negative amounts are expenses
                    </option>
                  </select>
                </label>
              )}
              {fileKind === "pdf" && (
                <label>
                  Statement year
                  <input
                    type="number"
                    min={2000}
                    max={2100}
                    value={year}
                    onChange={(e) => setYear(Number(e.target.value))}
                  />
                </label>
              )}
              {fileKind === "image" && (
                <label>
                  Image type
                  <select
                    value={imageKind}
                    onChange={(e) =>
                      setImageKind(e.target.value as typeof imageKind)
                    }
                  >
                    <option value="screenshot">Statement screenshot</option>
                    <option value="receipt">Receipt</option>
                  </select>
                </label>
              )}
            </div>
            <button
              className={"dropzone " + (busy ? "processing" : "")}
              disabled={!!busy || !account}
              onClick={() => input.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (!busy) startFiles(Array.from(e.dataTransfer.files));
              }}
            >
              <span className="upload-icon">
                {busy ? (
                  <RefreshCw size={31} className="spin" />
                ) : (
                  <UploadCloud size={31} />
                )}
              </span>
              <h2>{busy || "A statement. A screenshot. The missing piece."}</h2>
              <p>
                {busy
                  ? "Please keep this page open while we read and reconcile."
                  : "Drop a file here, or click to browse your files."}
              </p>
              <div className="file-types">
                <span>
                  <FileText size={14} />
                  PDF
                </span>
                <span>
                  <Table size={14} />
                  CSV
                </span>
                <span>
                  <Image size={14} />
                  PNG / JPEG
                </span>
              </div>
              <small>
                Up to 8 MB · 30 PDF pages · 500 transactions per import
              </small>
            </button>
            <input
              ref={input}
              type="file"
              multiple
              className="sr-only"
              accept=".csv,.pdf,.png,.jpg,.jpeg"
              onChange={(e) => {
                if (e.target.files) startFiles(Array.from(e.target.files));
              }}
            />
            <div className="import-total">
              <label>
                Statement net transaction total ($){" "}
                <span className="optional">optional</span>
                <input
                  inputMode="decimal"
                  placeholder="Compare an official total with extracted rows"
                  value={statementTotal}
                  onChange={(e) => setStatementTotal(e.target.value)}
                />
              </label>
            </div>
            <div className="privacy-inline">
              <ShieldCheck size={17} />
              <p>
                Original files are discarded after extraction. Your ledger keeps
                the source name, page, and file hash.
              </p>
            </div>
            {!account && (
              <Link className="text-link" to="/accounts">
                Add an account to get started <ArrowUpRight size={15} />
              </Link>
            )}
          </Card>
          <div className="import-guidance">
            <div>
              <span>01</span>
              <h3>Read the source</h3>
              <p>
                CSV and readable PDFs are processed in your browser. Images use
                configured Workers AI.
              </p>
            </div>
            <div>
              <span>02</span>
              <h3>Connect the dots</h3>
              <p>
                We check for matches in the same account and preserve every
                source behind a transaction.
              </p>
            </div>
            <div>
              <span>03</span>
              <h3>You get the final say</h3>
              <p>
                Preview the rows and reconcile differences before anything joins
                your ledger.
              </p>
            </div>
          </div>
        </>
      )}
      <Card
        title="Your import history"
        action={
          history.data && (
            <Badge>{`${history.data.length} import${history.data.length === 1 ? "" : "s"}`}</Badge>
          )
        }
      >
        <QueryState
          query={history}
          errorTitle="We couldn’t load your import history"
        >
          {(imports) =>
            imports.length ? (
              <div className="import-history">
                {imports.map((i) => (
                  <div key={i.id}>
                    <span className="document-icon">
                      <FileText size={20} />
                    </span>
                    <button
                      className="import-name"
                      onClick={async () => {
                        const item = await api<ImportRecord>(
                          "/imports/" + i.id,
                        );
                        if (item.status === "committed") setReport(item);
                        else
                          setPreview({
                            id: item.id,
                            duplicateFile: false,
                            rows: item.rows ?? [],
                            report: item.report,
                          });
                      }}
                    >
                      <strong>{i.filename}</strong>
                      <small>
                        {new Date(i.createdAt).toLocaleDateString()} ·{" "}
                        {countOf(i.report.detected, "transaction")} ·{" "}
                        {i.report.matched} matched
                      </small>
                    </button>
                    <Badge tone={i.status === "committed" ? "green" : "amber"}>
                      {i.status === "committed"
                        ? "Imported"
                        : "Needs confirmation"}
                    </Badge>
                    <button
                      className="icon-button"
                      aria-label={"Delete " + i.filename}
                      onClick={() => setDeleting(i.id)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <EmptyState title="A clean slate for your statements">
                Your imports and reconciliation reports will be saved here.
              </EmptyState>
            )
          }
        </QueryState>
      </Card>
      <Modal
        open={!!preview}
        onClose={() => {
          queue.current = [];
          setQueued(0);
          setPreview(null);
        }}
        title="One last look before importing"
        description="Check the account, dates, descriptions, and amounts. Edit uncertain rows before confirming."
        wide
      >
        {preview && (
          <div className="modal-body">
            <Reconciliation report={preview.report} />
            {queued > 0 && (
              <p className="help-text">
                {queued} more file{queued === 1 ? "" : "s"} queued. Each gets
                its own preview after confirmation.
              </p>
            )}
            <div className="preview-rows">
              <table>
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Description</th>
                    <th scope="col">Category</th>
                    <th scope="col">Amount ($)</th>
                    <th scope="col">Direction</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.rows.map((r, i) => (
                    <tr key={i}>
                      <td data-label="Date">
                        <input
                          aria-label={`Row ${i + 1} date`}
                          type="date"
                          value={r.date}
                          onChange={(e) =>
                            setPreview({
                              ...preview,
                              rows: preview.rows.map((row, j) =>
                                j === i
                                  ? { ...row, date: e.target.value }
                                  : row,
                              ),
                            })
                          }
                        />
                      </td>
                      <td data-label="Description">
                        <input
                          aria-label={`Row ${i + 1} description`}
                          value={r.description}
                          onChange={(e) =>
                            setPreview({
                              ...preview,
                              rows: preview.rows.map((row, j) =>
                                j === i
                                  ? { ...row, description: e.target.value }
                                  : row,
                              ),
                            })
                          }
                        />
                      </td>
                      <td data-label="Category">
                        <select
                          aria-label={`Row ${i + 1} category`}
                          aria-describedby={`row-${i}-category-source`}
                          value={
                            r.category ?? r.prediction?.category ?? "Other"
                          }
                          onChange={(e) =>
                            setPreview({
                              ...preview,
                              rows: preview.rows.map((row, j) =>
                                // Only an explicit pick becomes row.category (saved as the user's choice).
                                j === i
                                  ? {
                                      ...row,
                                      category: e.target
                                        .value as TransactionInput["category"],
                                    }
                                  : row,
                              ),
                            })
                          }
                        >
                          {categories.map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                        <small
                          id={`row-${i}-category-source`}
                          className={
                            "category-source" +
                            (!r.category &&
                            r.prediction?.classificationSource === "review"
                              ? " review"
                              : "")
                          }
                        >
                          {r.category
                            ? sourceLabels.user
                            : (sourceLabels[
                                r.prediction?.classificationSource ?? "review"
                              ] ?? r.prediction?.classificationSource)}
                        </small>
                      </td>
                      <td data-label="Amount ($)">
                        <input
                          aria-label={`Row ${i + 1} amount`}
                          type="number"
                          min="0"
                          step="0.01"
                          value={(r.amountCents / 100).toFixed(2)}
                          onChange={(e) => {
                            try {
                              setPreview({
                                ...preview,
                                rows: preview.rows.map((row, j) =>
                                  j === i
                                    ? {
                                        ...row,
                                        amountCents: cents(e.target.value),
                                      }
                                    : row,
                                ),
                              });
                            } catch {
                              /* Wait for a complete monetary value. */
                            }
                          }}
                        />
                      </td>
                      <td data-label="Direction">
                        <select
                          aria-label={`Row ${i + 1} direction`}
                          value={r.direction}
                          onChange={(e) =>
                            setPreview({
                              ...preview,
                              rows: preview.rows.map((row, j) =>
                                j === i
                                  ? {
                                      ...row,
                                      direction: e.target.value as
                                        "debit" | "credit",
                                    }
                                  : row,
                              ),
                            })
                          }
                        >
                          <option value="debit">Debit</option>
                          <option value="credit">Credit</option>
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="form-actions">
              <button
                className="button secondary"
                onClick={() => setPreview(null)}
              >
                Review later
              </button>
              <button
                className="button"
                disabled={commit.isPending}
                onClick={() =>
                  commit.mutate(undefined, {
                    onSuccess: nextFile,
                  })
                }
              >
                <Check size={17} />
                {commit.isPending ? "Reconciling…" : "Confirm import"}
              </button>
            </div>
          </div>
        )}
      </Modal>
      <Modal
        open={!!report}
        onClose={() => setReport(null)}
        title={report?.filename ?? "Reconciliation"}
        description="A record of how your statement matches the ledger."
        wide
      >
        {report && (
          <div className="modal-body">
            <Reconciliation report={report.report} />
            {report.report.plaidOnly?.length > 0 && (
              <>
                <h3>
                  Only in the bank feed during this statement’s detected date
                  range
                </h3>
                {report.report.plaidOnly.map((t) => (
                  <p key={t.id}>
                    {t.date} · {t.merchant} · {money(t.amountCents)}
                  </p>
                ))}
              </>
            )}
          </div>
        )}
      </Modal>
      <Confirm
        open={!!deleting}
        onClose={() => setDeleting(null)}
        onConfirm={() =>
          remove.mutate(undefined, { onSuccess: () => setDeleting(null) })
        }
        busy={remove.isPending}
        title="Remove this import?"
        action="Delete import"
      >
        Transactions supported only by this import will be deleted. Transactions
        with another source will remain.
      </Confirm>
    </>
  );
}
function Reconciliation({ report: r }: { report: ImportReport }) {
  return (
    <>
      <div className="reconciliation-metrics">
        <div>
          <strong>{r.detected}</strong>
          <span>Detected</span>
        </div>
        <div>
          <strong>{r.matched}</strong>
          <span>Matched</span>
        </div>
        <div>
          <strong>{r.new}</strong>
          <span>New rows</span>
        </div>
        <div>
          <strong>{r.quality}%</strong>
          <span>Extraction quality</span>
        </div>
      </div>
      <p className="help-text">
        Detected period: {r.from} through {r.to}. Matches are recalculated when
        you confirm. Check that all statement rows were extracted.
      </p>
      {r.possible > 0 && (
        <div className="notice amber">
          <AlertCircle size={18} />
          {r.possible === 1
            ? "1 possible duplicate will need your review."
            : `${r.possible} possible duplicates will need your review.`}
        </div>
      )}
      {r.differenceCents !== null && (
        <div className={"notice " + (r.differenceCents ? "amber" : "")}>
          <ShieldCheck size={18} />
          {r.differenceCents
            ? `Statement total differs by ${money(r.differenceCents)}. Verify the extraction before accepting.`
            : "Extracted net total matches the statement total."}
        </div>
      )}
    </>
  );
}
const documentElementCanvas = () => window.document.createElement("canvas");
