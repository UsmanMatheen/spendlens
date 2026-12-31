# AI pipeline

AI supplies interpretation, never arithmetic. `WorkersAIProvider` implements extraction, merchant normalization, classification, query parsing, embedding similarity, insight wording, and recommendation explanation. The default product uses deterministic insight wording and calculations; model-generated wording is an optional adapter capability.

## Configuration

Set `AI_ENABLED=true`, add `"ai": { "binding": "AI" }` to Wrangler configuration, and deploy on your own Cloudflare account. For local remote inference, follow Cloudflare's current Wrangler AI binding instructions; local development otherwise leaves AI disabled. Model calls consume that account's quota.

The defaults were checked against Cloudflare's model catalog during implementation:

- [Llama 3.1 8B FP8](https://developers.cloudflare.com/workers-ai/models/llama-3.1-8b-instruct-fp8/) for structured language tasks.
- [Llama 3.2 11B Vision](https://developers.cloudflare.com/workers-ai/models/llama-3.2-11b-vision-instruct/) for images.
- [BGE small English](https://developers.cloudflare.com/workers-ai/models/bge-small-en-v1.5/) for merchant embeddings.

The vision model requires an initial request with `{"prompt":"agree"}` accepting Meta's license and acceptable-use terms. Perform that explicitly for your account; the application does not accept licenses on your behalf. Model IDs are environment variables and can be changed independently of financial logic. Provider availability, quotas, and model behavior can change.

## Import stages

1. The browser validates size/extension, hashes original bytes with SHA-256, and selects an owned account.
2. CSV is parsed locally with explicit debit/credit or sign conventions. Invalid rows block acceptance instead of silently disappearing.
3. PDF.js extracts text and groups it into lines by page coordinates. Supported rows are parsed locally. Unrecognized text layouts use configured text AI; scanned pages render to PNG and use vision. A PDF is limited to 30 pages and an import to 500 rows.
4. The server checks upload size and image signatures, never trusting MIME alone. Uploaded bytes are held transiently and not stored.
5. AI output must match strict Zod JSON schemas. Amounts are decimal strings. The application converts them to validated integer cents; AI never calculates totals.
6. Invalid structured output gets one repair attempt. Repeated failure produces an actionable manual-review/retry error. It cannot write malformed financial records.
7. A preview compares extracted records with the ledger. Confirmation saves normalized records and provenance, then discards staged row payloads. File names, hashes, source pages, and confidence survive.

Prompts explicitly mark all financial document text and questions as untrusted data and prohibit following embedded instructions. Account/card-number-like sequences are redacted from persisted descriptions. Raw documents are not included in logs.

## Classification and learning

Each transaction's category comes from the first step that applies. The ledger records which step it was, and the transaction details show it under Source & evidence.

1. **Your choice:** a category you saved on the transaction.
2. **Your learned rule:** a merchant you taught with "remember this", on its side of the line only (`ruleFits` in `shared/ledger.ts`). An Income or Transfers rule files only income, reward, transfer and card-payment rows; a spending rule files every other type, refunds and reimbursements included, and never turns pay or a transfer into spending. A rule that does not fit falls through to the next steps. Applying a rule to past rows uses the same check. A rule matches a row by Plaid's merchant identity first, then by merchant name (`findRule`), described below.
3. **The transaction type's own category:** income and rewards/cashback are **Income**; transfers between your accounts and credit-card payments are **Transfers**; fees and interest are **Fees & Interest**. The source shows as "type". A keyword or bank category in the description never overrides this, so "Comcast payroll" stays Income.
4. **Confident bank category:** Plaid's personal finance category at high or very high confidence (`shared/categories.ts` maps Plaid codes to SpendLens categories). Inside one family (food, transport, home, entertainment, shopping, health) a keyword match refines it, for example Plaid's "TV and movies" becomes Streaming for Netflix. Across families the bank wins, so "Shell Beach Grill" stays a restaurant.
5. **SpendLens keywords:** built-in merchant patterns.
6. **Less certain bank category:** Plaid at medium or low confidence, a Plaid primary-only match, or a Category column in a bank CSV. Low confidence is flagged for review.
7. **Other for a refund or reimbursement:** when no merchant step matched, without review. Refunds and reimbursements otherwise keep the merchant's category from steps 4 to 6, so they sit with the purchase they relate to; linking a refund to its purchase copies the purchase's category.
8. **Other:** flagged for review. An optional AI suggestion can be requested here, described below; you confirm it.

Income and Transfers are not spending categories. Keywords, bank categories, rules and AI suggestions never put a spending transaction (expense, fee, interest) there, or money received or transferred into a spending category; only your own choice on the row can. A credit on a credit-card account with no type is a refund, not income, and is classified as one.

**Plaid mapping rules.** SpendLens requests Plaid's PFCv2 taxonomy. Every Plaid detailed code is either mapped in `plaidDetailed` or listed in `plaidUnmapped` on purpose; a test checks both against Plaid's published taxonomy (`tests/fixtures/plaid-pfc.txt`), so a new Plaid code fails the build instead of being silently ignored. Plaid's category also sets the transaction type (card payment, own-account transfer, income, fee, interest); "other" transfers, wires and cash withdrawals are left to the description, because they may be money paid to someone else. The raw bank label (Plaid code or CSV category text) is stored on each transaction as `bank_category`, so the mapping can be audited or changed without re-syncing.

A bank sync never overwrites steps 1 and 2. Confirming a category with "remember this" creates a rule, so the same merchant skips the later steps next time.

**Rules and merchant identity.** A rule has a name pattern (the normalized merchant name) and, when it was learned on a bank row that had one, Plaid's merchant identity (`merchantEntityId`, see PLAID_INTEGRATION.md). The rule for a row's identity is used first, so "AMZN Mktp US*2K4", "Amazon.com" and any later name Plaid gives the same merchant follow one rule; otherwise the active rule whose pattern equals the row's merchant name is used. Imported, hand-added and older bank rows have no identity and match by name only, as before. "Remember this" never makes two rules for one merchant (`learnRule`): it updates the rule already learned for the row's identity (keeping that rule's pattern), else the rule with the same name (which gains the row's identity if it had none), else it adds one. The rule preview (`GET /api/rules/preview`, which reads the identity from the `excludeId` row and returns it as `merchantEntityId`) and "apply to past" count and refile the same rows (`ruleTargets`): every row the saved rule would speak for, by identity or by name, unless another rule owns that row's identity, with the same exclusions as before (your own choices, removed rows, rows on the other side of the line, rows already filed by the rule).

User category choices and normalized merchant rules outrank keywords. Unknown merchants remain in Review. The optional **Suggest a category with AI** action first compares embeddings with the user's confirmed merchant rules, accepting a suggestion only above a conservative similarity threshold and separation from alternatives. Otherwise it requests a validated category from the text model. AI suggestions remain visibly unconfirmed until the user saves; this avoids silently teaching the ledger model mistakes. Confirmed rules prevent repeat model calls.

The deterministic query parser (`parseQuestion` in `shared/query.ts`) handles common categories, known merchants, amount thresholds, charge and largest-purchase questions, and common periods. When a word names both a merchant and a category (Amazon), only the merchant filter is kept. A merchant filter covers every name of that merchant (Plaid merchant identity, FINANCIAL_CALCULATIONS.md, "Merchants"). The filter schema includes `charges` (only money-out spending: expense, fee, interest, never refunds or credits) and `sort` (`date`, newest first, or `amount`, largest first). Unsupported questions can use a strict AI filter schema. Unknown merchant-specific questions do not silently become all-spending totals. No generated SQL is executed. The server applies the validated filter to user-owned records and calculates the answer.

An authenticated hourly AI allowance limits extraction/classification/query use. Usage records store operation, success, and timestamp, not document or prompt content. If AI is disabled, unavailable, or returns invalid data, CSV, supported PDFs, Plaid, manual entry, category review, budgets, and analytics still work.
