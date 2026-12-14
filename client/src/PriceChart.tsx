import { useMemo, useState } from "react";
import {
  Bar, CartesianGrid, ComposedChart, Line, ReferenceArea, ReferenceLine,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { ETFS, type EtfInfo } from "./data";
import { barsFromHistory, donchian } from "./turtle";

type Zones = EtfInfo["zones"];

export interface HistoryPoint {
  date: string;
  close: number;
  open: number | null;
  high: number | null;
  low: number | null;
}

interface CandleDatum {
  date: string;
  fullDate: string;
  open: number;
  high: number;
  low: number;
  close: number;
  hasOhlc: boolean;
  prevClose: number | null;
  range: [number, number];
  bbUpper: number | null;
  bbMid: number | null;
  bbLower: number | null;
  /** Turtle Donchian channels (prior days, excluding today). */
  dc20Upper: number | null;
  dc20Lower: number | null;
  dc55Upper: number | null;
  dc55Lower: number | null;
}

const fmt = (n: number, d = 2) =>
  n.toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d });

// Bollinger Bands (20, 2): mid = 20-day SMA of closes, bands = mid ± 2σ
// (population standard deviation, the standard BB definition).
function buildCandles(history: HistoryPoint[]): CandleDatum[] {
  const closes = history.map((p) => p.close);
  const bars = barsFromHistory(history);
  const dc20 = donchian(bars, 20);
  const dc55 = donchian(bars, 55);
  return history.map((p, i) => {
    let bbUpper: number | null = null;
    let bbMid: number | null = null;
    let bbLower: number | null = null;
    if (i >= 19) {
      const window = closes.slice(i - 19, i + 1);
      const mean = window.reduce((a, b) => a + b, 0) / 20;
      const variance = window.reduce((a, b) => a + (b - mean) ** 2, 0) / 20;
      const sd = Math.sqrt(variance);
      bbMid = mean;
      bbUpper = mean + 2 * sd;
      bbLower = mean - 2 * sd;
    }
    const open = p.open ?? p.close;
    const high = Math.max(p.high ?? p.close, open, p.close);
    const low = Math.min(p.low ?? p.close, open, p.close);
    return {
      date: p.date.slice(5),
      fullDate: p.date,
      open,
      high,
      low,
      close: p.close,
      hasOhlc: p.open != null && p.high != null && p.low != null,
      prevClose: i > 0 ? (closes[i - 1] ?? null) : null,
      range: [low, high],
      bbUpper,
      bbMid,
      bbLower,
      dc20Upper: dc20.upper[i] ?? null,
      dc20Lower: dc20.lower[i] ?? null,
      dc55Upper: dc55.upper[i] ?? null,
      dc55Lower: dc55.lower[i] ?? null,
    };
  });
}

interface CandleShapeProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  payload?: CandleDatum;
}

// One daily candle: wick from low to high, body from open to close.
// Taiwan convention: red up, green down.
function CandleShape({ x = 0, y = 0, width = 0, height = 0, payload }: CandleShapeProps) {
  if (!payload) return null;
  const { open, high, low, close } = payload;
  const color = close >= open ? "var(--up)" : "var(--down)";
  const cx = x + width / 2;
  if (high <= low || height <= 0) {
    return <line x1={x} x2={x + width} y1={y} y2={y} stroke={color} strokeWidth={1.5} />;
  }
  const priceToY = (price: number) => y + ((high - price) / (high - low)) * height;
  const bodyTop = priceToY(Math.max(open, close));
  const bodyBottom = priceToY(Math.min(open, close));
  const bodyWidth = Math.max(1.5, width * 0.72);
  return (
    <g>
      <line x1={cx} x2={cx} y1={y} y2={y + height} stroke={color} strokeWidth={1} />
      <rect
        x={cx - bodyWidth / 2}
        y={bodyTop}
        width={bodyWidth}
        height={Math.max(1, bodyBottom - bodyTop)}
        fill={color}
      />
    </g>
  );
}

function pctB(d: CandleDatum): number | null {
  if (d.bbUpper == null || d.bbLower == null || d.bbUpper <= d.bbLower) return null;
  return (d.close - d.bbLower) / (d.bbUpper - d.bbLower);
}

function ChartTooltip({
  active,
  payload,
  showTurtle,
}: {
  active?: boolean;
  payload?: { payload: CandleDatum }[];
  showTurtle?: boolean;
}) {
  const d = payload?.[0]?.payload;
  if (!active || !d) return null;
  const changePct =
    d.prevClose != null && d.prevClose > 0 ? ((d.close - d.prevClose) / d.prevClose) * 100 : null;
  const b = pctB(d);
  const rows: [string, string][] = [
    ["開", fmt(d.open)],
    ["高", fmt(d.high)],
    ["低", fmt(d.low)],
    ["收", fmt(d.close)],
  ];
  if (d.bbUpper != null && d.bbMid != null && d.bbLower != null) {
    rows.push(
      ["BB 上軌", fmt(d.bbUpper)],
      ["BB 中軌", fmt(d.bbMid)],
      ["BB 下軌", fmt(d.bbLower)],
    );
    if (b != null) rows.push(["%B", b.toFixed(2)]);
  }
  if (showTurtle) {
    if (d.dc20Upper != null) rows.push(["海龜20日高", fmt(d.dc20Upper)]);
    if (d.dc20Lower != null) rows.push(["海龜20日低", fmt(d.dc20Lower)]);
    if (d.dc55Upper != null) rows.push(["海龜55日高", fmt(d.dc55Upper)]);
    if (d.dc55Lower != null) rows.push(["海龜55日低", fmt(d.dc55Lower)]);
  }
  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm text-[var(--text)] shadow">
      <p className="num font-medium">
        {d.fullDate}
        {changePct != null && (
          <span className={changePct >= 0 ? "text-[var(--up)]" : "text-[var(--down)]"}>
            {" "}
            {changePct >= 0 ? "▲" : "▼"} {Math.abs(changePct).toFixed(2)}%
          </span>
        )}
      </p>
      <dl className="num mt-1 grid grid-cols-[auto_auto] gap-x-3">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="font-sans text-[var(--dim)]">{k}</dt>
            <dd className="text-right">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function PriceChart({
  etf,
  quote,
  zones,
  onSelect,
}: {
  etf: EtfInfo;
  quote: { history: HistoryPoint[] } | undefined;
  zones: Zones;
  onSelect: (symbol: string) => void;
}) {
  const [range, setRange] = useState(65);
  const [showBb, setShowBb] = useState(true);
  const [showZones, setShowZones] = useState(true);
  const [showTurtle, setShowTurtle] = useState(false);

  const data = useMemo(
    () => buildCandles(quote?.history ?? []).slice(-range),
    [quote, range],
  );
  const latest = [...data].reverse().find((d) => d.bbMid != null) ?? null;
  const latestB = latest ? pctB(latest) : null;
  const bandwidth =
    latest?.bbUpper != null && latest?.bbLower != null && latest?.bbMid
      ? ((latest.bbUpper - latest.bbLower) / latest.bbMid) * 100
      : null;
  const bbPosition =
    latestB == null
      ? ""
      : latestB > 1
        ? "收盤突破上軌"
        : latestB < 0
          ? "收盤跌破下軌"
          : latestB >= 0.8
            ? "接近上軌"
            : latestB <= 0.2
              ? "接近下軌"
              : "在通道內";
  const missingOhlc = data.length > 0 && data.filter((d) => d.hasOhlc).length < data.length / 2;

  const domain = useMemo<[number, number]>(() => {
    if (data.length === 0) return [0, 1];
    let lo = Math.min(...data.map((d) => d.low));
    let hi = Math.max(...data.map((d) => d.high));
    if (showBb) {
      for (const d of data) {
        if (d.bbLower != null) lo = Math.min(lo, d.bbLower);
        if (d.bbUpper != null) hi = Math.max(hi, d.bbUpper);
      }
    }
    if (showTurtle) {
      for (const d of data) {
        if (d.dc55Lower != null) lo = Math.min(lo, d.dc55Lower);
        if (d.dc20Lower != null) lo = Math.min(lo, d.dc20Lower);
        if (d.dc55Upper != null) hi = Math.max(hi, d.dc55Upper);
        if (d.dc20Upper != null) hi = Math.max(hi, d.dc20Upper);
      }
    }
    const pad = Math.max((hi - lo) * 0.05, hi * 0.005);
    return [lo - pad, hi + pad];
  }, [data, showBb, showTurtle]);

  const chip = (active: boolean) =>
    `rounded-full px-3 py-1.5 text-sm ${
      active
        ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]"
        : "bg-[var(--surface2)] text-[var(--dim)]"
    }`;

  return (
    <section aria-label={`${etf.symbol} 日K走勢圖`} className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold">
          <span className="num">{etf.symbol}</span> {etf.name} 日K與買區
        </h2>
        <div className="flex gap-1.5" role="group" aria-label="走勢圖區間">
          {([[65, "3個月"], [130, "6個月"], [260, "1年"]] as [number, string][]).map(([n, label]) => (
            <button
              key={n}
              type="button"
              onClick={() => setRange(n)}
              aria-pressed={range === n}
              className={chip(range === n)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="走勢圖 ETF">
        {ETFS.map((e) => (
          <button
            key={e.symbol}
            type="button"
            onClick={() => onSelect(e.symbol)}
            aria-pressed={e.symbol === etf.symbol}
            aria-label={`走勢圖顯示 ${e.symbol} ${e.name}`}
            className={`num ${chip(e.symbol === etf.symbol)}`}
          >
            {e.symbol}
          </button>
        ))}
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <button
          type="button"
          onClick={() => setShowBb((v) => !v)}
          aria-pressed={showBb}
          aria-label="顯示或隱藏布林通道 BB"
          className={chip(showBb)}
        >
          BB 布林通道
        </button>
        <button
          type="button"
          onClick={() => setShowZones((v) => !v)}
          aria-pressed={showZones}
          aria-label="顯示或隱藏買區帶"
          className={chip(showZones)}
        >
          買區帶
        </button>
        <button
          type="button"
          onClick={() => setShowTurtle((v) => !v)}
          aria-pressed={showTurtle}
          aria-label="顯示或隱藏海龜唐奇安通道"
          className={chip(showTurtle)}
        >
          海龜通道
        </button>
        {showTurtle && data.at(-1)?.dc20Upper != null && (
          <span className="num text-xs text-[var(--dim)]">
            最新海龜 20日高 {fmt(data.at(-1)?.dc20Upper as number)}・20日低{" "}
            {data.at(-1)?.dc20Lower != null ? fmt(data.at(-1)?.dc20Lower as number) : "—"}
            {data.at(-1)?.dc55Upper != null && (
              <>・55日高 {fmt(data.at(-1)?.dc55Upper as number)}</>
            )}
            {data.at(-1)?.dc55Lower != null && (
              <>・55日低 {fmt(data.at(-1)?.dc55Lower as number)}</>
            )}
          </span>
        )}
        {showBb && latest?.bbUpper != null && latest?.bbMid != null && latest?.bbLower != null && (
          <span className="num text-xs text-[var(--dim)]">
            最新 BB 上 {fmt(latest.bbUpper)}・中 {fmt(latest.bbMid)}・下 {fmt(latest.bbLower)}
            {latestB != null && <>・%B {latestB.toFixed(2)}（{bbPosition}）</>}
            {bandwidth != null && <>・帶寬 {bandwidth.toFixed(1)}%</>}
          </span>
        )}
      </div>

      {data.length < 5 ? (
        <p className="py-10 text-center text-sm text-[var(--dim)]">
          尚無歷史價格，按上方「更新報價」抓取。
        </p>
      ) : (
        <div className="mt-3 h-72">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="25%">
              <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="date" tick={{ fontSize: 11, fill: "var(--dim)" }} minTickGap={48} />
              <YAxis
                domain={domain}
                tick={{ fontSize: 11, fill: "var(--dim)" }}
                width={52}
                tickFormatter={(v: number) => fmt(v, v < 10 ? 1 : 0)}
              />
              <Tooltip content={<ChartTooltip showTurtle={showTurtle} />} />
              {/* Arrays, not fragments: Recharts only reads direct children. */}
              {showZones && [
                <ReferenceArea key="z1" y1={zones.z1Lo} y2={zones.z1Hi} fill="var(--up)" fillOpacity={0.13} />,
                <ReferenceArea key="z2" y1={zones.z2Lo} y2={zones.z2Hi} fill="var(--up)" fillOpacity={0.07} />,
                <ReferenceArea key="z3" y1={zones.z3Lo} y2={zones.z3Hi} fill="var(--warn)" fillOpacity={0.13} />,
                <ReferenceLine
                  key="trend"
                  y={zones.trend}
                  stroke="var(--accent)"
                  strokeDasharray="5 4"
                  label={{
                    value: `確認 ${fmt(zones.trend)}`,
                    fontSize: 11,
                    fill: "var(--accent)",
                    position: "insideTopRight",
                  }}
                />,
              ]}
              <Bar dataKey="range" shape={<CandleShape />} isAnimationActive={false} />
              {showBb && [
                <Line
                  key="bbUpper"
                  type="monotone"
                  dataKey="bbUpper"
                  stroke="var(--bb)"
                  strokeWidth={1.4}
                  dot={false}
                  isAnimationActive={false}
                />,
                <Line
                  key="bbMid"
                  type="monotone"
                  dataKey="bbMid"
                  stroke="var(--bb)"
                  strokeWidth={1.2}
                  strokeDasharray="4 3"
                  dot={false}
                  isAnimationActive={false}
                />,
                <Line
                  key="bbLower"
                  type="monotone"
                  dataKey="bbLower"
                  stroke="var(--bb)"
                  strokeWidth={1.4}
                  dot={false}
                  isAnimationActive={false}
                />,
              ]}
              {showTurtle && [
                <Line
                  key="dc20Upper"
                  type="stepAfter"
                  dataKey="dc20Upper"
                  stroke="var(--turtle)"
                  strokeWidth={1.6}
                  dot={false}
                  isAnimationActive={false}
                />,
                <Line
                  key="dc20Lower"
                  type="stepAfter"
                  dataKey="dc20Lower"
                  stroke="var(--turtle)"
                  strokeWidth={1.2}
                  strokeOpacity={0.55}
                  dot={false}
                  isAnimationActive={false}
                />,
                <Line
                  key="dc55Upper"
                  type="stepAfter"
                  dataKey="dc55Upper"
                  stroke="var(--turtle)"
                  strokeWidth={1.4}
                  strokeDasharray="6 4"
                  dot={false}
                  isAnimationActive={false}
                />,
                <Line
                  key="dc55Lower"
                  type="stepAfter"
                  dataKey="dc55Lower"
                  stroke="var(--turtle)"
                  strokeWidth={1.2}
                  strokeDasharray="6 4"
                  strokeOpacity={0.55}
                  dot={false}
                  isAnimationActive={false}
                />,
              ]}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      )}
      {missingOhlc && (
        <p className="mt-2 text-xs text-[var(--warn)]">
          這檔的開／高／低資料還沒補齊，K 線先以收盤價呈現；按上方「更新報價」即可補上完整日K。
        </p>
      )}
      <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
        紅K上漲、綠K下跌（台股慣例），每根為一個交易日。紫線是布林通道 BB(20, 2)：中軌＝20
        日均線，上下軌＝中軌 ± 2 倍標準差；%B 看收盤價在通道中的位置（0＝下軌、1＝上軌），帶寬收窄代表波動壓縮、張開代表波動放大。紅色帶＝第一、二批買區，琥珀帶＝第三批恐慌區，藍虛線＝趨勢確認價（2026-12-14
        報告值，可在卡片內調整）。青綠線是海龜唐奇安通道：實線＝近20日高／低（系統1突破與系統2出場），
        虛線＝近55日高／低（系統2突破），皆不含當日；站上上軌是突破訊號、跌破下軌是出場訊號，
        細節看下方海龜面板。點圖上任一根K線可看當日開高低收與各指標數值。
      </p>
    </section>
  );
}
