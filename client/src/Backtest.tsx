import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { api } from "./api";
import { ETFS } from "./data";
import {
  parameterMatrix, rangeForYears, segmentCheck, simulate, simulatePortfolio,
  STRATEGY_LABEL,
  type Costs, type Metrics, type Rebalance, type Series, type SimResult, type StrategyKind,
} from "./backtest-engine";
import { simulateTurtle, TURTLE_SYSTEMS, type Bar } from "./turtle";

const fmt = (n: number, d = 2) =>
  n.toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n: number | null, d = 1) => (n == null ? "—" : `${n >= 0 ? "+" : ""}${n.toFixed(d)}%`);
const wan = (n: number) => `${fmt(n / 10000, 1)} 萬`;

const STRATEGY_COLOR: Record<StrategyKind, string> = {
  staged: "var(--accent)",
  lump: "var(--up)",
  dca: "var(--warn)",
};
const PORTFOLIO_COLORS: Record<string, string> = {
  "0050": "var(--accent)",
  "00878": "var(--up)",
  "00713": "var(--down)",
  "00406A": "var(--warn)",
};
const PORTFOLIO_SYMBOLS = ["0050", "00878", "00713", "00406A"];
const PORTFOLIO_PRESETS: { name: string; weights: Record<string, number> }[] = [
  { name: "成長型", weights: { "0050": 70, "00878": 20, "00713": 10, "00406A": 0 } },
  { name: "均衡型", weights: { "0050": 50, "00878": 30, "00713": 20, "00406A": 0 } },
  { name: "現金流型", weights: { "0050": 20, "00878": 40, "00713": 30, "00406A": 10 } },
];

function Chips<T extends string | number | null>({
  label, options, value, onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div>
      <p className="text-xs text-[var(--dim)]">{label}</p>
      <div className="mt-1 flex flex-wrap gap-1.5" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            aria-pressed={value === o.value}
            aria-label={`${label} ${o.label}`}
            onClick={() => onChange(o.value)}
            className={`rounded-full px-3 py-1.5 text-sm ${
              value === o.value
                ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                : "bg-[var(--surface2)] text-[var(--dim)]"
            }`}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function NumberField({
  label, value, onChange, step, min, max, suffix,
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step: number;
  min: number;
  max: number;
  suffix: string;
}) {
  return (
    <label className="text-xs text-[var(--dim)]">
      {label}
      <span className="mt-0.5 flex items-center gap-1">
        <input
          aria-label={label}
          type="number"
          inputMode="decimal"
          value={Number.isFinite(value) ? value : ""}
          step={step}
          min={min}
          max={max}
          onChange={(e) => onChange(Number(e.target.value))}
          className="num w-24 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
        />
        <span>{suffix}</span>
      </span>
    </label>
  );
}

function mergeCurves(
  dates: string[],
  curves: { key: string; equity: number[] }[],
): Record<string, number | string>[] {
  const step = Math.max(1, Math.ceil(dates.length / 400));
  const rows: Record<string, number | string>[] = [];
  for (let i = 0; i < dates.length; i += step) {
    const row: Record<string, number | string> = { date: dates[i] ?? "" };
    for (const c of curves) row[c.key] = (c.equity[i] ?? 0) / 10000;
    rows.push(row);
  }
  const last = dates.length - 1;
  if (last >= 0 && rows.at(-1)?.date !== dates[last]) {
    const row: Record<string, number | string> = { date: dates[last] ?? "" };
    for (const c of curves) row[c.key] = (c.equity[last] ?? 0) / 10000;
    rows.push(row);
  }
  return rows;
}

function EquityChart({
  data, lines,
}: {
  data: Record<string, number | string>[];
  lines: { key: string; name: string; color: string; width?: number }[];
}) {
  return (
    <div className="mt-3 h-64">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
          <XAxis
            dataKey="date"
            tick={{ fontSize: 11, fill: "var(--dim)" }}
            minTickGap={50}
            tickFormatter={(d: string) => d.slice(2, 7)}
          />
          <YAxis
            domain={["auto", "auto"]}
            tick={{ fontSize: 11, fill: "var(--dim)" }}
            width={52}
            tickFormatter={(v: number) => `${fmt(v, 0)}萬`}
          />
          <Tooltip
            formatter={(value: number, name: string) => [`${fmt(value, 1)} 萬`, name]}
            contentStyle={{
              background: "var(--surface)",
              border: "1px solid var(--border)",
              borderRadius: 10,
              color: "var(--text)",
            }}
          />
          <Legend wrapperStyle={{ fontSize: 13 }} />
          {lines.map((l) => (
            <Line
              key={l.key}
              type="monotone"
              dataKey={l.key}
              name={l.name}
              stroke={l.color}
              strokeWidth={l.width ?? 1.6}
              dot={false}
            />
          ))}
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}

const METRIC_ROWS: { label: string; get: (r: SimResult) => string }[] = [
  { label: "期末資產", get: (r) => wan(r.metrics.finalValue) },
  { label: "總報酬", get: (r) => pct(r.metrics.totalPct) },
  { label: "年化報酬", get: (r) => pct(r.metrics.cagrPct) },
  { label: "最大回撤", get: (r) => pct(r.metrics.maxDdPct) },
  { label: "波動率", get: (r) => (r.metrics.volPct == null ? "—" : `${r.metrics.volPct.toFixed(1)}%`) },
  { label: "夏普比率", get: (r) => (r.metrics.sharpe == null ? "—" : r.metrics.sharpe.toFixed(2)) },
  { label: "未投入現金", get: (r) => `${r.cashLeftPct.toFixed(0)}%` },
  { label: "交易次數", get: (r) => String(r.trades.length) },
];

export function BacktestView({
  selected, onSelect,
}: {
  selected: string;
  onSelect: (symbol: string) => void;
}) {
  const queryClient = useQueryClient();
  const [years, setYears] = useState<number | null>(5);
  const [capitalWan, setCapitalWan] = useState(100);
  const [feePct, setFeePct] = useState(0.1425);
  const [taxPct, setTaxPct] = useState(0.1);
  const [slippagePct, setSlippagePct] = useState(0.05);
  const [liquidate, setLiquidate] = useState(false);
  const [dropPct, setDropPct] = useState(7);
  const [rsiGate, setRsiGate] = useState<number | null>(null);
  const [trendFallback, setTrendFallback] = useState(true);
  const [tradeKind, setTradeKind] = useState<StrategyKind>("staged");
  const [matrixMetric, setMatrixMetric] = useState<"cagr" | "total" | "sharpe" | "mdd">("cagr");
  const [segmentYears, setSegmentYears] = useState(2);
  const [weights, setWeights] = useState<Record<string, number>>({ ...PORTFOLIO_PRESETS[1]!.weights });
  const [rebalance, setRebalance] = useState<Rebalance>("yearly");
  const [turtleSystem, setTurtleSystem] = useState<1 | 2>(1);
  const [tEntryDays, setTEntryDays] = useState(20);
  const [tExitDays, setTExitDays] = useState(10);
  const [tStopMult, setTStopMult] = useState(2);
  const [tRiskPct, setTRiskPct] = useState(1);
  const [tMaxUnits, setTMaxUnits] = useState(4);

  const dataQuery = useQuery({
    queryKey: ["backtest-data"],
    queryFn: () => api.getBacktestData({}),
    staleTime: 3600 * 1000,
  });
  const refresh = useMutation({
    mutationFn: () => api.getBacktestData({ force: true }),
    onSuccess: (data) => queryClient.setQueryData(["backtest-data"], data),
  });

  const seriesBySymbol = useMemo(() => {
    const map = new Map<string, Series>();
    for (const s of dataQuery.data?.series ?? []) {
      if (s.dates.length > 0) map.set(s.symbol, { symbol: s.symbol, dates: s.dates, adj: s.adj });
    }
    return map;
  }, [dataQuery.data]);

  // Adjusted OHLC bars for the turtle backtest; falls back to close-only
  // bars (high=low=close) if an older cache lacks open/high/low.
  const barsBySymbol = useMemo(() => {
    const map = new Map<string, { bars: Bar[]; hasOhlc: boolean }>();
    for (const s of dataQuery.data?.series ?? []) {
      if (s.dates.length === 0) continue;
      const hasOhlc = s.high.length === s.dates.length && s.low.length === s.dates.length;
      const bars = s.dates.map((date, i) => {
        const close = s.adj[i] ?? 0;
        const open = hasOhlc ? (s.open[i] ?? close) : close;
        return {
          date,
          open,
          high: hasOhlc ? Math.max(s.high[i] ?? close, open, close) : close,
          low: hasOhlc ? Math.min(s.low[i] ?? close, open, close) : close,
          close,
        };
      });
      map.set(s.symbol, { bars, hasOhlc });
    }
    return map;
  }, [dataQuery.data]);

  const capital = Math.max(1, capitalWan || 0) * 10000;
  const costs: Costs = {
    feePct: Math.max(0, feePct || 0),
    taxPct: Math.max(0, taxPct || 0),
    slippagePct: Math.max(0, slippagePct || 0),
    liquidate,
  };
  const stagedParams = { dropPct, rsiGate, trendFallback };
  const series = seriesBySymbol.get(selected);
  const etf = ETFS.find((e) => e.symbol === selected) ?? ETFS[0]!;

  const results = useMemo(() => {
    if (!series) return null;
    const { start, end } = rangeForYears(series, years);
    return {
      start,
      end,
      staged: simulate("staged", series, start, end, capital, costs, stagedParams),
      lump: simulate("lump", series, start, end, capital, costs, stagedParams),
      dca: simulate("dca", series, start, end, capital, costs, stagedParams),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, years, capital, feePct, taxPct, slippagePct, liquidate, dropPct, rsiGate, trendFallback]);

  const turtleBars = barsBySymbol.get(selected);
  const turtle = useMemo(() => {
    if (!turtleBars || !results) return null;
    return simulateTurtle(turtleBars.bars, results.start, results.end, capital, costs, {
      entryDays: Math.min(250, Math.max(2, tEntryDays || 20)),
      exitDays: Math.min(250, Math.max(2, tExitDays || 10)),
      stopMult: Math.min(6, Math.max(0.5, tStopMult || 2)),
      riskPct: Math.min(5, Math.max(0.05, tRiskPct || 1)),
      maxUnits: Math.min(8, Math.max(1, Math.round(tMaxUnits || 4))),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turtleBars, results, capital, feePct, taxPct, slippagePct, liquidate,
    tEntryDays, tExitDays, tStopMult, tRiskPct, tMaxUnits]);

  const matrix = useMemo(() => {
    if (!series || !results) return [];
    return parameterMatrix(series, results.start, results.end, capital, costs, trendFallback);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, results, capital, feePct, taxPct, slippagePct, liquidate, trendFallback]);

  const segments = useMemo(() => {
    if (!series) return [];
    return segmentCheck(series, segmentYears, capital, costs, stagedParams);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, segmentYears, capital, feePct, taxPct, slippagePct, liquidate, dropPct, rsiGate, trendFallback]);

  const portfolio = useMemo(
    () => simulatePortfolio(seriesBySymbol, weights, years, capital, costs, rebalance),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [seriesBySymbol, weights, years, capital, feePct, taxPct, slippagePct, liquidate, rebalance],
  );

  // Keep the ETF selector reachable while data loads or after a failed
  // fetch, so the choice is never locked to the default symbol.
  const etfSelector = (
    <Chips
      label="回測 ETF"
      value={selected}
      onChange={onSelect}
      options={ETFS.map((e) => ({ value: e.symbol, label: e.symbol }))}
    />
  );
  if (dataQuery.isPending) {
    return (
      <section aria-label="回測" className="mt-4 rounded-2xl bg-[var(--surface)] p-6 shadow-sm">
        {etfSelector}
        <p className="mt-4 text-center text-sm text-[var(--dim)]">
          正在抓取七檔 ETF 近 10 年含息還原日線，第一次需要幾秒鐘…已選 {selected}，資料到齊後直接顯示這一檔。
        </p>
      </section>
    );
  }
  if (dataQuery.isError || seriesBySymbol.size === 0) {
    return (
      <section aria-label="回測" className="mt-4 rounded-2xl bg-[var(--surface)] p-6 text-center shadow-sm">
        <div className="text-left">{etfSelector}</div>
        <p role="alert" className="mt-4 text-sm text-[var(--warn)]">
          回測歷史資料抓取失敗，目前沒有可用的還原價格。
        </p>
        <button
          type="button"
          onClick={() => refresh.mutate()}
          disabled={refresh.isPending}
          aria-label="重新抓取回測資料"
          className="mt-3 rounded-full bg-[var(--accent)] px-5 py-2 font-medium text-[var(--on-accent)] disabled:opacity-50"
        >
          {refresh.isPending ? "抓取中…" : "重新抓取"}
        </button>
      </section>
    );
  }

  const fetchedAt = (dataQuery.data?.series ?? []).map((s) => s.fetchedAt).sort().at(-1);
  const periodLabel = results
    ? `${results.staged.dates[0] ?? ""} ～ ${results.staged.dates.at(-1) ?? ""}（${results.staged.dates.length} 個交易日）`
    : "";
  const stagedVsLump = results ? results.staged.metrics.totalPct - results.lump.metrics.totalPct : 0;
  const segmentWins = segments.filter((s) => s.stagedPct > s.lumpPct).length;
  const segmentAvgDiff =
    segments.length > 0
      ? segments.reduce((a, s) => a + (s.stagedPct - s.lumpPct), 0) / segments.length
      : 0;
  const weightTotal = PORTFOLIO_SYMBOLS.reduce((a, s) => a + (weights[s] ?? 0), 0);

  const matrixValue = (m: Metrics): number | null =>
    matrixMetric === "cagr"
      ? m.cagrPct
      : matrixMetric === "total"
        ? m.totalPct
        : matrixMetric === "sharpe"
          ? m.sharpe
          : m.maxDdPct;
  const matrixValues = matrix.map((c) => matrixValue(c.metrics)).filter((v): v is number => v != null);
  const matrixMin = Math.min(...matrixValues);
  const matrixMax = Math.max(...matrixValues);

  return (
    <div className="mt-4 space-y-4">
      <section aria-label="回測設定" className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">策略回測</h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-[var(--dim)]">
              用含息還原價重演三種進場方式，檢驗「三批買區」到底有沒有比一次買進、定期定額好。
              三批規則：起始日先買 30%，跌到門檻買 40%，跌到兩倍門檻買最後 30%；
              這是把目前的買區方法規則化後套到歷史，不是當年真的存在這組買區價。
            </p>
          </div>
          <button
            type="button"
            onClick={() => refresh.mutate()}
            disabled={refresh.isPending}
            aria-label="更新回測歷史資料"
            className="rounded-full border border-[var(--border)] px-4 py-1.5 text-sm text-[var(--dim)] disabled:opacity-50"
          >
            {refresh.isPending ? "更新中…" : "更新回測資料"}
          </button>
        </div>
        {dataQuery.data?.error && (
          <p role="status" className="mt-2 text-sm text-[var(--warn)]">{dataQuery.data.error}</p>
        )}
        <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Chips
            label="回測 ETF"
            value={selected}
            onChange={onSelect}
            options={ETFS.map((e) => ({ value: e.symbol, label: e.symbol }))}
          />
          <Chips
            label="回測期間"
            value={years}
            onChange={setYears}
            options={[
              { value: 1, label: "近1年" },
              { value: 3, label: "近3年" },
              { value: 5, label: "近5年" },
              { value: 10, label: "近10年" },
              { value: null, label: "全部資料" },
            ]}
          />
          <NumberField label="投入資金" value={capitalWan} onChange={setCapitalWan} step={10} min={1} max={100000} suffix="萬元" />
          <div>
            <p className="text-xs text-[var(--dim)]">
              第二批跌幅門檻 <span className="num font-medium text-[var(--text)]">-{dropPct}%</span>
              （第三批 -{dropPct * 2}%）
            </p>
            <input
              aria-label="第二批跌幅門檻百分比"
              type="range"
              min={3}
              max={20}
              step={1}
              value={dropPct}
              onChange={(e) => setDropPct(Number(e.target.value))}
              className="mt-2 w-full accent-[var(--accent)]"
            />
          </div>
          <Chips
            label="RSI 門檻（跌到門檻且 RSI 低於此值才買）"
            value={rsiGate}
            onChange={setRsiGate}
            options={[
              { value: null, label: "不啟用" },
              { value: 35, label: "≤35" },
              { value: 30, label: "≤30" },
              { value: 25, label: "≤25" },
            ]}
          />
          <div>
            <p className="text-xs text-[var(--dim)]">趨勢確認補買</p>
            <button
              type="button"
              role="switch"
              aria-checked={trendFallback}
              aria-label="趨勢確認補買開關"
              onClick={() => setTrendFallback((v) => !v)}
              className={`mt-1 rounded-full px-3 py-1.5 text-sm ${
                trendFallback
                  ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                  : "bg-[var(--surface2)] text-[var(--dim)]"
              }`}
            >
              {trendFallback ? "開啟：6/12 個月後站上20日線就補買" : "關閉：跌不到就不買"}
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-x-5 gap-y-3 border-t border-[var(--border)] pt-3">
          <NumberField label="手續費（買賣）" value={feePct} onChange={setFeePct} step={0.01} min={0} max={1} suffix="%" />
          <NumberField label="證交稅（賣出）" value={taxPct} onChange={setTaxPct} step={0.05} min={0} max={1} suffix="%" />
          <NumberField label="滑點（買賣）" value={slippagePct} onChange={setSlippagePct} step={0.01} min={0} max={1} suffix="%" />
          <button
            type="button"
            role="switch"
            aria-checked={liquidate}
            aria-label="期末賣出計稅開關"
            onClick={() => setLiquidate((v) => !v)}
            className={`rounded-full px-3 py-1.5 text-sm ${
              liquidate
                ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
                : "bg-[var(--surface2)] text-[var(--dim)]"
            }`}
          >
            {liquidate ? "期末賣出：計入證交稅" : "期末不賣出：不計證交稅"}
          </button>
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">
          預設手續費 0.1425% 為牌告上限（多數券商有折扣，可自行改）、ETF 證交稅 0.1%、滑點 0.05%。
          定期定額為分 12 個月、每月第一個交易日等額投入；未投入現金以 0% 計息。
        </p>
      </section>

      <section aria-label="三種策略比較" className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <h3 className="font-bold">
          <span className="num">{selected}</span> {etf.name}：三批 vs 一次 vs 定期
        </h3>
        <p className="num mt-0.5 text-xs text-[var(--dim)]">{periodLabel}</p>
        {!results && (
          <p role="alert" className="mt-2 text-sm text-[var(--warn)]">
            尚無 {selected} 的歷史資料，無法回測這一檔。請按上方「更新回測資料」再試，或先選其他 ETF。
          </p>
        )}
        {selected === "00406A" && (
          <p className="mt-2 rounded-xl bg-[var(--warn-bg)] p-3 text-sm text-[var(--warn)]">
            00406A 2026 年 6 月才掛牌，歷史只有約半年，且配息含選擇權權利金、有淨值侵蝕風險；
            以下數字只是這段下跌期間的重演，年化報酬不顯示，不要拿來推論長期表現。
          </p>
        )}
        {results && (
          <>
            <p className="mt-2 text-sm leading-relaxed">
              這段期間三批總報酬 <span className="num font-medium">{pct(results.staged.metrics.totalPct)}</span>，
              一次買進 <span className="num font-medium">{pct(results.lump.metrics.totalPct)}</span>
              （三批{stagedVsLump >= 0 ? "領先" : "落後"} {Math.abs(stagedVsLump).toFixed(1)} 個百分點），
              定期定額 <span className="num font-medium">{pct(results.dca.metrics.totalPct)}</span>；
              三批最大回撤 <span className="num">{pct(results.staged.metrics.maxDdPct)}</span>，
              一次買進 <span className="num">{pct(results.lump.metrics.maxDdPct)}</span>。
              {results.staged.cashLeftPct > 0.5 &&
                `三批到期末仍有 ${results.staged.cashLeftPct.toFixed(0)}% 現金未投入，這部分沒有參與漲跌。`}
            </p>
            <EquityChart
              data={mergeCurves(results.staged.dates, [
                { key: "staged", equity: results.staged.equity },
                { key: "lump", equity: results.lump.equity },
                { key: "dca", equity: results.dca.equity },
              ])}
              lines={[
                { key: "staged", name: "三批分批", color: STRATEGY_COLOR.staged, width: 2.2 },
                { key: "lump", name: "一次買進", color: STRATEGY_COLOR.lump },
                { key: "dca", name: "定期定額", color: STRATEGY_COLOR.dca },
              ]}
            />
            <div className="mt-3 overflow-x-auto">
              <table className="num w-full min-w-[340px] text-sm" aria-label="三種策略指標">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left">
                    <th className="py-1.5 pr-2 font-sans font-medium text-[var(--dim)]">指標</th>
                    {(Object.keys(STRATEGY_LABEL) as StrategyKind[]).map((k) => (
                      <th key={k} className="py-1.5 pr-2 font-sans font-medium" style={{ color: STRATEGY_COLOR[k] }}>
                        {STRATEGY_LABEL[k]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {METRIC_ROWS.map((row) => (
                    <tr key={row.label} className="border-b border-[var(--border)] last:border-0">
                      <td className="py-1.5 pr-2 font-sans text-[var(--dim)]">{row.label}</td>
                      {(Object.keys(STRATEGY_LABEL) as StrategyKind[]).map((k) => (
                        <td key={k} className="py-1.5 pr-2">{row.get(results[k])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-[var(--dim)]">
              夏普比率以無風險利率 0% 計算；期間不足 1 年不顯示年化報酬。
            </p>

            <div className="mt-4 border-t border-[var(--border)] pt-3">
              <Chips
                label="逐筆交易紀錄"
                value={tradeKind}
                onChange={setTradeKind}
                options={(Object.keys(STRATEGY_LABEL) as StrategyKind[]).map((k) => ({
                  value: k,
                  label: STRATEGY_LABEL[k],
                }))}
              />
              <div className="mt-2 overflow-x-auto">
                <table className="num w-full min-w-[340px] text-sm" aria-label={`${STRATEGY_LABEL[tradeKind]}交易紀錄`}>
                  <thead>
                    <tr className="border-b border-[var(--border)] text-left font-sans text-[var(--dim)]">
                      <th className="py-1.5 pr-2 font-medium">日期</th>
                      <th className="py-1.5 pr-2 font-medium">批次</th>
                      <th className="py-1.5 pr-2 font-medium">還原價</th>
                      <th className="py-1.5 pr-2 font-medium">投入金額</th>
                      <th className="py-1.5 font-medium">股數</th>
                    </tr>
                  </thead>
                  <tbody>
                    {results[tradeKind].trades.map((t, i) => (
                      <tr key={`${t.date}-${i}`} className="border-b border-[var(--border)] last:border-0">
                        <td className="py-1.5 pr-2">{t.date}</td>
                        <td className="py-1.5 pr-2 font-sans">{t.label}</td>
                        <td className="py-1.5 pr-2">{fmt(t.price)}</td>
                        <td className="py-1.5 pr-2">{wan(t.amount)}</td>
                        <td className="py-1.5">{fmt(t.shares, 1)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-1 text-xs text-[var(--dim)]">
                還原價已含配息再投入與分割調整，和當時市價不同；股數含零股、未取整。
              </p>
            </div>
          </>
        )}
      </section>

      <section aria-label="海龜法則回測" className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <h3 className="font-bold">
          海龜法則回測：<span className="num">{selected}</span> 突破進場、通道出場
        </h3>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          趨勢跟隨的停利停損紀律，和三批買區（逆勢分批）對照：突破近{tEntryDays}日高點進場，
          每上漲 0.5N 加碼一單位（最多{tMaxUnits}單位），停損在進場價 −{tStopMult}N
          （每加碼一單位整體停損上移 0.5N），跌破近{tExitDays}日低點出場——
          沒有固定停利價，靠通道出場讓獲利奔跑。N 為20日ATR，每單位股數＝（帳戶×每單位風險%）÷N。
          ETF、期間、資金與成本沿用上方設定，與「一次買進（買入持有）」同圖比較。
        </p>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Chips
            label="海龜系統（切換會重設突破/出場天數）"
            value={turtleSystem}
            onChange={(v) => {
              setTurtleSystem(v);
              setTEntryDays(TURTLE_SYSTEMS[v].entryDays);
              setTExitDays(TURTLE_SYSTEMS[v].exitDays);
            }}
            options={[
              { value: 1 as const, label: TURTLE_SYSTEMS[1].label },
              { value: 2 as const, label: TURTLE_SYSTEMS[2].label },
            ]}
          />
          <NumberField label="突破天數" value={tEntryDays} onChange={setTEntryDays} step={1} min={2} max={250} suffix="日" />
          <NumberField label="出場天數" value={tExitDays} onChange={setTExitDays} step={1} min={2} max={250} suffix="日" />
          <NumberField label="停損倍數" value={tStopMult} onChange={setTStopMult} step={0.5} min={0.5} max={6} suffix="N" />
          <NumberField label="每單位風險" value={tRiskPct} onChange={setTRiskPct} step={0.1} min={0.05} max={5} suffix="%" />
          <NumberField label="最多單位數" value={tMaxUnits} onChange={setTMaxUnits} step={1} min={1} max={8} suffix="單位" />
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
          原版預設：系統1 突破20日／出場10日、系統2 突破55日／出場20日、停損2N、每單位風險1%、最多4單位。
          一單位市值佔帳戶比例 ＝ 風險% ÷（N÷價格）：目前七檔 N 約為價格1.8–6.2%，1% 風險下一單位約佔16–55%；
          歷史波動平靜的時期 N 較小、單位較大，現金帳戶不融資，加碼會受可用現金限制
          （逐筆紀錄會註明「單位縮小」）；把風險降到 0.25–0.5% 可看到完整金字塔加碼。
        </p>
        {selected === "00406A" && (
          <p className="mt-2 rounded-xl bg-[var(--warn-bg)] p-3 text-sm text-[var(--warn)]">
            00406A 2026 年 6 月才掛牌、歷史約半年，配息含選擇權權利金且淨值有侵蝕風險；
            海龜回測在這段期間幾乎沒有完整趨勢可跟，數字僅供參考，不要外推。
          </p>
        )}
        {turtleBars && !turtleBars.hasOhlc && (
          <p className="mt-2 rounded-xl bg-[var(--warn-bg)] p-3 text-sm text-[var(--warn)]">
            這檔的還原開／高／低還沒補齊，海龜通道與 N 先用還原收盤價近似；按上方「更新回測資料」即可補上。
          </p>
        )}
        {!turtle || !results ? (
          <p className="mt-3 text-sm text-[var(--dim)]">尚無 {selected} 的歷史資料，無法跑海龜回測。</p>
        ) : (
          <>
            {turtle.warmupDays > 0 && (
              <p className="mt-2 text-xs text-[var(--dim)]">
                期間起點的歷史不足通道／N 暖身需求，前 {turtle.warmupDays} 個交易日不進場。
              </p>
            )}
            <p className="mt-2 text-sm leading-relaxed">
              這段期間海龜總報酬 <span className="num font-medium">{pct(turtle.metrics.totalPct)}</span>，
              一次買進 <span className="num font-medium">{pct(results.lump.metrics.totalPct)}</span>；
              海龜最大回撤 <span className="num">{pct(turtle.metrics.maxDdPct)}</span>
              （一次買進 <span className="num">{pct(results.lump.metrics.maxDdPct)}</span>），
              共 <span className="num font-medium">{turtle.roundTrips.length} 個回合</span>、
              勝率 <span className="num font-medium">{turtle.winRatePct == null ? "—" : `${turtle.winRatePct.toFixed(0)}%`}</span>、
              平均持有 <span className="num">{turtle.avgHoldDays == null ? "—" : `${turtle.avgHoldDays.toFixed(0)} 個交易日`}</span>、
              持倉時間占 <span className="num">{turtle.exposurePct.toFixed(0)}%</span>。
              勝率低、靠少數大趨勢賺回來是海龜的常態，盤整市會連續假突破小虧（whipsaw）。
            </p>
            <EquityChart
              data={mergeCurves(turtle.dates, [
                { key: "turtle", equity: turtle.equity },
                { key: "lump", equity: results.lump.equity },
              ])}
              lines={[
                { key: "turtle", name: `海龜${TURTLE_SYSTEMS[turtleSystem].label}`, color: "var(--turtle)", width: 2.2 },
                { key: "lump", name: "一次買進（買入持有）", color: STRATEGY_COLOR.lump },
              ]}
            />
            <div className="mt-3 overflow-x-auto">
              <table className="num w-full min-w-[340px] text-sm" aria-label="海龜與一次買進指標">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left">
                    <th className="py-1.5 pr-2 font-sans font-medium text-[var(--dim)]">指標</th>
                    <th className="py-1.5 pr-2 font-sans font-medium" style={{ color: "var(--turtle)" }}>海龜</th>
                    <th className="py-1.5 pr-2 font-sans font-medium" style={{ color: STRATEGY_COLOR.lump }}>一次買進</th>
                  </tr>
                </thead>
                <tbody>
                  {([
                    ["期末資產", wan(turtle.metrics.finalValue), wan(results.lump.metrics.finalValue)],
                    ["總報酬", pct(turtle.metrics.totalPct), pct(results.lump.metrics.totalPct)],
                    ["年化報酬", pct(turtle.metrics.cagrPct), pct(results.lump.metrics.cagrPct)],
                    ["最大回撤", pct(turtle.metrics.maxDdPct), pct(results.lump.metrics.maxDdPct)],
                    ["波動率", turtle.metrics.volPct == null ? "—" : `${turtle.metrics.volPct.toFixed(1)}%`,
                      results.lump.metrics.volPct == null ? "—" : `${results.lump.metrics.volPct.toFixed(1)}%`],
                    ["夏普比率", turtle.metrics.sharpe == null ? "—" : turtle.metrics.sharpe.toFixed(2),
                      results.lump.metrics.sharpe == null ? "—" : results.lump.metrics.sharpe.toFixed(2)],
                    ["勝率（回合）", turtle.winRatePct == null ? "—" : `${turtle.winRatePct.toFixed(0)}%`, "—"],
                    ["交易回合", String(turtle.roundTrips.length), "1"],
                    ["平均持有", turtle.avgHoldDays == null ? "—" : `${turtle.avgHoldDays.toFixed(0)} 交易日`, "全程"],
                    ["持倉時間占比", `${turtle.exposurePct.toFixed(0)}%`, "100%"],
                    ["期末現金占比", `${turtle.cashLeftPct.toFixed(0)}%`, `${results.lump.cashLeftPct.toFixed(0)}%`],
                  ] as [string, string, string][]).map(([label, t, l]) => (
                    <tr key={label} className="border-b border-[var(--border)] last:border-0">
                      <td className="py-1.5 pr-2 font-sans text-[var(--dim)]">{label}</td>
                      <td className="py-1.5 pr-2">{t}</td>
                      <td className="py-1.5 pr-2">{l}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 border-t border-[var(--border)] pt-3">
              <h4 className="font-medium">逐筆交易紀錄（{turtle.fills.length} 筆）</h4>
              {turtle.fills.length === 0 ? (
                <p className="mt-2 text-sm text-[var(--dim)]">
                  這段期間沒有突破訊號，海龜全程空手、資金停在現金。
                </p>
              ) : (
                <div className="mt-2 max-h-80 overflow-auto">
                  <table className="num w-full min-w-[420px] text-[13px]" aria-label="海龜逐筆交易紀錄">
                    <thead className="sticky top-0 bg-[var(--surface)]">
                      <tr className="border-b border-[var(--border)] text-left font-sans text-[var(--dim)]">
                        <th className="py-1.5 pr-2 font-medium">日期</th>
                        <th className="py-1.5 pr-2 font-medium">動作</th>
                        <th className="py-1.5 pr-2 font-medium">還原價</th>
                        <th className="py-1.5 pr-2 font-medium">股數</th>
                        <th className="py-1.5 pr-2 font-medium">單位</th>
                        <th className="py-1.5 font-medium">原因</th>
                      </tr>
                    </thead>
                    <tbody>
                      {turtle.fills.map((f, i) => (
                        <tr key={`${f.date}-${i}`} className="border-b border-[var(--border)] last:border-0">
                          <td className="py-1.5 pr-2">{f.date}</td>
                          <td className={`py-1.5 pr-2 font-sans font-medium ${
                            f.action === "進場" || f.action === "加碼"
                              ? "text-[var(--up)]"
                              : f.action === "停損出場"
                                ? "text-[var(--warn)]"
                                : "text-[var(--down)]"
                          }`}>
                            {f.action}
                          </td>
                          <td className="py-1.5 pr-2">{fmt(f.price)}</td>
                          <td className="py-1.5 pr-2">{fmt(Math.round(f.shares), 0)}</td>
                          <td className="py-1.5 pr-2">{f.unitsAfter}</td>
                          <td className="py-1.5 font-sans text-[var(--dim)]">{f.note}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
                成交假設：盤中觸及突破／停損／出場價即以該價成交（跳空穿越則以開盤價），
                同日停損與加碼同時觸發時先出場（保守假設）；成本依上方手續費／證交稅／滑點扣除，
                還原價已含配息再投入。期末未平倉以收盤價估值計入勝率與持有天數，並在紀錄中標明。
                歷史回測不代表未來表現，不構成投資建議。
              </p>
            </div>
          </>
        )}
      </section>

      <section aria-label="參數矩陣" className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <h3 className="font-bold">參數矩陣：門檻怎麼設才穩定</h3>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          同一段期間、同一個 {selected}，把跌幅門檻與 RSI 門檻交叉重跑。
          看整片顏色的穩定區，不要只挑歷史上最高的那一格——那通常是過度最佳化。
        </p>
        <div className="mt-3">
          <Chips
            label="矩陣指標"
            value={matrixMetric}
            onChange={setMatrixMetric}
            options={[
              { value: "cagr", label: "年化報酬" },
              { value: "total", label: "總報酬" },
              { value: "sharpe", label: "夏普比率" },
              { value: "mdd", label: "最大回撤" },
            ]}
          />
        </div>
        <div className="mt-3 overflow-x-auto">
          <table className="num w-full min-w-[340px] text-sm" aria-label="參數矩陣">
            <thead>
              <tr className="text-left font-sans text-[var(--dim)]">
                <th className="py-1.5 pr-2 font-medium">RSI 門檻＼跌幅</th>
                {[5, 10, 15].map((d) => (
                  <th key={d} className="py-1.5 pr-2 font-medium">-{d}%</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[null, 35, 30, 25].map((gate) => (
                <tr key={String(gate)}>
                  <td className="py-1 pr-2 font-sans text-[var(--dim)]">
                    {gate == null ? "不啟用" : `≤${gate}`}
                  </td>
                  {[5, 10, 15].map((d) => {
                    const cell = matrix.find((c) => c.rsiGate === gate && c.dropPct === d);
                    const value = cell ? matrixValue(cell.metrics) : null;
                    const intensity =
                      value != null && matrixMax > matrixMin
                        ? 8 + ((value - matrixMin) / (matrixMax - matrixMin)) * 47
                        : 8;
                    const isCurrent = gate === rsiGate && d === dropPct;
                    return (
                      <td key={d} className="p-1">
                        <div
                          className={`rounded-lg px-2 py-2 ${isCurrent ? "outline-2 outline-[var(--accent)]" : ""}`}
                          style={{ backgroundColor: `color-mix(in srgb, var(--accent) ${intensity}%, transparent)` }}
                        >
                          <div className="font-medium">
                            {value == null
                              ? "—"
                              : matrixMetric === "sharpe"
                                ? value.toFixed(2)
                                : pct(value)}
                          </div>
                          {cell && cell.cashLeftPct > 0.5 && (
                            <div className="font-sans text-[11px] text-[var(--dim)]">
                              現金剩 {cell.cashLeftPct.toFixed(0)}%
                            </div>
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">
          顏色越深代表該指標越好；最大回撤則是顏色越深、回撤越淺。框線為目前主回測使用的參數組合（若跌幅不在 5/10/15% 則無框）。
          趨勢確認補買開關會同時影響矩陣結果。
        </p>
      </section>

      <section aria-label="分段檢驗" className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <h3 className="font-bold">分段檢驗：換個進場年份還成立嗎</h3>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          固定目前參數，每年 1 月重新進場一次、持有固定年數，逐段比較。
          這是前向檢驗的精神：參數不依每段結果重新挑選，避免只在某個起點好看。
          各段區間彼此重疊，不是獨立樣本。
        </p>
        <div className="mt-3">
          <Chips
            label="每段持有年數"
            value={segmentYears}
            onChange={setSegmentYears}
            options={[
              { value: 1, label: "1年" },
              { value: 2, label: "2年" },
              { value: 3, label: "3年" },
            ]}
          />
        </div>
        {segments.length === 0 ? (
          <p className="mt-3 text-sm text-[var(--dim)]">
            {selected} 的歷史長度不足以切出完整的 {segmentYears} 年分段
            {selected === "00406A" ? "（2026 年 6 月才掛牌）" : ""}，無法做分段檢驗。
          </p>
        ) : (
          <>
            <p className="mt-3 text-sm">
              共 {segments.length} 段，三批勝過一次買進{" "}
              <span className="num font-medium">{segmentWins} 段</span>，
              平均每段{segmentAvgDiff >= 0 ? "領先" : "落後"}{" "}
              <span className="num font-medium">{Math.abs(segmentAvgDiff).toFixed(1)} 個百分點</span>。
            </p>
            <div className="mt-2 overflow-x-auto">
              <table className="num w-full text-[13px]" aria-label="分段檢驗結果">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left font-sans text-[var(--dim)]">
                    <th className="py-1.5 pr-2 font-medium">進場</th>
                    <th className="py-1.5 pr-2 font-medium">市況</th>
                    <th className="py-1.5 pr-2 font-medium">三批</th>
                    <th className="py-1.5 pr-2 font-medium">一次</th>
                    <th className="py-1.5 pr-2 font-medium">定期</th>
                    <th className="py-1.5 font-medium">差異</th>
                  </tr>
                </thead>
                <tbody>
                  {segments.map((s) => (
                    <tr key={s.label} className="border-b border-[var(--border)] last:border-0">
                      <td className="py-1.5 pr-2 font-sans">{s.label}</td>
                      <td className="py-1.5 pr-2 font-sans">{s.regime}</td>
                      <td className="py-1.5 pr-2">{pct(s.stagedPct)}</td>
                      <td className="py-1.5 pr-2">{pct(s.lumpPct)}</td>
                      <td className="py-1.5 pr-2">{pct(s.dcaPct)}</td>
                      <td className={`py-1.5 font-medium ${s.stagedPct >= s.lumpPct ? "text-[var(--up)]" : "text-[var(--down)]"}`}>
                        {pct(s.stagedPct - s.lumpPct)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-[var(--dim)]">
              市況依該段一次買進總報酬分類：超過 +20% 為多頭、跌逾 -10% 為空頭、其餘盤整。
              分批通常在空頭進場時佔便宜、多頭時因現金拖累而落後，重點看你能不能接受落後的那幾段。
            </p>
          </>
        )}
      </section>

      <section aria-label="組合回測" className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <h3 className="font-bold">組合回測：0050 / 00878 / 00713 / 00406A</h3>
        <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
          權重可調（會自動正規化為 100%），期間與上方設定相同；組合以一次買進後依頻率再平衡，
          並與同期間單買任一成分比較。再平衡賣出計證交稅。
        </p>
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="組合範例">
          {PORTFOLIO_PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              aria-label={`套用${p.name}範例權重`}
              onClick={() => setWeights({ ...p.weights })}
              className="rounded-full bg-[var(--surface2)] px-3 py-1.5 text-sm text-[var(--dim)]"
            >
              {p.name}範例
            </button>
          ))}
        </div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {PORTFOLIO_SYMBOLS.map((s) => {
            const info = ETFS.find((e) => e.symbol === s);
            return (
              <div key={s}>
                <label htmlFor={`weight-${s}`} className="text-sm">
                  <span className="num font-medium">{s}</span> {info?.name}{" "}
                  <span className="num text-[var(--dim)]">
                    {weights[s] ?? 0}%
                    {weightTotal > 0 && weightTotal !== 100
                      ? `（正規化 ${(((weights[s] ?? 0) / weightTotal) * 100).toFixed(0)}%）`
                      : ""}
                  </span>
                </label>
                <input
                  id={`weight-${s}`}
                  aria-label={`${s} 組合權重百分比`}
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={weights[s] ?? 0}
                  onChange={(e) => setWeights((w) => ({ ...w, [s]: Number(e.target.value) }))}
                  className="mt-1 w-full accent-[var(--accent)]"
                />
              </div>
            );
          })}
        </div>
        <div className="mt-3">
          <Chips
            label="再平衡頻率"
            value={rebalance}
            onChange={setRebalance}
            options={[
              { value: "none", label: "不再平衡" },
              { value: "yearly", label: "每年" },
              { value: "quarterly", label: "每季" },
              { value: "monthly", label: "每月" },
            ]}
          />
        </div>
        {(weights["00406A"] ?? 0) > 0 && (
          <p className="mt-3 rounded-xl bg-[var(--warn-bg)] p-3 text-sm text-[var(--warn)]">
            組合含 00406A，期間被迫從 2026-06-02 掛牌起算（約半年），且其配息含選擇權權利金、
            有淨值侵蝕風險；這段結果不能代表長期組合表現，年化報酬不顯示。
          </p>
        )}
        {portfolio ? (
          <>
            <p className="num mt-3 text-xs text-[var(--dim)]">
              {portfolio.dates[0]} ～ {portfolio.dates.at(-1)}・再平衡 {portfolio.rebalanceCount} 次・
              交易成本合計 {wan(portfolio.totalCost)}
            </p>
            <EquityChart
              data={mergeCurves(portfolio.dates, [
                { key: "portfolio", equity: portfolio.equity },
                ...portfolio.components.map((c) => ({ key: c.symbol, equity: c.equity })),
              ])}
              lines={[
                { key: "portfolio", name: "組合", color: "var(--text)", width: 2.4 },
                ...portfolio.components.map((c) => ({
                  key: c.symbol,
                  name: `單買 ${c.symbol}`,
                  color: PORTFOLIO_COLORS[c.symbol] ?? "var(--dim)",
                })),
              ]}
            />
            <div className="mt-3 overflow-x-auto">
              <table className="num w-full text-[13px]" aria-label="組合與成分指標">
                <thead>
                  <tr className="border-b border-[var(--border)] text-left font-sans text-[var(--dim)]">
                    <th className="py-1.5 pr-2 font-medium">標的</th>
                    <th className="py-1.5 pr-2 font-medium">總報酬</th>
                    <th className="py-1.5 pr-2 font-medium">年化</th>
                    <th className="py-1.5 pr-2 font-medium">最大回撤</th>
                    <th className="py-1.5 pr-2 font-medium">波動</th>
                    <th className="py-1.5 font-medium">夏普</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    { name: "組合", metrics: portfolio.metrics },
                    ...portfolio.components.map((c) => ({ name: `單買 ${c.symbol}`, metrics: c.metrics })),
                  ].map((row) => (
                    <tr key={row.name} className="border-b border-[var(--border)] last:border-0">
                      <td className="py-1.5 pr-2 font-sans font-medium">{row.name}</td>
                      <td className="py-1.5 pr-2">{pct(row.metrics.totalPct)}</td>
                      <td className="py-1.5 pr-2">{pct(row.metrics.cagrPct)}</td>
                      <td className="py-1.5 pr-2">{pct(row.metrics.maxDdPct)}</td>
                      <td className="py-1.5 pr-2">
                        {row.metrics.volPct == null ? "—" : `${row.metrics.volPct.toFixed(1)}%`}
                      </td>
                      <td className="py-1.5">
                        {row.metrics.sharpe == null ? "—" : row.metrics.sharpe.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="mt-3 text-sm text-[var(--dim)]">
            {weightTotal === 0
              ? "所有權重都是 0%，請至少給一檔權重。"
              : "目前權重與期間沒有足夠的共同交易日可回測。"}
          </p>
        )}
      </section>

      <section aria-label="資料與假設" className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
        <h3 className="font-bold">資料與假設</h3>
        <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[var(--dim)]">
          <li>
            價格：Yahoo Finance 日線含息還原價（adjusted close，代號加 .TW），近 10 年；
            海龜回測的開／高／低以同一還原因子（還原收盤÷收盤）調整，通道與 N 都在還原基準上。
            配息假設全數再投入，未計配息所得稅、二代健保補充保費與折溢價。
            {fetchedAt &&
              `資料抓取於 ${new Date(fetchedAt).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}（台北），超過 24 小時會自動更新。`}
          </li>
          <li className="num">
            各檔資料期間：
            {ETFS.map((e) => {
              const s = seriesBySymbol.get(e.symbol);
              return s ? `${e.symbol} ${s.dates[0]}～${s.dates.at(-1)}` : `${e.symbol} 無資料`;
            }).join("；")}
            。00919（2022/10 掛牌）與 00406A（2026/06 掛牌）歷史較短，選長期間會自動從掛牌日起算。
          </li>
          <li>成交假設：以當日還原收盤價成交、零股可買、未投入現金 0% 計息；成本依上方設定扣除。</li>
          <li>00406A 配息含選擇權權利金、淨值有侵蝕風險，歷史又短，回測數字尤其不能外推。</li>
          <li className="font-medium text-[var(--text)]">
            歷史回測不代表未來表現，不構成投資建議。參數是在看過歷史後挑的，矩陣與分段檢驗只能降低、不能消除過度最佳化。
          </li>
        </ul>
      </section>
    </div>
  );
}
