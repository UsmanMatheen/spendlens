-- Plaid merchant identity (see PLAID_INTEGRATION.md, "Merchant identity", and AI_PIPELINE.md).
-- Nullable columns added with ALTER TABLE ADD: no table rewrite, no data change, every existing
-- row reads NULL. Rows learn their id when Plaid next reports them (added or modified); rules
-- learn theirs the next time you say "remember this" on a bank row that has one. Until then
-- everything matches and groups by merchant name exactly as before. The unique index allows
-- any number of NULLs, so existing text-only rules are unaffected.
ALTER TABLE `merchant_rules` ADD `merchant_entity_id` text;--> statement-breakpoint
CREATE UNIQUE INDEX `rule_entity` ON `merchant_rules` (`user_id`,`merchant_entity_id`);--> statement-breakpoint
ALTER TABLE `transactions` ADD `merchant_entity_id` text;--> statement-breakpoint
CREATE INDEX `tx_user_merchant_entity` ON `transactions` (`user_id`,`merchant_entity_id`);