import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const quotes = sqliteTable("quotes", {
  symbol: text("symbol").primaryKey(),
  price: real("price"),
  changePct: real("change_pct"),
  asOf: text("as_of"),
  history: text("history").notNull().default("[]"),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
});

// Long daily adjusted history (Yahoo Finance, dividend+split adjusted)
// cached for client-side backtests; dates/adj/open/high/low are parallel
// JSON arrays. Open/high/low carry the same adjustment factor as adj
// (adjclose / close) so turtle Donchian/ATR levels match the close basis.
export const backtestSeries = sqliteTable("backtest_series", {
  symbol: text("symbol").primaryKey(),
  dates: text("dates").notNull().default("[]"),
  adj: text("adj").notNull().default("[]"),
  open: text("open").notNull().default("[]"),
  high: text("high").notNull().default("[]"),
  low: text("low").notNull().default("[]"),
  fetchedAt: integer("fetched_at", { mode: "timestamp_ms" }).notNull(),
});

export const zoneOverrides = sqliteTable("zone_overrides", {
  symbol: text("symbol").primaryKey(),
  z1Lo: real("z1_lo").notNull(),
  z1Hi: real("z1_hi").notNull(),
  z2Lo: real("z2_lo").notNull(),
  z2Hi: real("z2_hi").notNull(),
  z3Lo: real("z3_lo").notNull(),
  z3Hi: real("z3_hi").notNull(),
  trend: real("trend").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull(),
});
