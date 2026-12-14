ALTER TABLE backtest_series ADD COLUMN open TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE backtest_series ADD COLUMN high TEXT NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE backtest_series ADD COLUMN low TEXT NOT NULL DEFAULT '[]';
