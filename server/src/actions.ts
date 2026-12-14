import {
defineAction,
refreshEach,
refreshStatus,
refreshStatusSchema,
z,
type ActionsModule,
type Ctx,
} from "@hatch/space-sdk";
import { eq } from "drizzle-orm";
import * as schema from "./schema";

export const SYMBOLS = ["0050", "006208", "0056", "00878", "00919", "00713", "00406A"] as const;
const REFRESH_KEY = "quotes";

const zoneSchema = z.object({
  z1Lo: z.number().positive(),
  z1Hi: z.number().positive(),
  z2Lo: z.number().positive(),
  z2Hi: z.number().positive(),
  z3Lo: z.number().positive(),
  z3Hi: z.number().positive(),
  trend: z.number().positive(),
});

export const Actions = {
  getDashboard: defineAction({
    description:
      "Returns cached quotes (price, daily change, as-of, ~13 months of daily closes) and any user-edited buy-zone overrides for the 7 tracked Taiwan ETFs, plus refresh status.",
    request: z.object({}),
    response: z.object({
      quotes: z.array(
        z.object({
          symbol: z.string(),
          price: z.number().nullable(),
          changePct: z.number().nullable(),
          asOf: z.string().nullable(),
          history: z.array(
            z.object({
              date: z.string(),
              close: z.number(),
              open: z.number().nullable(),
              high: z.number().nullable(),
              low: z.number().nullable(),
            }),
          ),
          fetchedAt: z.string(),
        }),
      ),
      zoneOverrides: z.array(z.object({ symbol: z.string() }).extend(zoneSchema.shape)),
      status: refreshStatusSchema,
    }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.quotes);
      const overrides = await db.select().from(schema.zoneOverrides);
      return {
        quotes: rows.map((r) => ({
          symbol: r.symbol,
          price: r.price,
          changePct: r.changePct,
          asOf: r.asOf,
          history: parseHistory(r.history),
          fetchedAt: r.fetchedAt.toISOString(),
        })),
        zoneOverrides: overrides.map((o) => ({
          symbol: o.symbol,
          z1Lo: o.z1Lo,
          z1Hi: o.z1Hi,
          z2Lo: o.z2Lo,
          z2Hi: o.z2Hi,
          z3Lo: o.z3Lo,
          z3Hi: o.z3Hi,
          trend: o.trend,
        })),
        status: await refreshStatus(ctx, REFRESH_KEY),
      };
    },
  }),

  refreshQuotes: defineAction({
    description:
      "Fetches the latest quote and daily price history for all 7 tracked Taiwan ETFs and caches them; a failed fetch keeps the previously stored quote.",
    request: z.object({}),
    response: z.object({ status: refreshStatusSchema }),
    async handler(ctx) {
      const status = await refreshAll(ctx);
      ctx.invalidateQueries();
      return { status };
    },
  }),

  saveZones: defineAction({
    description:
      "Saves user-edited staged buy-zone bounds and trend-confirm price for one ETF, overriding the 2026-12-14 report defaults.",
    request: z.object({ symbol: z.enum(SYMBOLS) }).extend(zoneSchema.shape),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const values = {
        symbol: args.symbol,
        z1Lo: args.z1Lo,
        z1Hi: args.z1Hi,
        z2Lo: args.z2Lo,
        z2Hi: args.z2Hi,
        z3Lo: args.z3Lo,
        z3Hi: args.z3Hi,
        trend: args.trend,
        updatedAt: new Date(),
      };
      await db
        .insert(schema.zoneOverrides)
        .values(values)
        .onConflictDoUpdate({ target: schema.zoneOverrides.symbol, set: values });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getBacktestData: defineAction({
    description:
      "Returns up to 10 years of daily dividend-and-split-adjusted OHLC bars (Yahoo Finance) for all 7 tracked Taiwan ETFs, cached in the database and refreshed when missing, stale over 24h, or force=true; a failed fetch keeps the previously cached series.",
    request: z.object({ force: z.boolean().optional() }),
    response: z.object({
      series: z.array(
        z.object({
          symbol: z.string(),
          dates: z.array(z.string()),
          adj: z.array(z.number()),
          open: z.array(z.number()),
          high: z.array(z.number()),
          low: z.array(z.number()),
          fetchedAt: z.string(),
        }),
      ),
      error: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      let rows = await db.select().from(schema.backtestSeries);
      const bySymbol = new Map(rows.map((r) => [r.symbol, r]));
      const stale =
        args.force === true ||
        SYMBOLS.some((s) => {
          const row = bySymbol.get(s);
          // Rows cached before adjusted OHLC existed have empty high/low;
          // treat them as stale so the turtle backtest self-heals.
          return (
            !row ||
            row.high === "[]" ||
            Date.now() - row.fetchedAt.getTime() > 24 * 3600 * 1000
          );
        });
      let error: string | null = null;
      if (stale) {
        const results = await Promise.allSettled(SYMBOLS.map((s) => fetchAdjustedSeries(s)));
        let failures = 0;
        for (const [i, result] of results.entries()) {
          const symbol = SYMBOLS[i]!;
          if (result.status === "fulfilled" && result.value.dates.length > 0) {
            const values = {
              symbol,
              dates: JSON.stringify(result.value.dates),
              adj: JSON.stringify(result.value.adj),
              open: JSON.stringify(result.value.open),
              high: JSON.stringify(result.value.high),
              low: JSON.stringify(result.value.low),
              fetchedAt: new Date(),
            };
            await db
              .insert(schema.backtestSeries)
              .values(values)
              .onConflictDoUpdate({ target: schema.backtestSeries.symbol, set: values });
          } else {
            failures += 1;
          }
        }
        if (failures > 0) {
          error =
            rows.length > 0
              ? "部分回測資料更新失敗，顯示的是上次抓到的歷史價格。"
              : "回測資料抓取失敗，請稍後再按「更新回測資料」。";
        }
        rows = await db.select().from(schema.backtestSeries);
      }
      const order = new Map(SYMBOLS.map((s, i) => [s, i]));
      return {
        series: rows
          .sort((a, b) => (order.get(a.symbol as (typeof SYMBOLS)[number]) ?? 99) - (order.get(b.symbol as (typeof SYMBOLS)[number]) ?? 99))
          .map((r) => ({
            symbol: r.symbol,
            dates: parseStringArray(r.dates),
            adj: parseNumberArray(r.adj),
            open: parseNumberArray(r.open),
            high: parseNumberArray(r.high),
            low: parseNumberArray(r.low),
            fetchedAt: r.fetchedAt.toISOString(),
          })),
        error,
      };
    },
  }),

  resetZones: defineAction({
    description: "Removes the user-edited buy zones for one ETF, restoring the 2026-12-14 report defaults.",
    request: z.object({ symbol: z.enum(SYMBOLS) }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.zoneOverrides).where(eq(schema.zoneOverrides.symbol, args.symbol));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
} satisfies ActionsModule;

function parseStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

function parseNumberArray(raw: string): number[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((v): v is number => typeof v === "number" && Number.isFinite(v))
      : [];
  } catch {
    return [];
  }
}

type HistoryPoint = {
  date: string;
  close: number;
  open: number | null;
  high: number | null;
  low: number | null;
};

// Yahoo Finance chart API: unadjusted daily OHLC bars (price levels
// comparable to the buy zones, and the source for the candlestick chart)
// plus the latest quote.
async function fetchYahooDaily(
  symbol: string,
  since: string,
): Promise<{
  price: number | null;
  changePct: number | null;
  asOf: string | null;
  points: HistoryPoint[];
}> {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}.TW` +
    `?range=2y&interval=1d&events=div%2Csplit`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`Yahoo Finance ${symbol} HTTP ${res.status}`);
  const json = (await res.json()) as {
    chart?: {
      result?: {
        meta?: {
          regularMarketPrice?: number;
          regularMarketChangePercent?: number;
          regularMarketTime?: number;
        };
        timestamp?: number[];
        indicators?: {
          quote?: {
            open?: (number | null)[];
            high?: (number | null)[];
            low?: (number | null)[];
            close?: (number | null)[];
          }[];
        };
      }[];
    };
  };
  const result = json.chart?.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const quote = result?.indicators?.quote?.[0];
  const round2 = (v: number | null | undefined): number | null =>
    v != null && Number.isFinite(v) && v > 0 ? Math.round(v * 100) / 100 : null;
  const points: HistoryPoint[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const close = round2(quote?.close?.[i]);
    if (ts == null || close == null) continue;
    // Yahoo stamps TW daily bars at 09:00 Asia/Taipei = 01:00 UTC same day,
    // so the UTC date is the Taipei trading date.
    const date = new Date(ts * 1000).toISOString().slice(0, 10);
    if (date < since) continue;
    const point: HistoryPoint = {
      date,
      close,
      open: round2(quote?.open?.[i]),
      high: round2(quote?.high?.[i]),
      low: round2(quote?.low?.[i]),
    };
    if (points.at(-1)?.date === date) {
      points[points.length - 1] = point;
    } else {
      points.push(point);
    }
  }
  const meta = result?.meta;
  return {
    price: meta?.regularMarketPrice ?? points.at(-1)?.close ?? null,
    changePct: meta?.regularMarketChangePercent ?? null,
    asOf: meta?.regularMarketTime
      ? new Date(meta.regularMarketTime * 1000).toISOString()
      : null,
    points,
  };
}

// Yahoo Finance chart API: daily bars with dividend+split adjusted closes,
// plus open/high/low scaled by the same adjustment factor (adjclose/close)
// so turtle channel/ATR levels sit on the adjusted basis.
// range=10y (not max/period1=0) because Yahoo's pre-2014 0050.TW series is
// not split-adjusted and would inject a fake -75% jump into backtests.
async function fetchAdjustedSeries(
  symbol: string,
): Promise<{ dates: string[]; adj: number[]; open: number[]; high: number[]; low: number[] }> {
  const url =
    `https://query1.finance.yahoo.com/v8/finance/chart/${symbol}.TW` +
    `?range=10y&interval=1d&events=div%2Csplit`;
  const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" } });
  if (!res.ok) throw new Error(`Yahoo Finance ${symbol} HTTP ${res.status}`);
  const json = (await res.json()) as {
    chart?: {
      result?: {
        timestamp?: number[];
        indicators?: {
          adjclose?: { adjclose?: (number | null)[] }[];
          quote?: {
            open?: (number | null)[];
            high?: (number | null)[];
            low?: (number | null)[];
            close?: (number | null)[];
          }[];
        };
      }[];
    };
  };
  const result = json.chart?.result?.[0];
  const timestamps = result?.timestamp ?? [];
  const adjclose = result?.indicators?.adjclose?.[0]?.adjclose ?? [];
  const quote = result?.indicators?.quote?.[0];
  const round4 = (v: number) => Math.round(v * 10000) / 10000;
  const dates: string[] = [];
  const adj: number[] = [];
  const open: number[] = [];
  const high: number[] = [];
  const low: number[] = [];
  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const value = adjclose[i];
    if (ts == null || value == null || !Number.isFinite(value) || value <= 0) continue;
    // Yahoo stamps TW daily bars at 09:00 Asia/Taipei = 01:00 UTC same day,
    // so the UTC date is the Taipei trading date.
    const date = new Date(ts * 1000).toISOString().slice(0, 10);
    const close = quote?.close?.[i];
    const factor = close != null && close > 0 ? value / close : 1;
    const scaled = (v: number | null | undefined): number =>
      v != null && Number.isFinite(v) && v > 0 ? round4(v * factor) : round4(value);
    const o = scaled(quote?.open?.[i]);
    const h = Math.max(scaled(quote?.high?.[i]), o, round4(value));
    const l = Math.min(scaled(quote?.low?.[i]), o, round4(value));
    if (dates.at(-1) === date) {
      adj[adj.length - 1] = round4(value);
      open[open.length - 1] = o;
      high[high.length - 1] = h;
      low[low.length - 1] = l;
    } else {
      dates.push(date);
      adj.push(round4(value));
      open.push(o);
      high.push(h);
      low.push(l);
    }
  }
  if (dates.length === 0) throw new Error(`Yahoo Finance ${symbol} 無歷史資料`);
  return { dates, adj, open, high, low };
}

function parseHistory(raw: string): HistoryPoint[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const numOrNull = (v: unknown): number | null =>
      typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
    const points: HistoryPoint[] = [];
    for (const p of parsed) {
      if (typeof p !== "object" || p === null) continue;
      const rec = p as Record<string, unknown>;
      if (typeof rec.date !== "string" || typeof rec.close !== "number") continue;
      // Rows cached before OHLC existed simply carry null open/high/low;
      // the client auto-refreshes once to backfill them.
      points.push({
        date: rec.date,
        close: rec.close,
        open: numOrNull(rec.open),
        high: numOrNull(rec.high),
        low: numOrNull(rec.low),
      });
    }
    return points;
  } catch {
    return [];
  }
}

function refreshAll(ctx: Ctx) {
  const db = ctx.db<typeof schema>();
  const since = new Date(Date.now() - 400 * 24 * 3600 * 1000).toISOString().slice(0, 10);
  return refreshEach(ctx, REFRESH_KEY, {
    items: SYMBOLS.map((symbol) => ({ symbol })),
    itemKey: (item) => item.symbol,
    label: "ETF 報價",
    fetch: async (item, signal) => {
      signal.throwIfAborted();
      let price: number | null = null;
      let changePct: number | null = null;
      let asOf: string | null = null;
      let points: HistoryPoint[] = [];
      try {
        const result = await ctx.tool.finance_ticker(`${item.symbol}.TW`, {
          interval: "1d",
          since,
        });
        const instrument = result.content.instrument;
        if (instrument && instrument.price != null) {
          price = instrument.price;
          changePct = instrument.change_percent ?? null;
          asOf = instrument.as_of ?? null;
          points = (instrument.history?.points ?? [])
            .filter((p): p is { date: string; close: number } => p.date != null && p.close != null)
            .map((p) => ({
              date: p.date.slice(0, 10),
              close: p.close,
              open: null,
              high: null,
              low: null,
            }));
        }
      } catch {
        // Fall through to the Yahoo supplement below.
      }
      // Yahoo Finance daily bars carry open/high/low (finance_ticker history
      // is close-only, and empty for 00919/00406A), so prefer Yahoo history
      // for the candlestick chart whenever it is long enough; it is also the
      // full quote fallback if finance_ticker failed.
      try {
        const yahoo = await fetchYahooDaily(item.symbol, since);
        if (yahoo.points.length >= 20 || yahoo.points.length > points.length) {
          points = yahoo.points;
        }
        price ??= yahoo.price;
        changePct ??= yahoo.changePct;
        asOf ??= yahoo.asOf;
      } catch {
        // Keep whatever finance_ticker gave us.
      }
      if (price == null) {
        throw new Error(`查不到 ${item.symbol} 報價`);
      }
      // Append today's price if history ends before the quote date.
      const asOfDate = asOf?.slice(0, 10);
      if (asOfDate && points.at(-1)?.date !== asOfDate) {
        points.push({ date: asOfDate, close: price, open: null, high: null, low: null });
      }
      return { price, changePct, asOf, history: JSON.stringify(points) };
    },
    save: async (item, data) => {
      const values = { symbol: item.symbol, ...data, fetchedAt: new Date() };
      await db
        .insert(schema.quotes)
        .values(values)
        .onConflictDoUpdate({ target: schema.quotes.symbol, set: values });
    },
  });
}
