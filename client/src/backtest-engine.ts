// Backtest engine: pure functions over daily dividend+split-adjusted closes
// (Yahoo Finance adjclose). Dividends are therefore assumed reinvested;
// cash awaiting investment earns 0%. All strategies are buy-only entry
// plans (no sell signals), matching the staged buy-zone discipline.

export interface Series {
  symbol: string;
  dates: string[];
  adj: number[];
}

export interface Costs {
  /** 手續費 %（買進與賣出） */
  feePct: number;
  /** 證交稅 %（僅賣出；ETF 為 0.1%） */
  taxPct: number;
  /** 滑點 %（買進與賣出） */
  slippagePct: number;
  /** 期末假設全部賣出，計入賣出費用與證交稅 */
  liquidate: boolean;
}

export interface StagedParams {
  /** 第二批觸發：較第一批價格跌幅 %；第三批為兩倍跌幅 */
  dropPct: number;
  /** RSI 上限門檻；null = 不啟用 */
  rsiGate: number | null;
  /** 跌不到時，6/12 個月後站上 20 日線就買進下一批 */
  trendFallback: boolean;
}

export interface Trade {
  date: string;
  label: string;
  price: number;
  amount: number;
  shares: number;
}

export interface Metrics {
  totalPct: number;
  cagrPct: number | null;
  maxDdPct: number;
  volPct: number | null;
  sharpe: number | null;
  finalValue: number;
}

export interface SimResult {
  dates: string[];
  equity: number[];
  trades: Trade[];
  cashLeftPct: number;
  metrics: Metrics;
}

export type StrategyKind = "staged" | "lump" | "dca";

export const STRATEGY_LABEL: Record<StrategyKind, string> = {
  staged: "三批分批",
  lump: "一次買進",
  dca: "定期定額",
};

interface Indicators {
  ma20: (number | null)[];
  rsi: (number | null)[];
}

const indicatorCache = new WeakMap<Series, Indicators>();

function indicators(series: Series): Indicators {
  const cached = indicatorCache.get(series);
  if (cached) return cached;
  const p = series.adj;
  const ma20: (number | null)[] = p.map((_, i) => {
    if (i < 19) return null;
    let sum = 0;
    for (let k = i - 19; k <= i; k++) sum += p[k] ?? 0;
    return sum / 20;
  });
  // Simple 14-day RSI, same definition as the ETF cards in App.tsx.
  const rsi: (number | null)[] = p.map((_, i) => {
    if (i < 14) return null;
    let gain = 0;
    let loss = 0;
    for (let k = i - 13; k <= i; k++) {
      const diff = (p[k] ?? 0) - (p[k - 1] ?? 0);
      if (diff > 0) gain += diff;
      else loss -= diff;
    }
    if (loss === 0) return 100;
    return 100 - 100 / (1 + gain / loss);
  });
  const result = { ma20, rsi };
  indicatorCache.set(series, result);
  return result;
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Index range for a lookback in years (null = all available data). */
export function rangeForYears(series: Series, years: number | null): { start: number; end: number } {
  const end = series.dates.length - 1;
  if (years == null || end <= 0) return { start: 0, end: Math.max(0, end) };
  const target = addDays(series.dates[end] ?? "", -Math.round(years * 365.25));
  let start = series.dates.findIndex((d) => d >= target);
  if (start < 0) start = 0;
  return { start, end };
}

export function computeMetrics(dates: string[], equity: number[], capital: number): Metrics {
  const finalValue = equity.at(-1) ?? capital;
  const totalPct = capital > 0 ? (finalValue / capital - 1) * 100 : 0;
  const first = dates[0];
  const last = dates.at(-1);
  const years =
    first && last
      ? (new Date(`${last}T00:00:00Z`).getTime() - new Date(`${first}T00:00:00Z`).getTime()) /
        (365.25 * 24 * 3600 * 1000)
      : 0;
  const cagrPct =
    years >= 0.9 && finalValue > 0 && capital > 0
      ? (Math.pow(finalValue / capital, 1 / years) - 1) * 100
      : null;
  let peak = equity[0] ?? capital;
  let maxDdPct = 0;
  for (const v of equity) {
    if (v > peak) peak = v;
    if (peak > 0) maxDdPct = Math.min(maxDdPct, (v / peak - 1) * 100);
  }
  const returns: number[] = [];
  for (let i = 1; i < equity.length; i++) {
    const prev = equity[i - 1] ?? 0;
    if (prev > 0) returns.push((equity[i] ?? 0) / prev - 1);
  }
  let volPct: number | null = null;
  let sharpe: number | null = null;
  if (returns.length >= 20) {
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance = returns.reduce((a, r) => a + (r - mean) ** 2, 0) / returns.length;
    const dailySd = Math.sqrt(variance);
    volPct = dailySd * Math.sqrt(252) * 100;
    // Risk-free rate assumed 0%.
    sharpe = dailySd > 0 ? (mean / dailySd) * Math.sqrt(252) : null;
  }
  return { totalPct, cagrPct, maxDdPct, volPct, sharpe, finalValue };
}

export function simulate(
  kind: StrategyKind,
  series: Series,
  start: number,
  end: number,
  capital: number,
  costs: Costs,
  staged: StagedParams,
): SimResult {
  const { dates, adj } = series;
  const { ma20, rsi } = indicators(series);
  const buyRate = (costs.feePct + costs.slippagePct) / 100;
  const sellRate = (costs.feePct + costs.taxPct + costs.slippagePct) / 100;
  let cash = capital;
  let shares = 0;
  const trades: Trade[] = [];
  const equity: number[] = [];
  const outDates: string[] = [];

  const buy = (i: number, amount: number, label: string) => {
    const price = adj[i] ?? 0;
    const spend = Math.min(amount, cash);
    if (price <= 0 || spend <= 0) return;
    const bought = (spend * (1 - buyRate)) / price;
    cash -= spend;
    shares += bought;
    trades.push({ date: dates[i] ?? "", label, price, amount: spend, shares: bought });
  };

  // DCA: equal installments on the first trading day of each month,
  // at most 12 installments (fully invested within the first year).
  const dcaDays = new Set<number>();
  if (kind === "dca") {
    const seenMonths = new Set<string>();
    for (let i = start; i <= end && dcaDays.size < 12; i++) {
      const month = (dates[i] ?? "").slice(0, 7);
      if (!seenMonths.has(month)) {
        seenMonths.add(month);
        dcaDays.add(i);
      }
    }
  }

  const refPrice = adj[start] ?? 0;
  const startDate = dates[start] ?? "";
  const deadline2 = addDays(startDate, 183);
  const deadline3 = addDays(startDate, 365);
  let batch = 0;

  for (let i = start; i <= end; i++) {
    const price = adj[i] ?? 0;
    const date = dates[i] ?? "";
    if (kind === "lump" && i === start) {
      buy(i, capital, "一次買進");
    } else if (kind === "dca" && dcaDays.has(i)) {
      buy(i, capital / Math.max(1, dcaDays.size), `定期定額 ${trades.length + 1}/${dcaDays.size}`);
    } else if (kind === "staged") {
      if (i === start) {
        buy(i, capital * 0.3, "第一批 30%");
        batch = 1;
      } else if (batch === 1 || batch === 2) {
        const drop = staged.dropPct * batch; // batch2: 1x drop, batch3: 2x drop
        const rsiOk = staged.rsiGate == null || (rsi[i] != null && (rsi[i] as number) <= staged.rsiGate);
        const dip = refPrice > 0 && price <= refPrice * (1 - drop / 100) && rsiOk;
        const deadline = batch === 1 ? deadline2 : deadline3;
        const trend =
          staged.trendFallback && date >= deadline && ma20[i] != null && price > (ma20[i] as number);
        if (dip || trend) {
          const label =
            batch === 1
              ? `第二批 40%${trend && !dip ? "（趨勢確認）" : ""}`
              : `第三批 30%${trend && !dip ? "（趨勢確認）" : ""}`;
          buy(i, capital * (batch === 1 ? 0.4 : 0.3), label);
          batch += 1;
        }
      }
    }
    let value = cash + shares * price;
    if (costs.liquidate && i === end) value -= shares * price * sellRate;
    equity.push(value);
    outDates.push(date);
  }

  return {
    dates: outDates,
    equity,
    trades,
    cashLeftPct: capital > 0 ? (cash / capital) * 100 : 0,
    metrics: computeMetrics(outDates, equity, capital),
  };
}

export interface MatrixCell {
  dropPct: number;
  rsiGate: number | null;
  metrics: Metrics;
  cashLeftPct: number;
}

export function parameterMatrix(
  series: Series,
  start: number,
  end: number,
  capital: number,
  costs: Costs,
  trendFallback: boolean,
): MatrixCell[] {
  const cells: MatrixCell[] = [];
  for (const rsiGate of [null, 35, 30, 25] as (number | null)[]) {
    for (const dropPct of [5, 10, 15]) {
      const result = simulate("staged", series, start, end, capital, costs, {
        dropPct,
        rsiGate,
        trendFallback,
      });
      cells.push({ dropPct, rsiGate, metrics: result.metrics, cashLeftPct: result.cashLeftPct });
    }
  }
  return cells;
}

export interface SegmentRow {
  label: string;
  startDate: string;
  endDate: string;
  regime: "多頭" | "空頭" | "盤整";
  stagedPct: number;
  lumpPct: number;
  dcaPct: number;
  stagedMaxDdPct: number;
  lumpMaxDdPct: number;
}

/**
 * Walk-forward style check with fixed parameters: start a fresh plan every
 * January and hold for `windowYears`, so the rule is judged across many
 * entry dates and market regimes instead of one lucky start.
 */
export function segmentCheck(
  series: Series,
  windowYears: number,
  capital: number,
  costs: Costs,
  staged: StagedParams,
): SegmentRow[] {
  const rows: SegmentRow[] = [];
  const lastDate = series.dates.at(-1) ?? "";
  const firstYear = Number((series.dates[0] ?? "2000").slice(0, 4));
  const lastYear = Number(lastDate.slice(0, 4));
  for (let year = firstYear; year <= lastYear; year++) {
    const start = series.dates.findIndex((d) => d >= `${year}-01-01`);
    if (start < 0) continue;
    const windowEnd = addDays(series.dates[start] ?? "", Math.round(windowYears * 365.25));
    if (windowEnd > lastDate) continue;
    let end = start;
    while (end + 1 < series.dates.length && (series.dates[end + 1] ?? "") <= windowEnd) end += 1;
    if (end - start < 60) continue;
    const stagedResult = simulate("staged", series, start, end, capital, costs, staged);
    const lumpResult = simulate("lump", series, start, end, capital, costs, staged);
    const dcaResult = simulate("dca", series, start, end, capital, costs, staged);
    const lumpPct = lumpResult.metrics.totalPct;
    rows.push({
      label: `${year} 年進場`,
      startDate: series.dates[start] ?? "",
      endDate: series.dates[end] ?? "",
      regime: lumpPct > 20 ? "多頭" : lumpPct < -10 ? "空頭" : "盤整",
      stagedPct: stagedResult.metrics.totalPct,
      lumpPct,
      dcaPct: dcaResult.metrics.totalPct,
      stagedMaxDdPct: stagedResult.metrics.maxDdPct,
      lumpMaxDdPct: lumpResult.metrics.maxDdPct,
    });
  }
  return rows;
}

export type Rebalance = "none" | "yearly" | "quarterly" | "monthly";

export interface PortfolioResult {
  dates: string[];
  equity: number[];
  metrics: Metrics;
  rebalanceCount: number;
  totalCost: number;
  components: { symbol: string; equity: number[]; metrics: Metrics }[];
}

export function simulatePortfolio(
  seriesBySymbol: Map<string, Series>,
  weights: Record<string, number>,
  years: number | null,
  capital: number,
  costs: Costs,
  rebalance: Rebalance,
): PortfolioResult | null {
  const symbols = Object.keys(weights).filter((s) => (weights[s] ?? 0) > 0 && seriesBySymbol.has(s));
  if (symbols.length === 0) return null;
  const totalWeight = symbols.reduce((a, s) => a + (weights[s] ?? 0), 0);
  const target = new Map(symbols.map((s) => [s, (weights[s] ?? 0) / totalWeight]));

  const priceMaps = new Map<string, Map<string, number>>();
  let latestStart = "";
  let earliestEnd = "9999-12-31";
  for (const s of symbols) {
    const series = seriesBySymbol.get(s) as Series;
    const map = new Map<string, number>();
    series.dates.forEach((d, i) => map.set(d, series.adj[i] ?? 0));
    priceMaps.set(s, map);
    const first = series.dates[0] ?? "";
    const last = series.dates.at(-1) ?? "";
    if (first > latestStart) latestStart = first;
    if (last < earliestEnd) earliestEnd = last;
  }
  const periodStart = years == null ? latestStart : addDays(earliestEnd, -Math.round(years * 365.25));
  const startDate = periodStart > latestStart ? periodStart : latestStart;

  const base = seriesBySymbol.get(symbols[0] as string) as Series;
  const dates = base.dates.filter(
    (d) => d >= startDate && d <= earliestEnd && symbols.every((s) => priceMaps.get(s)?.has(d)),
  );
  if (dates.length < 10) return null;

  const buyRate = (costs.feePct + costs.slippagePct) / 100;
  const sellRate = (costs.feePct + costs.taxPct + costs.slippagePct) / 100;
  const priceAt = (s: string, d: string) => priceMaps.get(s)?.get(d) ?? 0;

  const shares = new Map<string, number>();
  let totalCost = 0;
  let rebalanceCount = 0;
  const firstDate = dates[0] as string;
  for (const s of symbols) {
    const amount = capital * (target.get(s) ?? 0);
    const cost = amount * buyRate;
    totalCost += cost;
    shares.set(s, (amount - cost) / priceAt(s, firstDate));
  }

  const isRebalanceDay = (prev: string, curr: string): boolean => {
    if (rebalance === "none") return false;
    if (rebalance === "monthly") return prev.slice(0, 7) !== curr.slice(0, 7);
    if (rebalance === "yearly") return prev.slice(0, 4) !== curr.slice(0, 4);
    const quarter = (d: string) => `${d.slice(0, 4)}-${Math.floor((Number(d.slice(5, 7)) - 1) / 3)}`;
    return quarter(prev) !== quarter(curr);
  };

  const equity: number[] = [];
  for (let i = 0; i < dates.length; i++) {
    const date = dates[i] as string;
    if (i > 0 && isRebalanceDay(dates[i - 1] as string, date)) {
      const total = symbols.reduce((a, s) => a + (shares.get(s) ?? 0) * priceAt(s, date), 0);
      let cost = 0;
      for (const s of symbols) {
        const currentValue = (shares.get(s) ?? 0) * priceAt(s, date);
        const diff = total * (target.get(s) ?? 0) - currentValue;
        cost += diff >= 0 ? diff * buyRate : -diff * sellRate;
      }
      totalCost += cost;
      rebalanceCount += 1;
      const net = total - cost;
      for (const s of symbols) {
        shares.set(s, (net * (target.get(s) ?? 0)) / priceAt(s, date));
      }
    }
    let value = symbols.reduce((a, s) => a + (shares.get(s) ?? 0) * priceAt(s, date), 0);
    if (costs.liquidate && i === dates.length - 1) value *= 1 - sellRate;
    equity.push(value);
  }

  const components = symbols.map((s) => {
    const startPrice = priceAt(s, firstDate);
    const bought = (capital * (1 - buyRate)) / startPrice;
    const compEquity = dates.map((d, i) => {
      let value = bought * priceAt(s, d);
      if (costs.liquidate && i === dates.length - 1) value *= 1 - sellRate;
      return value;
    });
    return { symbol: s, equity: compEquity, metrics: computeMetrics(dates, compEquity, capital) };
  });

  return {
    dates,
    equity,
    metrics: computeMetrics(dates, equity, capital),
    rebalanceCount,
    totalCost,
    components,
  };
}

/** Downsample an equity curve for chart rendering, keeping the last point. */
export function sampleCurve(dates: string[], equity: number[], maxPoints = 400): { date: string; value: number }[] {
  if (dates.length <= maxPoints) return dates.map((date, i) => ({ date, value: equity[i] ?? 0 }));
  const step = Math.ceil(dates.length / maxPoints);
  const out: { date: string; value: number }[] = [];
  for (let i = 0; i < dates.length; i += step) out.push({ date: dates[i] ?? "", value: equity[i] ?? 0 });
  const lastDate = dates.at(-1) ?? "";
  if (out.at(-1)?.date !== lastDate) out.push({ date: lastDate, value: equity.at(-1) ?? 0 });
  return out;
}
