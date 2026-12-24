import type { Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { and, eq, desc, gte, lte } from "drizzle-orm";
import type { Env } from "./env";
import * as s from "./schema";
import {
  database,
  ownAccount,
  ingest,
  batch,
  newId,
  now,
  auditOp,
  invalidateOp,
  ingestionContext,
  flushIngestion,
} from "./store";
import { transactionInput, sourceSchema } from "../shared/types";
import {
  classify,
  duplicateCandidate,
  normalizeMerchant,
} from "../shared/ledger";
import { cents, sum, ratio } from "../shared/money";
import { parseCSV, sha256 } from "../shared/imports";
import { WorkersAIProvider } from "./ai";
type App = Hono<{
  Bindings: Env;
  Variables: { userId: string; requestId: string };
}>;
export function registerImports(app: App) {
  app.get("/api/imports", async (c) =>
    c.json(
      await database(c.env.DB)
        .select({
          id: s.imports.id,
          filename: s.imports.filename,
          accountId: s.imports.accountId,
          sourceType: s.imports.sourceType,
          status: s.imports.status,
          report: s.imports.report,
          createdAt: s.imports.createdAt,
        })
        .from(s.imports)
        .where(eq(s.imports.userId, c.get("userId")))
        .orderBy(desc(s.imports.createdAt))
        .limit(100),
    ),
  );
  app.get("/api/imports/:id", async (c) => {
    const row = await database(c.env.DB)
      .select()
      .from(s.imports)
      .where(
        and(
          eq(s.imports.userId, c.get("userId")),
          eq(s.imports.id, c.req.param("id")),
        ),
      )
      .get();
    if (!row) throw new HTTPException(404, { message: "Import not found" });
    return c.json(row);
  });
  app.post("/api/imports/preview", async (c) => {
    const data = z
        .object({
          accountId: z.string(),
          filename: z.string().min(1).max(200),
          hash: z.string().regex(/^[a-f0-9]{64}$/),
          sourceType: sourceSchema.exclude(["plaid", "manual"]),
          rows: z.array(transactionInput).min(1).max(500),
          statementTotalCents: z.number().int().optional(),
        })
        .parse(await c.req.json()),
      uid = c.get("userId"),
      db = database(c.env.DB);
    const account = await ownAccount(db, uid, data.accountId);
    const existing = await db
      .select()
      .from(s.imports)
      .where(and(eq(s.imports.userId, uid), eq(s.imports.hash, data.hash)))
      .get();
    if (existing)
      return c.json({
        id: existing.id,
        duplicateFile: true,
        status: existing.status,
        report: existing.report,
      });
    const rows = data.rows.map((r) =>
        transactionInput.parse({
          ...r,
          accountId: data.accountId,
          sourceType: data.sourceType,
          sourceId: undefined,
        }),
      ),
      dates = rows.map((r) => r.date).sort(),
      from = dates[0],
      to = dates.at(-1)!;
    const ledger = await db
      .select()
      .from(s.transactions)
      .where(
        and(
          eq(s.transactions.userId, uid),
          eq(s.transactions.accountId, data.accountId),
          gte(s.transactions.date, from),
          lte(s.transactions.date, to),
        ),
      );
    const rules = await db
      .select()
      .from(s.rules)
      .where(eq(s.rules.userId, uid));
    // The category commit would give, without AI. Kept apart from `category`, which means the
    // user's own choice: rows sent back to commit must not pin a prediction as a user decision.
    const predict = (row: (typeof rows)[number]) => {
      let result = classify(row, rules);
      if (
        !row.type &&
        row.direction === "credit" &&
        account.type === "credit" &&
        result.type === "income"
      )
        result = classify({ ...row, type: "refund" }, rules);
      return {
        category: result.category,
        classificationSource: result.classificationSource,
        type: result.type,
      };
    };
    const claimed = new Set<string>();
    let matched = 0,
      possible = 0;
    const annotated = rows.map((row) => {
      const candidate = duplicateCandidate(
        row,
        ledger.filter((t) => !claimed.has(t.id)),
      );
      const same = ledger.filter(
        (t) =>
          !claimed.has(t.id) &&
          !t.removed &&
          !t.duplicateOf &&
          t.amountCents === row.amountCents &&
          t.direction === row.direction &&
          t.date === row.date &&
          normalizeMerchant(t.description) ===
            normalizeMerchant(row.description) &&
          t.pending === row.pending,
      );
      const match = candidate?.exact
        ? candidate.transaction
        : same.length === 1
          ? same[0]
          : null;
      if (match) {
        matched++;
        claimed.add(match.id);
      } else if (candidate || same.length > 1) possible++;
      return {
        ...row,
        matchId: match?.id ?? null,
        possibleDuplicate: !!candidate && !candidate.exact,
        prediction: predict(row),
      };
    });
    const extractedTotal = sum(
        rows.map((r) =>
          r.direction === "credit" ? -r.amountCents : r.amountCents,
        ),
      ),
      report = {
        detected: rows.length,
        matched,
        new: rows.length - matched,
        possible,
        needsReview: rows.filter((r) => r.confidence < 0.9).length,
        plaidOnly: ledger
          .filter(
            (t) =>
              t.sourceType === "plaid" &&
              !t.removed &&
              !claimed.has(t.id) &&
              !t.pending,
          )
          .map((t) => ({
            id: t.id,
            date: t.date,
            merchant: t.merchant,
            amountCents: t.amountCents,
          })),
        from,
        to,
        quality: ratio(
          sum(rows.map((r) => Math.round(r.confidence * 100))),
          1,
          rows.length,
        ),
        extractedTotalCents: extractedTotal,
        statementTotalCents: data.statementTotalCents ?? null,
        differenceCents:
          data.statementTotalCents === undefined
            ? null
            : extractedTotal - data.statementTotalCents,
      };
    const id = newId();
    await db.insert(s.imports).values({
      id,
      userId: uid,
      accountId: data.accountId,
      filename: data.filename,
      hash: data.hash,
      sourceType: data.sourceType,
      status: "preview",
      rows: annotated,
      report,
      createdAt: now(),
    });
    return c.json({ id, duplicateFile: false, rows: annotated, report });
  });
  app.post("/api/imports/:id/commit", async (c) => {
    const db = database(c.env.DB),
      uid = c.get("userId"),
      id = c.req.param("id"),
      row = await db
        .select()
        .from(s.imports)
        .where(and(eq(s.imports.id, id), eq(s.imports.userId, uid)))
        .get();
    if (!row) throw new HTTPException(404, { message: "Import not found" });
    if (row.status === "committed") return c.json(row.report);
    const { rows: edited } = z
      .object({ rows: z.array(transactionInput).min(1).max(500).optional() })
      .parse(await c.req.json());
    // Freeze the first accepted preview before processing so retries cannot change source identity.
    if (row.status === "preview" && edited) {
      row.rows = edited;
      await db
        .update(s.imports)
        .set({ rows: edited, status: "processing" })
        .where(eq(s.imports.id, id));
    } else
      await db
        .update(s.imports)
        .set({ status: "processing" })
        .where(eq(s.imports.id, id));
    let matched = 0,
      review = 0;
    const claimed = new Set<string>();
    const context = await ingestionContext(db, uid);
    for (const [i, value] of row.rows.entries()) {
      const input = transactionInput.parse(value),
        result = await ingest(
          db,
          uid,
          transactionInput.parse({
            ...input,
            accountId: row.accountId,
            sourceType: row.sourceType,
            sourceId: id + ":" + i,
          }),
          { importId: id, filename: row.filename, claimed, context },
        );
      if (result.matched) matched++;
      if (result.review) review++;
    }
    await flushIngestion(db, context);
    const importSources = context.sources.filter((s) => s.importId === id);
    matched = importSources.filter((source) =>
      context.sources.some(
        (other) =>
          other.transactionId === source.transactionId && other.importId !== id,
      ),
    ).length;
    review = importSources.filter(
      (source) =>
        context.transactions.find((t) => t.id === source.transactionId)?.review,
    ).length;
    const report = {
      ...row.report,
      committed: row.rows.length,
      matched,
      needsReview: review,
    };
    await batch(db, [
      db
        .update(s.imports)
        .set({ status: "committed", report, rows: [] })
        .where(eq(s.imports.id, id)),
      db
        .insert(s.preferences)
        .values({ userId: uid, onboarded: true })
        .onConflictDoUpdate({
          target: s.preferences.userId,
          set: { onboarded: true },
        }),
      auditOp(db, uid, "import.committed", id, {
        count: row.rows.length,
        matched,
      }),
      invalidateOp(db, uid),
    ]);
    return c.json(report);
  });
  app.delete("/api/imports/:id", async (c) => {
    const db = database(c.env.DB),
      uid = c.get("userId"),
      id = c.req.param("id"),
      row = await db
        .select()
        .from(s.imports)
        .where(and(eq(s.imports.userId, uid), eq(s.imports.id, id)))
        .get();
    if (!row) throw new HTTPException(404, { message: "Import not found" });
    const sources = await db
      .select()
      .from(s.sources)
      .where(and(eq(s.sources.userId, uid), eq(s.sources.importId, id)));
    await db
      .delete(s.sources)
      .where(and(eq(s.sources.userId, uid), eq(s.sources.importId, id)));
    for (const source of sources) {
      const remaining = await db
        .select()
        .from(s.sources)
        .where(
          and(
            eq(s.sources.userId, uid),
            eq(s.sources.transactionId, source.transactionId),
          ),
        );
      if (!remaining.length)
        await db
          .delete(s.transactions)
          .where(
            and(
              eq(s.transactions.userId, uid),
              eq(s.transactions.id, source.transactionId),
            ),
          );
      else {
        const canonical = await db
          .select()
          .from(s.transactions)
          .where(eq(s.transactions.id, source.transactionId))
          .get();
        if (canonical?.sourceId === source.sourceId)
          await db
            .update(s.transactions)
            .set({
              sourceId: remaining[0].sourceId,
              sourceType: sourceSchema.parse(remaining[0].sourceType),
            })
            .where(eq(s.transactions.id, source.transactionId));
      }
    }
    await batch(db, [
      db
        .delete(s.imports)
        .where(and(eq(s.imports.userId, uid), eq(s.imports.id, id))),
      auditOp(db, uid, "import.deleted", id),
      invalidateOp(db, uid),
    ]);
    return c.json({ deleted: true });
  });
  app.post("/api/extract", async (c) => {
    const uid = c.get("userId"),
      db = database(c.env.DB),
      recent = await db
        .select()
        .from(s.usage)
        .where(
          and(
            eq(s.usage.userId, uid),
            gte(
              s.usage.createdAt,
              new Date(Date.now() - 3600000).toISOString(),
            ),
          ),
        );
    if (recent.length >= 20)
      throw new HTTPException(429, {
        message:
          "Hourly AI allowance reached. CSV and manual entry remain available.",
      });
    const form = await c.req.formData(),
      file = form.get("file"),
      accountId = z.string().parse(form.get("accountId")),
      year = z.coerce
        .number()
        .int()
        .min(2000)
        .max(2100)
        .parse(form.get("year") ?? new Date().getFullYear());
    await ownAccount(db, uid, accountId);
    if (!(file instanceof File) || file.size > 8 * 1024 * 1024)
      throw new HTTPException(400, {
        message: "Choose a PNG, JPEG, or CSV file under 8 MB",
      });
    const bytes = await file.arrayBuffer(),
      head = new Uint8Array(bytes).slice(0, 8),
      png =
        head[0] === 137 && head[1] === 80 && head[2] === 78 && head[3] === 71,
      jpeg = head[0] === 255 && head[1] === 216 && head[2] === 255;
    if (
      file.name.toLowerCase().endsWith(".csv") &&
      ["text/csv", "text/plain", "application/vnd.ms-excel", ""].includes(
        file.type,
      )
    ) {
      const parsed = parseCSV(await file.text(), accountId);
      if (parsed.errors.length)
        throw new HTTPException(400, {
          message: parsed.errors.slice(0, 3).join("; "),
        });
      return c.json({ rows: parsed.rows, hash: await sha256(bytes) });
    }
    if (!png && !jpeg)
      throw new HTTPException(415, {
        message:
          "Unsupported image. Convert it to PNG or JPEG. PDFs are processed in your browser.",
      });
    const result = await new WorkersAIProvider(c.env, uid).extractTransactions({
      image: Array.from(new Uint8Array(bytes)),
      year,
    });
    return c.json({
      hash: await sha256(bytes),
      rows: result.transactions.map((t) =>
        transactionInput.parse({
          accountId,
          date: t.transaction_date,
          postedDate: t.posted_date,
          description: t.description,
          amountCents: cents(t.amount),
          direction: t.direction,
          pending: t.status === "pending",
          confidence: t.confidence,
          sourceType: "screenshot",
          sourcePage: t.source_page,
        }),
      ),
    });
  });
  app.post("/api/extract/text", async (c) => {
    const data = z
      .object({
        text: z.string().min(1).max(50000),
        accountId: z.string(),
        year: z.number().int().min(2000).max(2100),
      })
      .parse(await c.req.json());
    await ownAccount(database(c.env.DB), c.get("userId"), data.accountId);
    const recent = await database(c.env.DB)
      .select()
      .from(s.usage)
      .where(
        and(
          eq(s.usage.userId, c.get("userId")),
          gte(s.usage.createdAt, new Date(Date.now() - 3600000).toISOString()),
        ),
      );
    if (recent.length >= 20)
      throw new HTTPException(429, { message: "Hourly AI allowance reached" });
    const result = await new WorkersAIProvider(
      c.env,
      c.get("userId"),
    ).extractTransactions(data);
    return c.json({
      rows: result.transactions.map((t) =>
        transactionInput.parse({
          accountId: data.accountId,
          date: t.transaction_date,
          description: t.description,
          amountCents: cents(t.amount),
          direction: t.direction,
          pending: t.status === "pending",
          confidence: t.confidence,
          sourceType: "pdf",
          sourcePage: t.source_page,
        }),
      ),
    });
  });
}
