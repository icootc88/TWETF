import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SafeAreaTopScrim } from "@hatch/space-sdk/client";
import { api, type ApiResponse } from "./api";
import { ALLOCATIONS, ETFS, type EtfInfo } from "./data";
import { BacktestView } from "./Backtest";
import { PriceChart } from "./PriceChart";
import { TurtlePanel } from "./TurtlePanel";

type Dashboard = ApiResponse<typeof api, "getDashboard">;
type Quote = Dashboard["quotes"][number];
type Zones = EtfInfo["zones"];

const fmt = (n: number, d = 2) => n.toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d });
const pct = (n: number, d = 1) => `${n >= 0 ? "+" : ""}${n.toFixed(d)}%`;

function ma(closes: number[], period: number): number | null {
  if (closes.length < period) return null;
  const slice = closes.slice(-period);
  return slice.reduce((a, b) => a + b, 0) / period;
}

function rsi14(closes: number[]): number | null {
  if (closes.length < 15) return null;
  let gain = 0, loss = 0;
  for (let i = closes.length - 14; i < closes.length; i++) {
    const diff = (closes[i] ?? 0) - (closes[i - 1] ?? 0);
    if (diff > 0) gain += diff; else loss -= diff;
  }
  if (loss === 0) return 100;
  return 100 - 100 / (1 + gain / loss);
}

interface Status { label: string; tone: "buy" | "watch" | "trend" | "danger" | "neutral"; detail: string }

function zoneStatus(price: number, z: Zones): Status {
  if (price >= z.trend) return { label: "站上趨勢確認價", tone: "trend", detail: `已站上 ${fmt(z.trend)}，趨勢轉強確認；未買的第二批可改為趨勢確認後買進。` };
  if (price >= z.z1Lo && price <= z.z1Hi) return { label: "第一批試單區", tone: "buy", detail: `落在 ${fmt(z.z1Lo)}–${fmt(z.z1Hi)}，依計畫可進第一批（30%）。` };
  if (price > z.z1Hi) return { label: "試單區上方", tone: "neutral", detail: `高於第一批上緣 ${fmt(z.z1Hi)}，等回檔進區，或站上 ${fmt(z.trend)} 再確認。` };
  if (price > z.z2Hi) return { label: "一、二批之間", tone: "watch", detail: `已跌破第一批，距第二批上緣 ${fmt(z.z2Hi)} 還有 ${pct(((price - z.z2Hi) / price) * 100)}。` };
  if (price >= z.z2Lo) return { label: "第二批加碼區", tone: "buy", detail: `落在 ${fmt(z.z2Lo)}–${fmt(z.z2Hi)}，主要加碼區（40%）。` };
  if (price > z.z3Hi) return { label: "二、三批之間", tone: "watch", detail: `已跌破第二批，距恐慌區上緣 ${fmt(z.z3Hi)} 還有 ${pct(((price - z.z3Hi) / price) * 100)}。` };
  if (price >= z.z3Lo) return { label: "第三批恐慌區", tone: "danger", detail: `落在 ${fmt(z.z3Lo)}–${fmt(z.z3Hi)}，最後一批（30%）；加碼前先重查營收、獲利與配息來源。` };
  return { label: "跌破恐慌區", tone: "danger", detail: `低於 ${fmt(z.z3Lo)}，原「便宜區」可能已變合理價，先重新評估，不要只因變便宜就加碼。` };
}

const TONE_CLASS: Record<Status["tone"], string> = {
  buy: "bg-[var(--up)] text-white",
  trend: "bg-[var(--accent)] text-[var(--on-accent)]",
  watch: "bg-[var(--warn-bg)] text-[var(--warn)] border border-[var(--warn)]",
  danger: "bg-[var(--warn)] text-black",
  neutral: "bg-[var(--surface2)] text-[var(--dim)]",
};

function ZoneBar({ price, z }: { price: number; z: Zones }) {
  const lo = Math.min(z.z3Lo * 0.96, price * 0.99);
  const hi = Math.max(z.trend * 1.04, price * 1.01);
  const pos = (v: number) => `${Math.min(100, Math.max(0, ((v - lo) / (hi - lo)) * 100))}%`;
  const seg = (a: number, b: number, cls: string) => (
    <div className={`absolute top-0 h-full rounded-sm ${cls}`} style={{ left: pos(a), width: `calc(${pos(b)} - ${pos(a)})` }} />
  );
  return (
    <div>
      <div className="relative h-3.5 rounded-md bg-[var(--surface2)]" role="img"
        aria-label={`現價 ${fmt(price)}，第一批 ${fmt(z.z1Lo)} 到 ${fmt(z.z1Hi)}，第二批 ${fmt(z.z2Lo)} 到 ${fmt(z.z2Hi)}，第三批 ${fmt(z.z3Lo)} 到 ${fmt(z.z3Hi)}，趨勢確認 ${fmt(z.trend)}`}>
        {seg(z.z3Lo, z.z3Hi, "bg-[var(--warn)] opacity-70")}
        {seg(z.z2Lo, z.z2Hi, "bg-[var(--up)] opacity-45")}
        {seg(z.z1Lo, z.z1Hi, "bg-[var(--up)] opacity-80")}
        <div className="absolute -top-0.5 h-[18px] w-0.5 bg-[var(--accent)]" style={{ left: pos(z.trend) }} />
        <div className="absolute -top-1 h-[22px] w-[3px] -translate-x-1/2 rounded bg-[var(--text)] shadow" style={{ left: pos(price) }} />
      </div>
      <div className="num mt-1 flex justify-between text-[11px] text-[var(--dim)]">
        <span>恐慌 {fmt(z.z3Lo)}–{fmt(z.z3Hi)}</span>
        <span>二 {fmt(z.z2Lo)}–{fmt(z.z2Hi)}</span>
        <span>一 {fmt(z.z1Lo)}–{fmt(z.z1Hi)}</span>
        <span className="text-[var(--accent)]">確認 {fmt(z.trend)}</span>
      </div>
    </div>
  );
}

function EditZones({ etf, zones, overridden, onDone }: { etf: EtfInfo; zones: Zones; overridden: boolean; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [vals, setVals] = useState<Record<keyof Zones, string>>({
    z1Lo: String(zones.z1Lo), z1Hi: String(zones.z1Hi),
    z2Lo: String(zones.z2Lo), z2Hi: String(zones.z2Hi),
    z3Lo: String(zones.z3Lo), z3Hi: String(zones.z3Hi),
    trend: String(zones.trend),
  });
  const [error, setError] = useState("");
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["dashboard"] });
  const save = useMutation({
    mutationFn: (z: Zones) => api.saveZones({ symbol: etf.symbol as "0050", ...z }),
    onSuccess: () => { invalidate(); onDone(); },
    onError: (e) => setError(e instanceof Error ? e.message : "儲存失敗"),
  });
  const reset = useMutation({
    mutationFn: () => api.resetZones({ symbol: etf.symbol as "0050" }),
    onSuccess: () => { invalidate(); onDone(); },
    onError: (e) => setError(e instanceof Error ? e.message : "重設失敗"),
  });
  const fields: [keyof Zones, string][] = [
    ["z1Lo", "第一批下緣"], ["z1Hi", "第一批上緣"],
    ["z2Lo", "第二批下緣"], ["z2Hi", "第二批上緣"],
    ["z3Lo", "第三批下緣"], ["z3Hi", "第三批上緣"],
    ["trend", "趨勢確認價"],
  ];
  const submit = () => {
    const parsed = Object.fromEntries(fields.map(([k]) => [k, Number(vals[k])])) as unknown as Zones;
    if (fields.some(([k]) => !Number.isFinite(parsed[k]) || parsed[k] <= 0)) {
      setError("請填入大於 0 的數字。"); return;
    }
    if (!(parsed.z3Lo < parsed.z3Hi && parsed.z2Lo < parsed.z2Hi && parsed.z1Lo < parsed.z1Hi)) {
      setError("每批區間的下緣要小於上緣。"); return;
    }
    setError("");
    save.mutate(parsed);
  };
  return (
    <div className="mt-3 rounded-xl bg-[var(--surface2)] p-3">
      <p className="text-sm font-medium">調整 {etf.symbol} 買區{overridden ? "（目前為你調整過的版本）" : "（目前為 2026-12-14 報告版本）"}</p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {fields.map(([k, label]) => (
          <label key={k} className="text-xs text-[var(--dim)]">
            {label}
            <input aria-label={`${etf.symbol} ${label}`} inputMode="decimal" value={vals[k]}
              onChange={(e) => setVals((v) => ({ ...v, [k]: e.target.value }))}
              className="num mt-0.5 w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]" />
          </label>
        ))}
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-[var(--up)]">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={submit} disabled={save.isPending}
          className="rounded-full bg-[var(--accent)] px-4 py-1.5 text-sm font-medium text-[var(--on-accent)] disabled:opacity-50">
          {save.isPending ? "儲存中…" : "儲存買區"}
        </button>
        {overridden && (
          <button type="button" onClick={() => reset.mutate()} disabled={reset.isPending}
            className="rounded-full border border-[var(--border)] px-4 py-1.5 text-sm text-[var(--dim)]">
            回復報告區間
          </button>
        )}
        <button type="button" onClick={onDone} className="rounded-full px-3 py-1.5 text-sm text-[var(--dim)]">取消</button>
      </div>
    </div>
  );
}

function EtfCard({ etf, quote, zones, overridden, selected, onSelect }: {
  etf: EtfInfo; quote: Quote | undefined; zones: Zones; overridden: boolean;
  selected: boolean; onSelect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const price = quote?.price ?? null;
  const closes = useMemo(() => (quote?.history ?? []).map((p) => p.close), [quote]);
  const rsi = rsi14(closes);
  const ma20 = ma(closes, 20);
  const ma60 = ma(closes, 60);
  const status = price != null ? zoneStatus(price, zones) : null;
  const change = quote?.changePct ?? null;

  return (
    <article className={`rounded-2xl bg-[var(--surface)] p-4 shadow-sm ${selected ? "outline-2 outline-[var(--accent)]" : ""}`}>
      <button type="button" onClick={onSelect} aria-pressed={selected}
        aria-label={`在走勢圖顯示 ${etf.symbol} ${etf.name}`}
        className="flex w-full items-start justify-between gap-3 rounded-xl text-left active:bg-[var(--surface2)]">
        <span className="min-w-0">
          <span className="flex flex-wrap items-baseline gap-x-2">
            <span className="num text-lg font-bold">{etf.symbol}</span>
            <span className="font-medium">{etf.name}</span>
          </span>
          <span className="block text-xs text-[var(--dim)]">{etf.role}{overridden ? "・買區已自訂" : ""}</span>
          <span className={`mt-1.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${
            selected ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface2)] text-[var(--accent)]"
          }`}>
            {selected ? "走勢圖顯示中" : "看走勢圖 ›"}
          </span>
        </span>
        <span className="shrink-0 text-right">
          {price != null ? (
            <>
              <span className="num block text-2xl font-bold leading-none">{fmt(price)}</span>
              {change != null && (
                <span className={`num mt-1 block text-sm font-medium ${change >= 0 ? "text-[var(--up)]" : "text-[var(--down)]"}`}>
                  {change >= 0 ? "▲" : "▼"} {pct(change, 2)}
                </span>
              )}
            </>
          ) : (
            <span className="block text-sm text-[var(--dim)]">尚無報價<br /><span className="num">12/14 {fmt(etf.reportPrice)}</span></span>
          )}
        </span>
      </button>

      {status && price != null && (
        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${TONE_CLASS[status.tone]}`}>{status.label}</span>
            <span className="num text-xs text-[var(--dim)]">
              RSI {rsi != null ? rsi.toFixed(1) : `${etf.rsiReport}（12/14）`}
              {(rsi ?? etf.rsiReport) < 30 ? "・超賣" : ""}
              {ma20 != null && price != null ? `・距20日線 ${pct(((price - ma20) / ma20) * 100)}` : ""}
              {ma60 != null && price != null ? `・距60日線 ${pct(((price - ma60) / ma60) * 100)}` : ""}
            </span>
          </div>
          <div className="mt-2.5"><ZoneBar price={price} z={zones} /></div>
          <p className="mt-2 text-sm text-[var(--dim)]">{status.detail}</p>
        </div>
      )}

      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open}
        aria-label={`${open ? "收合" : "展開"} ${etf.symbol} 詳細資料`}
        className="mt-2 text-sm font-medium text-[var(--accent)]">
        {open ? "收合詳細 ▴" : "定位、指標與買區設定 ▾"}
      </button>

      {open && (
        <div className="mt-2 border-t border-[var(--border)] pt-3">
          <p className="text-sm leading-relaxed">{etf.note}</p>
          <dl className="num mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
            {([
              ["規模", etf.aum], ["總費用率", etf.expense], ["近12月配息殖利率", etf.yield12m],
              ["近6月報酬", etf.ret6m], ["近1年含息報酬", etf.ret1y], ["近6月波動", etf.vol6m],
              ["近1年最大回撤", etf.maxDd1y], ["近5年年化含息", etf.ret5y],
              ["20日均線", ma20 != null ? fmt(ma20) : "—"], ["60日均線", ma60 != null ? fmt(ma60) : "—"],
            ] as [string, string][]).map(([k, v]) => (
              <div key={k}>
                <dt className="font-sans text-xs text-[var(--dim)]">{k}</dt>
                <dd className="font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2 text-xs text-[var(--dim)]">規模、費用率、配息與報酬為 2026-12-14 報告快照（約 12/11 口徑）；均線與 RSI 依最新收盤價計算。</p>
          {editing ? (
            <EditZones etf={etf} zones={zones} overridden={overridden} onDone={() => setEditing(false)} />
          ) : (
            <button type="button" onClick={() => setEditing(true)} aria-label={`調整 ${etf.symbol} 買區`}
              className="mt-3 rounded-full border border-[var(--border)] px-4 py-1.5 text-sm text-[var(--dim)]">
              調整買區
            </button>
          )}
        </div>
      )}
    </article>
  );
}

const METRICS: { key: string; label: string; values: Record<string, number | null>; suffix: string; better: "high" | "low" }[] = [
  { key: "yield", label: "近12月配息殖利率", suffix: "%", better: "high",
    values: { "0050": 1.9, "006208": 4.5, "0056": 11.0, "00878": 12.1, "00919": 12.9, "00713": 6.4, "00406A": 27.2 } },
  { key: "ret5y", label: "近5年年化含息報酬", suffix: "%", better: "high",
    values: { "0050": 23.8, "006208": 23.9, "0056": 17.0, "00878": 17.5, "00919": null, "00713": 14.6, "00406A": null } },
  { key: "vol", label: "近6月波動（越低越穩）", suffix: "%", better: "low",
    values: { "0050": 39.6, "006208": 40.1, "0056": 34.6, "00878": 28.8, "00919": 25.7, "00713": 16.3, "00406A": 53.7 } },
  { key: "dd", label: "近1年最大回撤（越淺越好）", suffix: "%", better: "high",
    values: { "0050": -27.5, "006208": -27.3, "0056": -23.4, "00878": -19.9, "00919": -19.5, "00713": -12.6, "00406A": -42.2 } },
  { key: "expense", label: "總費用率（越低越好）", suffix: "%", better: "low",
    values: { "0050": 0.22, "006208": 0.23, "0056": 0.57, "00878": 0.52, "00919": 0.69, "00713": 0.72, "00406A": 0.785 } },
];

function CompareBars() {
  const [metricKey, setMetricKey] = useState("yield");
  const metric = METRICS.find((m) => m.key === metricKey) ?? METRICS[0]!;
  const rows = ETFS.map((e) => ({ etf: e, v: metric.values[e.symbol] ?? null }))
    .sort((a, b) => {
      if (a.v == null) return 1;
      if (b.v == null) return -1;
      return metric.better === "high" ? b.v - a.v : a.v - b.v;
    });
  const max = Math.max(...rows.map((r) => Math.abs(r.v ?? 0)), 1);
  return (
    <section aria-label="指標比較" className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
      <h2 className="text-lg font-bold">七檔指標比較</h2>
      <p className="mt-0.5 text-xs text-[var(--dim)]">2026-12-14 報告快照。00406A 是主動掩護性買權 ETF，殖利率口徑與被動型不同，不要只看這一欄排名。</p>
      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="選擇比較指標">
        {METRICS.map((m) => (
          <button key={m.key} type="button" onClick={() => setMetricKey(m.key)} aria-pressed={metricKey === m.key}
            className={`rounded-full px-3 py-1.5 text-sm ${metricKey === m.key ? "bg-[var(--accent)] font-medium text-[var(--on-accent)]" : "bg-[var(--surface2)] text-[var(--dim)]"}`}>
            {m.label}
          </button>
        ))}
      </div>
      <ul className="mt-4 space-y-2.5">
        {rows.map(({ etf, v }) => (
          <li key={etf.symbol} className="flex items-center gap-2">
            <span className="num w-16 shrink-0 text-sm font-medium">{etf.symbol}</span>
            <div className="h-5 flex-1 rounded bg-[var(--surface2)]">
              {v != null && (
                <div className={`h-full rounded ${etf.symbol === "00406A" ? "bg-[var(--warn)]" : "bg-[var(--accent)]"}`}
                  style={{ width: `${Math.max(3, (Math.abs(v) / max) * 100)}%` }} />
              )}
            </div>
            <span className="num w-20 shrink-0 text-right text-sm">
              {v != null ? `${v}${metric.suffix}${etf.symbol === "00406A" && metricKey === "yield" ? "*" : ""}` : "無完整資料"}
            </span>
          </li>
        ))}
      </ul>
      {metricKey === "yield" && <p className="mt-2 text-xs text-[var(--dim)]">*00406A 為月配 0.138 元年化帳面配息率，主要來自權利金；配息殖利率＝近12月配息÷2026-12-11 市價，不代表未來配息，配息也可能包含資本利得。</p>}
    </section>
  );
}

export function App() {
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState("0050");
  const [view, setView] = useState<"observe" | "backtest">("observe");
  const dashboard = useQuery({ queryKey: ["dashboard"], queryFn: () => api.getDashboard({}) });
  const refresh = useMutation({
    mutationFn: () => api.refreshQuotes({}),
    onError: () => {},
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["dashboard"] }),
  });

  const data = dashboard.data;
  const quotesBySymbol = useMemo(
    () => new Map((data?.quotes ?? []).map((q) => [q.symbol, q])),
    [data],
  );
  const overridesBySymbol = useMemo(
    () => new Map((data?.zoneOverrides ?? []).map((o) => [o.symbol, o])),
    [data],
  );
  const zonesFor = (etf: EtfInfo): Zones => overridesBySymbol.get(etf.symbol) ?? etf.zones;

  const autoRefreshed = useRef(false);
  useEffect(() => {
    if (!data || autoRefreshed.current) return;
    const fetched = data.quotes.map((q) => new Date(q.fetchedAt).getTime());
    const stale = data.quotes.length < ETFS.length || fetched.length === 0 ||
      data.quotes.some((q) => q.history.length < 65) ||
      // Cached before the candlestick chart: closes only, no open/high/low.
      data.quotes.some((q) => {
        const recent = q.history.slice(-30);
        return recent.length > 0 && recent.filter((p) => p.open != null).length < recent.length * 0.8;
      }) ||
      Date.now() - Math.max(...fetched) > 6 * 3600 * 1000;
    if (stale) {
      autoRefreshed.current = true;
      refresh.mutate();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  const inBuyZone = ETFS.filter((e) => {
    const p = quotesBySymbol.get(e.symbol)?.price;
    if (p == null) return false;
    const z = zonesFor(e);
    return (p >= z.z1Lo && p <= z.z1Hi) || (p >= z.z2Lo && p <= z.z2Hi) || (p >= z.z3Lo && p <= z.z3Hi);
  });
  const oversold = ETFS.filter((e) => {
    const closes = (quotesBySymbol.get(e.symbol)?.history ?? []).map((p) => p.close);
    const r = rsi14(closes) ?? e.rsiReport;
    return r < 30;
  });
  const latestAsOf = (data?.quotes ?? []).map((q) => q.asOf).filter(Boolean).sort().at(-1);
  const selectedEtf = ETFS.find((e) => e.symbol === selected) ?? ETFS[0]!;

  const chartRef = useRef<HTMLDivElement>(null);
  const selectFromCard = (symbol: string) => {
    setSelected(symbol);
    // The chart sits below all seven cards on a phone, so bring it into
    // view; otherwise tapping a card looks like nothing happened.
    requestAnimationFrame(() => {
      chartRef.current?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "start",
      });
    });
  };

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      <SafeAreaTopScrim backgroundColor="var(--bg)" />
      <main className="mx-auto max-w-5xl px-4 pb-10 pt-4">
        <nav aria-label="功能切換" className="flex gap-1.5">
          {([
            ["observe", "觀測"],
            ["backtest", "回測"],
          ] as ["observe" | "backtest", string][]).map(([v, label]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              aria-label={`切換到${label}`}
              onClick={() => setView(v)}
              className={`flex-1 rounded-full px-4 py-2 font-medium sm:flex-none sm:px-6 ${
                view === v
                  ? "bg-[var(--accent)] text-[var(--on-accent)]"
                  : "bg-[var(--surface)] text-[var(--dim)] shadow-sm"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
        {view === "backtest" ? (
          <BacktestView selected={selected} onSelect={setSelected} />
        ) : (
          <>
        <section aria-label="今日檢測摘要" className="mt-4 rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="text-xl font-bold">今日檢測</h1>
              <p className="mt-1 text-sm text-[var(--dim)]">
                {data && data.quotes.length > 0 ? (
                  <>
                    <span className="font-medium text-[var(--text)]">{inBuyZone.length} 檔在買區</span>
                    {inBuyZone.length > 0 && <>（{inBuyZone.map((e) => e.symbol).join("、")}）</>}
                    {"・"}
                    <span className="font-medium text-[var(--text)]">{oversold.length} 檔 RSI 超賣</span>
                    {oversold.length > 0 && <>（{oversold.map((e) => e.symbol).join("、")}）</>}
                  </>
                ) : "正在抓取最新報價…"}
              </p>
              {latestAsOf && (
                <p className="num mt-0.5 text-xs text-[var(--dim)]">
                  報價時間 {new Date(latestAsOf).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}（台北）
                </p>
              )}
              <p className="mt-0.5 text-xs text-[var(--dim)]" role="status">
                {refresh.isPending
                  ? "更新報價中…"
                  : data?.status?.error
                    ? "這次更新失敗，顯示的是上次抓到的報價。"
                    : data?.status?.asOf
                      ? `上次更新 ${new Date(data.status.asOf).toLocaleString("zh-TW", { timeZone: "Asia/Taipei", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}（台北）`
                      : ""}
              </p>
            </div>
            <button type="button" onClick={() => refresh.mutate()} disabled={refresh.isPending}
              aria-label="更新七檔 ETF 報價"
              className="rounded-full bg-[var(--accent)] px-5 py-2 font-medium text-[var(--on-accent)] disabled:opacity-50">
              {refresh.isPending ? "更新中…" : "更新報價"}
            </button>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-[var(--dim)]">
            市場背景（2026-12-14）：加權指數收 37,028 點、單日反彈 0.58%，但前一交易日曾重挫 2,066 點，修正來自升息預期與 AI 基礎設施融資疑慮；6 檔被動 ETF 當時全在 20/60/120 日均線之下。若加權跌破 36,000 點且放量、法人持續賣超，延後第二批；站回月線且量能回溫，才算修正趨緩。排程會在每個台股交易日收盤後自動更新一次。
          </p>
        </section>

        {dashboard.isError && (
          <p role="alert" className="mt-4 rounded-2xl bg-[var(--warn-bg)] p-4 text-sm text-[var(--warn)]">
            讀不到已儲存的報價，請按「更新報價」再試一次。
          </p>
        )}

        <p className="mt-4 text-sm text-[var(--dim)]">點任一檔卡片上方，即可切換下方走勢圖；走勢圖上方也有七檔代號可直接選。</p>
        <div className="mt-2 grid gap-4 md:grid-cols-2">
          {ETFS.map((etf) => (
            <EtfCard key={etf.symbol} etf={etf} quote={quotesBySymbol.get(etf.symbol)}
              zones={zonesFor(etf)} overridden={overridesBySymbol.has(etf.symbol)}
              selected={selected === etf.symbol} onSelect={() => selectFromCard(etf.symbol)} />
          ))}
        </div>

        <div className="mt-4 scroll-mt-4" ref={chartRef}>
          <PriceChart etf={selectedEtf} quote={quotesBySymbol.get(selectedEtf.symbol)}
            zones={zonesFor(selectedEtf)} onSelect={setSelected} />
        </div>

        <div className="mt-4">
          <TurtlePanel quotes={quotesBySymbol} selected={selected} onSelect={setSelected} />
        </div>

        <div className="mt-4"><CompareBars /></div>

        <section aria-label="怎麼選與配置" className="mt-4 rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
          <h2 className="text-lg font-bold">怎麼選</h2>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
            <li><strong>長期成長：0050。</strong>006208 同指數二選一，買兩檔等於重複買同一籃子，且台積電權重逾五成，不是買了就完全分散。</li>
            <li><strong>現金流：00878 較均衡、00919 較進攻。</strong>0056 已持有不必急著換；高股息三檔不必全買。</li>
            <li><strong>怕波動：00713</strong> 當穩定器，但費用最高、長期報酬較低。</li>
            <li><strong>00406A 只當小部位衛星</strong>，不能取代核心，也不能因跌到 6 元、殖利率變高就重壓。</li>
            <li>不要只看殖利率：高配息可能來自資本利得或淨值分配，要看含息總報酬、波動、費用與配息穩定度。</li>
          </ul>
          <h3 className="mt-4 font-bold">配置範例（研究框架，非個人化建議）</h3>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {ALLOCATIONS.map((a) => (
              <div key={a.name} className="rounded-xl bg-[var(--surface2)] p-3">
                <p className="font-medium">{a.name}</p>
                <p className="num mt-1 text-sm text-[var(--dim)]">{a.mix}</p>
              </div>
            ))}
          </div>
          <h3 className="mt-4 font-bold">分批執行方式</h3>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
            <li>長期資金分 3 批：<span className="num">30% / 40% / 30%</span>。若沒跌到第二區卻站上趨勢確認價，把第二批改為趨勢確認後買進，避免一路等不到。</li>
            <li>這不是預測最低點，也不是保證獲利；區間以 2026-12-14 收盤、均線、近60日低點與 RSI 估算，市場事件可能使價格快速穿越區間。</li>
            <li>單次配息達 2 萬元可能涉及二代健保補充保費，配息型 ETF 要把稅費納入現金流試算。</li>
            <li>均線與 RSI 只能描述趨勢與超賣程度，不能預測政策、財報或 AI 資本支出消息；每次加碼前重新檢查營收、獲利與配息來源。</li>
          </ul>
        </section>

        <footer className="mt-4 px-1 text-xs leading-relaxed text-[var(--dim)]">
          <p>資料來源：即時報價來自金融行情來源（Finnhub），日K開／高／低／收來自 Yahoo Finance（未還原權息，價格水準與買區一致），布林通道以收盤價計算；規模、配息、總費用率為證交所／公開 ETF 資料整理；近6月／近1年報酬、波動與最大回撤以 Yahoo Finance 還原價格計算；近5年年化含息報酬來自公開 ETF 報告（至 2026-12-07）。近1年含息報酬為還原權息價格計算，起訖日與公開報告略有差異，僅供同口徑比較。</p>
          <p className="mt-1">本頁是研究與檢測工具，不是投資建議；買區與配置範例不保證獲利，下單前請依自己的資金與風險承受度判斷。</p>
        </footer>
          </>
        )}
      </main>
    </div>
  );
}
