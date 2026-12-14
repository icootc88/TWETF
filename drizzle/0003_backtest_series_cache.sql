CREATE TABLE backtest_series (
  symbol TEXT PRIMARY KEY,
  dates TEXT NOT NULL DEFAULT '[]',
  adj TEXT NOT NULL DEFAULT '[]',
  fetched_at INTEGER NOT NULL
);
