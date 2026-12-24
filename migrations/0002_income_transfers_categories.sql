-- Income and Transfers categories (see AI_PIPELINE.md, category path step 3).
-- Bring rows saved before these categories existed in line with classify(): the type now sets
-- the category for income, rewards, own-account transfers and card payments. Your choices
-- ('user') and your rules ('rule'), and AI suggestions awaiting your confirmation, are left alone.
-- No total changes: spending is decided by type, and these types always counted zero.
UPDATE `transactions`
SET `category` = 'Income', `classification_source` = 'type', `confidence` = MIN(`confidence`, 0.96)
WHERE `type` IN ('income', 'reward')
  AND `classification_source` IN ('keyword', 'bank', 'review')
  AND `category` <> 'Income';
--> statement-breakpoint
UPDATE `transactions`
SET `category` = 'Transfers', `classification_source` = 'type', `confidence` = MIN(`confidence`, 0.96)
WHERE `type` IN ('internal_transfer', 'credit_card_payment')
  AND `classification_source` IN ('keyword', 'bank', 'review')
  AND `category` <> 'Transfers';
--> statement-breakpoint
-- Demo data was seeded with an explicit 'Other', so it looks like your choice; refile it too.
UPDATE `transactions`
SET `category` = CASE WHEN `type` IN ('income', 'reward') THEN 'Income' ELSE 'Transfers' END
WHERE `source_type` = 'manual'
  AND `source_id` LIKE 'demo:%'
  AND `category` = 'Other'
  AND `type` IN ('income', 'reward', 'internal_transfer', 'credit_card_payment');
--> statement-breakpoint
-- The bank's doubt about a category no longer applies once the type decides it.
UPDATE `transactions`
SET `review` = 0, `review_reason` = NULL
WHERE `classification_source` = 'type'
  AND `type` IN ('income', 'reward', 'internal_transfer', 'credit_card_payment')
  AND `review_reason` = 'The bank was unsure about this category. Confirm it.';
--> statement-breakpoint
-- Fees, interest, and refunds or reimbursements with no merchant match were labelled 'keyword';
-- they come from the type, which is now its own source.
UPDATE `transactions`
SET `classification_source` = 'type'
WHERE `classification_source` = 'keyword'
  AND (
    (`type` IN ('fee', 'interest') AND `category` = 'Fees & Interest')
    OR (`type` IN ('refund', 'reimbursement') AND `category` = 'Other')
  );
