# Financial calculations

The source of truth is integer cents. `cents()` parses decimal strings with at most two fractional digits and rejects scientific notation, malformed values, and unsafe magnitudes. `sum()` accumulates using BigInt and refuses unsafe integer results. Proportions use integer multiplication and half-up rounding; floats are limited to confidence scores, statistical similarity, and visual formatting.

## Spending

Expense, fee, and interest types contribute positive amounts. Refunds contribute negative amounts in the period the refund posts. Income, rewards/cashback, reimbursements, internal transfers, and credit-card payments contribute zero. Removed records, merged duplicates, explicit exclusions, and excluded accounts contribute zero. The default includes posted entries only; the pending toggle is explicit.

Spending is decided by the transaction **type**, never by its category. The categories **Income** (income, rewards and cashback) and **Transfers** (own-account transfers and credit-card payments) exist so these rows can be found and filtered; they always contribute zero, appear in no spending-by-category breakdown, merchant ranking, recurring bill, anomaly or forecast, and cannot be budgeted or used for goals (`spendingCategories` in `shared/types.ts` is the list for those pickers). Refunds and reimbursements keep their purchase's category instead of Income, so a refund reduces spending in the category it came from. A question filtered to Income or Transfers (for example "income last month") answers with the money that moved in those rows (Income is net: an income reversal going out is subtracted), with the same exclusions as spending (removed, duplicate, excluded, pending); every other question answers with spending.

**Gross spending** uses original statement amounts, net of refund amounts. **Personal spending** uses personal shares, net of the allocated personal refund credits. A split never changes the original amount. Purchase and refund entries both remain visible.

Credit-card purchases are expenses; paying the credit-card balance is a movement between accounts, never a second expense. Merchant/type keywords and Plaid structured classification detect these before ordinary categories. Card payments are recognized in the wording banks and issuers use ("CREDIT CRD AUTOPAY", "AUTOPAY PAYMENT - THANK YOU", "PAYMENT TO CHASE CARD", "DISCOVER E-PAYMENT"); an autopay or e-pay alone is not a card payment unless it names a card or a card issuer, because utility, phone and insurance bills use the same words, and loans, mortgages and insurance never are (`isCardPayment` in `shared/ledger.ts`). Human overrides are supported. A credit on a credit-card account that is neither a payment nor a reward is considered a refund (`classifyOnAccount` in `shared/ledger.ts`, used by import preview, commit, bank sync and adding by hand). A refund you add by hand is linked to its purchase when exactly one matches; otherwise it goes to review only when nothing gave it a category (`refundNeedsReview`). One you filed yourself, or one its merchant filed, does not.

## Category and type

Because the type decides how a row counts, a category may never say something the type does not. When you edit one, `reconcileEdit` in `shared/ledger.ts` keeps them coherent, and the API and the edit form use the same rules:

- **Choosing a category** sets the type that goes with it. Income makes the type income (a reward stays a reward). Transfers makes it an own-account transfer (a card payment stays one). Other says nothing about the type and changes none. Any other (spending) category on an income, reward or transfer row is **refused**, because it would silently make the row spending: a salary filed under Groceries would become a refund larger than anything bought and turn total spending negative. The message says what to do: change the type to **Refund** first if it is money back from a purchase, or to **Expense** if money went out for a purchase. Changing the type and the category together is allowed.
- **Choosing a type** moves a category that no longer fits to the new type's own category (Income, Transfers, Fees & Interest) or Other. It also moves Other or the old type's own category. A merchant category that still fits, such as Coffee on a purchase changed to a fee, stays.
- **Direction limits the type.** Money going out is never a refund or reimbursement, and money coming in is never an expense, fee or interest (that is a refund). Income or a reward going out is allowed. It is an income reversal, such as a payroll clawback: it never counts as spending and reduces net income, as in large personal-finance apps where a negative amount in an income category lowers income.
- Changing both type and category to things that contradict each other (for example type expense with category Income) is refused with a reason. A bulk edit checks every row first and changes none if one does not fit.
- Fields sent unchanged are not changes, and a row that neither edit touches is never refused, even if older data left it mismatched.
- **Adding a transaction by hand** (`POST /api/transactions`) follows the same rules through `reconcileCreate`, starting from an expense going out or income coming in. A category alone moves the type or is refused as above; a chosen type is checked against the direction; a type and category chosen together must agree, and neither silently moves the other. The refusal messages are the edit's.

## Shared expenses

Equal splits use `base = floor(amount / participantCount)`. Remainder cents are assigned in stable order beginning with the owner. Thus $10 / 3 is `[334,333,333]`; $217.37 / 4 is `[5435,5434,5434,5434]`; $77.93 / 4 is `[1949,1948,1948,1948]`. Every cent is allocated exactly once.

Custom percentages use integer basis points, 0–10,000. Custom dollar shares must be between zero and the original amount. “Entirely someone else's” has personal share zero but retains gross spend. Assigned participant totals cannot exceed the appropriate personal/other share. Settlements do not change personal spend a second time.

For linked refunds, the engine sorts refund rows by date and ID. Each refund receives the difference between the rounded cumulative personal refund before and after that row. This prevents a series of tiny partial refunds from gaining or losing a cent: a full refund cancels the personal purchase exactly. User edits that make linked refunds exceed the purchase are rejected before the transaction changes. A bank correction that creates a discrepancy is flagged for review.

## Duplicates

Provider source identities are unique per user and source. Pending-to-posted records retain a canonical ID and append posted provenance. A later removal of the pending source cannot remove the posted transaction.

Cross-source matching requires the same owned account, currency, amount, direction, pending status, normalized merchant, and compatible dates. A unique same-day, high-confidence candidate may be merged. Ambiguous/near-date candidates remain separate, excluded from totals, and explicitly queued for review. Multiple same-source bank purchases are never collapsed by amount/merchant alone. Each row in a single imported statement can claim a canonical transaction at most once.

## Periods and comparisons

The selected current month is labeled through its elapsed UTC date. Current month-to-date compares with the previous month's same ordinal days, capped at the shorter month's last day. February and leap years are supported. A percentage change (`changeBps`, overall and per category) is given only against a fair base: it is null when the previous amount is under $50 or under a tenth of the current amount (a more-than-tenfold jump almost always means history began part-way through that period). The cent difference and previous amount are still shown; the screens say there is not enough history to compare. Prior completed months use their complete calendar span. Monthly trend charts label the current month as partial; missing history is not evidence of a complete zero-spend month.

Weeks follow the user's Monday/Sunday preference. Weekly comparisons use the same ordinal date ranges in the prior month. No-spend days count elapsed dates without a positive personal expense, optionally excluding fixed/recurring categories. Refund-only days do not become spending days.

## Budgets, forecasts, and possibilities

Remaining budget is overall budget minus personal spending. Over-budget means actual spend exceeds the budget. Watch means forecast spending exceeds it. On-track means neither condition applies; the report explains the calculation.

Recurring candidates require an eligible bill/service category or explicit recurring designation, multiple occurrences, stable cadence, and reasonably similar amounts. Ordinary repeated grocery/restaurant visits are not treated as subscriptions. Monthly, weekly, and annual cadences are supported; overdue stale patterns drop out. Future bill dates are estimates.

Forecast = actual personal spending + upcoming recurring personal costs + expected remaining variable spending. Variable spending uses weekday amounts and counts over up to three prior months, including observed zero-spend days. Recurring transactions are removed from that variable history. With less than 28 observed history days, the fallback uses current variable pace. Ranges use wider margins when history is thin; they are heuristic uncertainty bands, not statistical guarantees. Seasonality is not inferred from insufficient data.

Recommendation allowance = max(0, budget remaining − upcoming bills − expected essentials − pending reserve). Essentials use historical grocery/transport/health spending, or remaining essential-category budgets without history. Suggestions require at least three historical examples, use median personal activity cost, and respect category and overall allowances. They are alternatives, not an additive itinerary. Keeping the allowance unspent is always valid.

Anomalies require at least five prior category observations and compare a purchase with median plus the larger of three median absolute deviations or one median. No AI invents thresholds, totals, examples, or explanations.
