// Turtle Trading (海龜法則) long-only engine, shared by the observe-page
// signal panel, the candlestick Donchian overlay, and the backtest tab.
//
// Original rules (Richard Dennis / William Eckhardt, as published in
// "Way of the Turtle"):
// - N = 20-day ATR with Wilder smoothing: N = (19 * prevN + TR) / 20.
// - System 1: enter on a break above the prior 20-day high, exit below
//   the prior 10-day low. System 2: 55-day high / 20-day low.
// - Stop: entry price - 2N; each added unit raises the whole-position
//   stop by 0.5N (simplified here and labeled as such in the UI).
// - Pyramid: add 1 unit every +0.5N, at most 4 units.
// - Unit size: shares = (account * risk%) / N, risk default 1%.
// - No fixed take-profit: the channel exit lets winners run.

import { computeMetrics, type Costs, type Metrics } from "./backtest-engine";

export interface Bar {
  date: string;
  open: number;
  high: number;
  low: number;
  close: number;
}

/** Fill missing OHLC with the close so close-only history still computes. */
export function barsFromHistory(
  history: { date: string; close: number; open: number | null; high: number | null; low: number | null }[],
): Bar[] {
  return history.map((p) => {
    const open = p.open ?? p.close;
    return {
      date: p.date,
      open,
      high: Math.max(p.high ?? p.close, open, p.close),
      low: Math.min(p.low ?? p.close, open, p.close),
      close: p.close,
    };
  });
}

/**
 * N (20-day Wilder ATR) for every bar. The first value is the mean of the
 * first `period` true ranges; before that, null. With fewer bars than the
 * period, falls back to the mean of available true ranges at the last bar
 * only via `latestN` — this series stays null so backtests warm up honestly.
 */
export function atrSeries(bars: Bar[], period = 20): (number | null)[] {
  const out: (number | null)[] = bars.map(() => null);
  const trs: number[] = bars.map((b, i) => {
    const prevClose = i > 0 ? (bars[i - 1]?.close ?? b.close) : b.close;
    return Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose));
  });
  if (bars.length <= period) return out;
  let n = 0;
  for (let i = 1; i <= period; i++) n += trs[i] ?? 0;
  n /= period;
  out[period] = n;
  for (let i = period + 1; i < bars.length; i++) {
    n = ((period - 1) * n + (trs[i] ?? 0)) / period;
    out[i] = n;
  }
  return out;
}

/** Latest N; with short history, mean of whatever true ranges exist. */
export function latestN(bars: Bar[], period = 20): { n: number; approx: boolean } | null {
  if (bars.length < 2) return null;
  const series = atrSeries(bars, period);
  const last = series.at(-1);
  if (last != null && last > 0) return { n: last, approx: false };
  let sum = 0;
  let count = 0;
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i] as Bar;
    const prevClose = bars[i - 1]?.close ?? b.close;
    sum += Math.max(b.high - b.low, Math.abs(b.high - prevClose), Math.abs(b.low - prevClose));
    count += 1;
  }
  if (count === 0 || sum <= 0) return null;
  return { n: sum / count, approx: true };
}

/**
 * Donchian channel for every bar: highest high / lowest low of the prior
 * `period` bars, excluding the bar itself — the levels a breakout today
 * must cross. Null until `period` prior bars exist.
 */
export function donchian(
  bars: Bar[],
  period: number,
): { upper: (number | null)[]; lower: (number | null)[] } {
  const upper: (number | null)[] = bars.map(() => null);
  const lower: (number | null)[] = bars.map(() => null);
  for (let i = period; i < bars.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let k = i - period; k < i; k++) {
      const b = bars[k] as Bar;
      if (b.high > hi) hi = b.high;
      if (b.low < lo) lo = b.low;
    }
    upper[i] = hi;
    lower[i] = lo;
  }
  return { upper, lower };
}

export type TurtleStatus = "trend55" | "trend20" | "exit" | "wait" | "nodata";

export interface TurtleSignal {
  price: number;
  bars: number;
  n: number | null;
  nApprox: boolean;
  /** N as % of price — daily volatility yardstick. */
  nPct: number | null;
  entry20: number | null;
  exit10: number | null;
  entry55: number | null;
  exit20: number | null;
  status: TurtleStatus;
  /** If entering at today's price: 2N stop and reference +2N/+4N levels. */
  stopIfEnter: number | null;
  refPlus2N: number | null;
  refPlus4N: number | null;
}

export function turtleSignal(bars: Bar[], price: number): TurtleSignal {
  const last = bars.length - 1;
  const level = (period: number, kind: "upper" | "lower"): number | null => {
    if (last < period) return null;
    const ch = donchian(bars, period);
    return (kind === "upper" ? ch.upper : ch.lower)[last] ?? null;
  };
  const entry20 = level(20, "upper");
  const exit10 = level(10, "lower");
  const entry55 = level(55, "upper");
  const exit20 = level(20, "lower");
  const nInfo = latestN(bars);
  const n = nInfo?.n ?? null;
  let status: TurtleStatus = "wait";
  if (entry20 == null && entry55 == null) status = "nodata";
  else if (entry55 != null && price > entry55) status = "trend55";
  else if (entry20 != null && price > entry20) status = "trend20";
  else if (exit10 != null && price < exit10) status = "exit";
  return {
    price,
    bars: bars.length,
    n,
    nApprox: nInfo?.approx ?? false,
    nPct: n != null && price > 0 ? (n / price) * 100 : null,
    entry20,
    exit10,
    entry55,
    exit20,
    status,
    stopIfEnter: n != null ? price - 2 * n : null,
    refPlus2N: n != null ? price + 2 * n : null,
    refPlus4N: n != null ? price + 4 * n : null,
  };
}

/** Unit size in shares for an account: (capital * risk%) / N. */
export function unitShares(capital: number, riskPct: number, n: number): number {
  if (n <= 0 || capital <= 0 || riskPct <= 0) return 0;
  return (capital * (riskPct / 100)) / n;
}

export interface TurtleParams {
  entryDays: number;
  exitDays: number;
  /** Stop distance in N multiples (original: 2). */
  stopMult: number;
  /** Risk per unit as % of account (original: 1). */
  riskPct: number;
  maxUnits: number;
}

export const TURTLE_SYSTEMS = {
  1: { entryDays: 20, exitDays: 10, label: "系統1（20日突破／10日出場）" },
  2: { entryDays: 55, exitDays: 20, label: "系統2（55日突破／20日出場）" },
} as const;

export interface TurtleFill {
  date: string;
  action: "進場" | "加碼" | "停損出場" | "通道出場" | "期末結算";
  price: number;
  shares: number;
  unitsAfter: number;
  note: string;
}

export interface RoundTrip {
  entryDate: string;
  exitDate: string;
  maxUnits: number;
  avgEntry: number;
  exitPrice: number;
  pnl: number;
  pnlPct: number;
  /** Holding length in trading days. */
  holdDays: number;
  reason: string;
  openEnded: boolean;
}

export interface TurtleResult {
  dates: string[];
  equity: number[];
  metrics: Metrics;
  fills: TurtleFill[];
  roundTrips: RoundTrip[];
  winRatePct: number | null;
  avgHoldDays: number | null;
  /** % of days holding a position. */
  exposurePct: number;
  cashLeftPct: number;
  /** True when the start index precedes channel/N warmup. */
  warmupDays: number;
}

/**
 * Long-only turtle backtest over daily bars (dividend-adjusted OHLC when
 * available). Fills are intraday-trigger based: a breakout fills at the
 * channel level (or the open on a gap through it), stops/exits likewise;
 * when stop and add trigger the same day, the exit wins (conservative).
 * Cash account, no margin: adds are capped by available cash, so with the
 * original 1% risk a low-N ETF may fill less than a full unit.
 */
export function simulateTurtle(
  bars: Bar[],
  start: number,
  end: number,
  capital: number,
  costs: Costs,
  params: TurtleParams,
): TurtleResult {
  const entryDays = Math.max(2, Math.round(params.entryDays));
  const exitDays = Math.max(2, Math.round(params.exitDays));
  const maxUnits = Math.max(1, Math.round(params.maxUnits));
  const buyRate = (costs.feePct + costs.slippagePct) / 100;
  const sellRate = (costs.feePct + costs.taxPct + costs.slippagePct) / 100;

  const nSeries = atrSeries(bars, 20);
  const entryCh = donchian(bars, entryDays).upper;
  const exitCh = donchian(bars, exitDays).lower;

  let cash = capital;
  let shares = 0;
  let units = 0;
  let stop = 0;
  let nextAdd = Infinity;
  let trip: { entryIdx: number; entryDate: string; costBasis: number; boughtShares: number; maxUnits: number } | null =
    null;
  const fills: TurtleFill[] = [];
  const roundTrips: RoundTrip[] = [];
  const equity: number[] = [];
  const dates: string[] = [];
  let exposedDays = 0;

  const buyUnit = (i: number, fillPrice: number, action: "進場" | "加碼", n: number): boolean => {
    const bar = bars[i] as Bar;
    const equityNow = cash + shares * fillPrice;
    const desired = unitShares(equityNow, params.riskPct, n);
    const affordable = cash / (fillPrice * (1 + buyRate));
    const bought = Math.min(desired, affordable);
    if (bought <= 0 || fillPrice <= 0) return false;
    // Skip dust adds when cash is nearly exhausted.
    if (action === "加碼" && bought * fillPrice < equityNow * 0.005) return false;
    cash -= bought * fillPrice * (1 + buyRate);
    shares += bought;
    units += 1;
    if (trip) {
      trip.costBasis += bought * fillPrice * (1 + buyRate);
      trip.boughtShares += bought;
      trip.maxUnits = Math.max(trip.maxUnits, units);
    }
    fills.push({
      date: bar.date,
      action,
      price: fillPrice,
      shares: bought,
      unitsAfter: units,
      note:
        bought < desired * 0.999
          ? `現金不足，單位縮小（原定 ${Math.round(desired).toLocaleString("zh-TW")} 股）`
          : action === "進場"
            ? `突破${entryDays}日高點`
            : `上漲0.5N加碼第${units}單位`,
    });
    return true;
  };

  const exitAll = (i: number, fillPrice: number, action: TurtleFill["action"], reason: string) => {
    const bar = bars[i] as Bar;
    const sold = shares;
    const proceeds = sold * fillPrice * (1 - sellRate);
    cash += proceeds;
    fills.push({ date: bar.date, action, price: fillPrice, shares: sold, unitsAfter: 0, note: reason });
    if (trip) {
      const pnl = proceeds - trip.costBasis;
      roundTrips.push({
        entryDate: trip.entryDate,
        exitDate: bar.date,
        maxUnits: trip.maxUnits,
        avgEntry: trip.boughtShares > 0 ? trip.costBasis / trip.boughtShares : fillPrice,
        exitPrice: fillPrice,
        pnl,
        pnlPct: trip.costBasis > 0 ? (pnl / trip.costBasis) * 100 : 0,
        holdDays: i - trip.entryIdx,
        reason,
        openEnded: action === "期末結算",
      });
    }
    shares = 0;
    units = 0;
    stop = 0;
    nextAdd = Infinity;
    trip = null;
  };

  for (let i = start; i <= end; i++) {
    const bar = bars[i] as Bar;
    const n = nSeries[i] ?? null;
    const entryLevel = entryCh[i] ?? null;
    const exitLevel = exitCh[i] ?? null;

    if (units > 0) {
      if (bar.low <= stop) {
        exitAll(i, Math.min(bar.open, stop), "停損出場", `觸及${params.stopMult}N停損 ${stop.toFixed(2)}`);
      } else if (exitLevel != null && bar.low < exitLevel) {
        exitAll(i, Math.min(bar.open, exitLevel), "通道出場", `跌破${exitDays}日低點 ${exitLevel.toFixed(2)}`);
      } else if (n != null) {
        while (units > 0 && units < maxUnits && bar.high >= nextAdd) {
          const fillPrice = Math.max(bar.open, nextAdd);
          if (!buyUnit(i, fillPrice, "加碼", n)) break;
          stop += 0.5 * n;
          nextAdd = fillPrice + 0.5 * n;
        }
      }
    } else if (n != null && entryLevel != null && bar.high > entryLevel) {
      const fillPrice = Math.max(bar.open, entryLevel);
      trip = { entryIdx: i, entryDate: bar.date, costBasis: 0, boughtShares: 0, maxUnits: 0 };
      if (buyUnit(i, fillPrice, "進場", n)) {
        stop = fillPrice - params.stopMult * n;
        nextAdd = fillPrice + 0.5 * n;
      } else {
        trip = null;
      }
    }

    if (units > 0) exposedDays += 1;
    let value = cash + shares * bar.close;
    if (costs.liquidate && i === end) value -= shares * bar.close * sellRate;
    equity.push(value);
    dates.push(bar.date);
  }

  const cashBeforeSettle = cash;
  // Mark an open position to the final close for trade statistics; the
  // equity curve already carries it at market value.
  if (units > 0 && end >= start) {
    const bar = bars[end] as Bar;
    exitAll(end, bar.close, "期末結算", "期末未平倉，以收盤價估值");
  }

  const wins = roundTrips.filter((t) => t.pnl > 0).length;
  return {
    dates,
    equity,
    metrics: computeMetrics(dates, equity, capital),
    fills,
    roundTrips,
    winRatePct: roundTrips.length > 0 ? (wins / roundTrips.length) * 100 : null,
    avgHoldDays:
      roundTrips.length > 0
        ? roundTrips.reduce((a, t) => a + t.holdDays, 0) / roundTrips.length
        : null,
    exposurePct: dates.length > 0 ? (exposedDays / dates.length) * 100 : 0,
    cashLeftPct: capital > 0 ? (cashBeforeSettle / capital) * 100 : 0,
    warmupDays: Math.max(0, Math.max(entryDays, 20) - start),
  };
}
