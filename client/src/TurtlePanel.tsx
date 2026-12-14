import { useMemo, useState } from "react";
import { ETFS } from "./data";
import type { HistoryPoint } from "./PriceChart";
import { barsFromHistory, turtleSignal, unitShares, type TurtleStatus } from "./turtle";

const fmt = (n: number, d = 2) =>
  n.toLocaleString("zh-TW", { minimumFractionDigits: d, maximumFractionDigits: d });

const STATUS: Record<TurtleStatus, { label: string; cls: string }> = {
  trend55: { label: "趨勢中・突破55日高", cls: "bg-[var(--accent)] text-[var(--on-accent)]" },
  trend20: { label: "趨勢中・突破20日高", cls: "bg-[var(--accent)] text-[var(--on-accent)]" },
  exit: { label: "跌破10日低・出場訊號", cls: "bg-[var(--up)] text-white" },
  wait: { label: "等待突破", cls: "bg-[var(--surface2)] text-[var(--dim)]" },
  nodata: { label: "歷史資料不足", cls: "bg-[var(--surface2)] text-[var(--dim)]" },
};

function Cell({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <dt className="font-sans text-xs text-[var(--dim)]">{label}</dt>
      <dd className="font-medium">{value}</dd>
      {sub && <dd className="text-[11px] text-[var(--dim)]">{sub}</dd>}
    </div>
  );
}

/** Distance from price to a level above it (breakout) or below it (exit). */
function distText(price: number, level: number | null, kind: "entry" | "exit"): string {
  if (level == null || price <= 0) return "資料不足";
  const pct = ((level - price) / price) * 100;
  if (kind === "entry") {
    return pct > 0 ? `還差 +${pct.toFixed(1)}% 突破` : `已突破 ${Math.abs(pct).toFixed(1)}%`;
  }
  return pct < 0 ? `跌 ${Math.abs(pct).toFixed(1)}% 觸及出場` : `已跌破 ${pct.toFixed(1)}%`;
}

export function TurtlePanel({
  quotes,
  selected,
  onSelect,
}: {
  quotes: Map<string, { price: number | null; history: HistoryPoint[] }>;
  selected: string;
  onSelect: (symbol: string) => void;
}) {
  const [capitalWan, setCapitalWan] = useState(100);
  const [riskPct, setRiskPct] = useState(1);
  const capital = Math.max(0, capitalWan || 0) * 10000;

  const signals = useMemo(
    () =>
      ETFS.map((etf) => {
        const quote = quotes.get(etf.symbol);
        const price = quote?.price ?? null;
        const bars = barsFromHistory(quote?.history ?? []);
        return { etf, price, signal: price != null ? turtleSignal(bars, price) : null };
      }),
    [quotes],
  );

  return (
    <section aria-label="海龜法則停利停損" className="rounded-2xl bg-[var(--surface)] p-4 shadow-sm">
      <h2 className="text-lg font-bold">海龜法則：停利停損紀律</h2>
      <p className="mt-1 text-sm leading-relaxed text-[var(--dim)]">
        海龜是趨勢跟隨策略，和上方三批買區（跌下來逆勢分批買）方向相反、互補對照：
        突破近20日高點（系統1）或55日高點（系統2）才進場，每上漲 0.5N 加碼一單位（最多4單位），
        停損放在進場價 −2N（每加碼一單位，整體停損上移 0.5N）。
        <strong className="text-[var(--text)]">海龜沒有固定停利價</strong>——跌破近10日低點（系統1）或20日低點（系統2）才出場，
        用移動出場讓獲利奔跑；下方的 +2N／+4N 只是參考對照，不是原版規則。
        N 是20日平均真實波幅（ATR），代表這檔每天大概波動多少，部位大小也由它決定：
        每單位股數 ＝（總資金 × 每單位風險%）÷ N。
      </p>

      <div className="mt-3 flex flex-wrap items-end gap-x-5 gap-y-3">
        <label className="text-xs text-[var(--dim)]">
          總資金
          <span className="mt-0.5 flex items-center gap-1">
            <input
              aria-label="海龜部位計算總資金萬元"
              type="number"
              inputMode="decimal"
              value={Number.isFinite(capitalWan) ? capitalWan : ""}
              step={10}
              min={0}
              onChange={(e) => setCapitalWan(Number(e.target.value))}
              className="num w-24 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
            />
            <span>萬元</span>
          </span>
        </label>
        <label className="text-xs text-[var(--dim)]">
          每單位風險（原版 1%）
          <span className="mt-0.5 flex items-center gap-1">
            <input
              aria-label="海龜每單位風險百分比"
              type="number"
              inputMode="decimal"
              value={Number.isFinite(riskPct) ? riskPct : ""}
              step={0.1}
              min={0}
              max={5}
              onChange={(e) => setRiskPct(Number(e.target.value))}
              className="num w-24 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 text-sm text-[var(--text)]"
            />
            <span>%</span>
          </span>
        </label>
        <p className="max-w-md text-xs leading-relaxed text-[var(--dim)]">
          一單位市值佔資金的比例 ＝ 每單位風險% ÷（N÷價格）。以目前七檔來看，修正期波動放大，
          N 約為價格的 1.8–6.2%，用原版 1% 風險算一單位約佔資金 16–55%（下方每檔都即時算給你看）；
          波動平靜、N 變小時單位會放大，現金帳戶加碼到第3、4單位可能受限，
          想完整金字塔加碼可把風險降到 0.25–0.5% 試算。股數含零股、未取整到整張（1張＝1,000股）。
        </p>
      </div>

      <div className="mt-2 divide-y divide-[var(--border)]">
        {signals.map(({ etf, price, signal }) => {
          const status = signal ? STATUS[signal.status] : STATUS.nodata;
          const unit =
            signal?.n != null && price != null ? unitShares(capital, riskPct, signal.n) : null;
          return (
            <article key={etf.symbol} className="py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                <button
                  type="button"
                  onClick={() => onSelect(etf.symbol)}
                  aria-pressed={selected === etf.symbol}
                  aria-label={`在走勢圖顯示 ${etf.symbol} ${etf.name} 海龜通道`}
                  className="rounded-lg text-left"
                >
                  <span className="num font-bold">{etf.symbol}</span>{" "}
                  <span className="font-medium">{etf.name}</span>
                  {price != null && <span className="num ml-2 text-[var(--dim)]">{fmt(price)}</span>}
                </button>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${status.cls}`}>
                  {status.label}
                </span>
                {selected === etf.symbol && (
                  <span className="text-xs text-[var(--accent)]">走勢圖顯示中（開「海龜通道」看通道線）</span>
                )}
              </div>
              {signal && price != null ? (
                <dl className="num mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
                  <Cell
                    label="N 值（20日ATR）"
                    value={signal.n != null ? fmt(signal.n) : "—"}
                    sub={
                      signal.nPct != null
                        ? `約價格 ${signal.nPct.toFixed(1)}%${signal.nApprox ? "・歷史短，近似值" : ""}`
                        : undefined
                    }
                  />
                  <Cell
                    label="系統1 突破價（20日高）"
                    value={signal.entry20 != null ? fmt(signal.entry20) : "—"}
                    sub={distText(price, signal.entry20, "entry")}
                  />
                  <Cell
                    label="系統1 出場價（10日低）"
                    value={signal.exit10 != null ? fmt(signal.exit10) : "—"}
                    sub={distText(price, signal.exit10, "exit")}
                  />
                  <Cell
                    label="系統2 突破價（55日高）"
                    value={signal.entry55 != null ? fmt(signal.entry55) : "—"}
                    sub={
                      signal.entry55 != null
                        ? distText(price, signal.entry55, "entry")
                        : `歷史 ${signal.bars} 日，不足55日`
                    }
                  />
                  <Cell
                    label="系統2 出場價（20日低）"
                    value={signal.exit20 != null ? fmt(signal.exit20) : "—"}
                    sub={distText(price, signal.exit20, "exit")}
                  />
                  <Cell
                    label="今日進場 2N 停損價"
                    value={signal.stopIfEnter != null ? fmt(signal.stopIfEnter) : "—"}
                    sub={
                      signal.stopIfEnter != null
                        ? `距現價 ${(((signal.stopIfEnter - price) / price) * 100).toFixed(1)}%`
                        : undefined
                    }
                  />
                  <Cell
                    label="參考停利 +2N／+4N（非原版）"
                    value={
                      signal.refPlus2N != null && signal.refPlus4N != null
                        ? `${fmt(signal.refPlus2N)}／${fmt(signal.refPlus4N)}`
                        : "—"
                    }
                    sub="原版用通道出場，不設固定停利"
                  />
                  <Cell
                    label="每單位股數"
                    value={unit != null ? `${fmt(Math.round(unit), 0)} 股` : "—"}
                    sub={
                      unit != null
                        ? `約 ${(unit / 1000).toFixed(1)} 張・市值 ${fmt((unit * price) / 10000, 1)} 萬`
                        : undefined
                    }
                  />
                </dl>
              ) : (
                <p className="mt-1 text-sm text-[var(--dim)]">尚無報價，按上方「更新報價」抓取後計算。</p>
              )}
              {etf.symbol === "00406A" && (
                <p className="mt-1.5 text-xs text-[var(--warn)]">
                  00406A 歷史短、配息含選擇權權利金且淨值有侵蝕風險，海龜訊號僅供參考，不要只因突破就重壓。
                </p>
              )}
            </article>
          );
        })}
      </div>

      <p className="mt-2 text-xs leading-relaxed text-[var(--dim)]">
        狀態以最新收盤價對照「不含今日」的近20／55日高點與近10／20日低點判斷；突破價、出場價每天隨新K線移動。
        海龜在盤整市會連續假突破、被停損洗出（whipsaw），勝率通常偏低，靠少數大趨勢把獲利賺回來——
        這是它的設計，不是故障，但要有連續小虧的心理準備。想驗證它在這七檔的歷史表現，到「回測」分頁的海龜策略區。
        本面板是紀律工具，不是投資建議。
      </p>
    </section>
  );
}
