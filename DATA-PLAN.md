# Data Plan

## Context provenance
- `把以上ETF資料做成『ETF觀測』空間，我可隨時檢測` (verbatim build request; the space is a re-checkable dashboard for the 7 ETFs discussed: 0050, 006208, 0056, 00878, 00919, 00713, 00406A)
- Research report at research_notes/etf-observation/report.md (handed-off source, dated 2026-12-14): comparison table (定位/規模/總費用率/近12月配息殖利率/近6月報酬/近1年含息/波動/最大回撤/近5年年化), selection guidance, allocation examples, staged buy zones + RSI + trend-confirm prices, market state (加權 37,028, 36,000 防線), 00406A covered-call warning. All embedded with dates/caveats; sources named in report: 證交所/公開 ETF 資料整理、Yahoo Finance 還原價格、公開 ETF 報告.
- Refresh trigger from handoff: `每個台股交易日收盤後更新一次` → weekday ~14:00 Asia/Taipei scheduled refresh of quotes + manual refresh button.

## Tested sources
### ctx.tool.finance_ticker (managed finance channel)
**Used by**: `refreshQuotes` action (scheduled + manual + first-load), cached in DB, read by `getDashboard`
**Test command**: `bun /opt/muse/assets/spaces/ts-runtime/dist/probe-ctx.js < /tmp/probe-etf.ts` calling finance_ticker for 0050.TW, 006208.TW, 0056.TW, 00878.TW, 00919.TW, 00713.TW, 00406A.TW with interval 1d
**Sample output**: all 7 resolved exact; 0050.TW price 87.05, change +1.0447%, as_of 2026-12-14T09:33:04Z; 00406A.TW price 6.09 +0.6612% but history points length 0; 0050 with since 2025-12-01 returns 250 daily points. Prices match report 12/14 closes exactly.
**Processing**: fetch each symbol with interval 1d and since ~13 months ago; store price/change/as_of + daily closes JSON per symbol via refreshEach (failed fetch keeps stored row). Compute client/server-side from closes: MA20/60/120, RSI14, distance to trend-confirm price, zone status vs report zones.
**History-gap fix (2026-12-14, user: 00919 00406a 缺數據)**: finance_ticker returns a price but 0 history points for both 00919 and 00406A, so their RSI fell back to the 12/14 report value, MA distances were missing, and their charts were empty. `refreshQuotes` now supplements from the Yahoo Finance chart API (`range=2y&interval=1d`, unadjusted closes so levels match buy zones) whenever history has <65 points, and uses Yahoo as a full quote fallback if finance_ticker fails. Verified 2026-12-14: 00919.TW 485 daily closes 2024-12-16→2026-12-14 (last 26.50), 00406A.TW 134 closes 2026-06-02→2026-12-14 (last 6.09), matching finance_ticker prices. Client auto-refreshes on open when any cached history is <65 points so the gap self-heals without waiting for the schedule.

## Long-term data behavior
- **Refresh policy**: scheduled weekday after TW close (~14:00 Asia/Taipei; holidays just refetch same close), manual refresh button, auto-refresh on open when cache empty or >6h stale during/after trading hours. Always render as_of.
- **Growth**: one snapshot row per symbol (upsert), bounded.
- **Ordering**: fixed report order 0050, 006208, 0056, 00878, 00919, 00713, 00406A.
- **Time semantics**: quote as_of rendered Asia/Taipei; report snapshot metrics labeled 2026-12-14 (規模/配息/費用率約 2026-12-11), never presented as live.
- **Zones**: report buy zones are defaults in code; user can edit per-ETF zones/trend price, persisted as overrides in DB; reset to report values available.

## Rejected approaches
- **Tried**: plain fetch to TWSE/Yahoo APIs
  **Why rejected**: managed finance_ticker channel already returns exact TW ETF quotes + history; no need for declared hosts or scraping.
- **Tried**: auto-recomputing buy zones daily
  **Why rejected**: zones are the user's agreed plan from the report; silently moving them would break the staged-buy discipline. Live MA/RSI shown alongside instead, zones editable by user.

## Backtest addition (2026-12-14, user: 把回測功能加進ETF觀測)
- Spec: research_notes/etf-backtest/report.md — staged 30/40/30 vs lump-sum vs DCA, parameter matrix (RSI 25/30/35 × drop -5/-10/-15%), walk-forward/segment check, portfolio backtest (0050/00878/00713/00406A), adjustable fee/tax/slippage, honest data-period labels. Method borrowed from lo2cin4/lo2cin4bt conceptually; no code copied (CC BY-NC 4.0).

### Yahoo Finance chart API (plain fetch, declared host: query1.finance.yahoo.com)
**Used by**: `getBacktestData` action; cached in `backtest_series` table; refreshed when missing, >24h stale, or manual force. Client computes all backtests locally from the series.
**Test command**: probe-ctx fetch + curl to `https://query1.finance.yahoo.com/v8/finance/chart/<symbol>.TW?range=10y&interval=1d&events=div%2Csplit` for all 7 symbols
**Sample output**: all 7 return daily adjclose (dividend+split adjusted): 0050 2430 pts 2016-12-14→2026-12-14 (13.36→87.05), 006208/0056 2432 pts, 00878 1565 pts from 2020-07-10, 00919 1011 pts from 2022-10-13, 00713 2245 pts from 2017-09-19, 00406A 134 pts from 2026-06-02 (9.24→6.09). Max daily move ±10% (TW limit), no fake jumps.
**Processing**: store parallel dates/adj arrays (adj rounded 4dp). range=10y deliberately: range=max returns monthly bars, and period1=0 daily has a fake -75% jump in 0050 on 2014-01-02 (pre-2014 segment not split-adjusted). Yahoo stamps TW bars 09:00 Asia/Taipei = 01:00 UTC, so UTC date = Taipei trading date.
**Rejected**: ctx.tool.finance_ticker for backtest history — daily capped at 250 pts (~1y), close is not dividend-adjusted, 00919/00406A return 0 history points, and 0050 long weekly/monthly series has a +330% artifact jump at the 2025-06 split. Still used for live quotes (unchanged).
**Backtest assumptions shown in UI**: dividends reinvested via adjclose, idle cash 0%, fractional shares, close-price fills, fee 0.1425% / ETF tax 0.1% on sells / slippage 0.05% defaults (adjustable), Sharpe rf=0, CAGR hidden under 1y, 00406A short-history + covered-call NAV-erosion warnings, "歷史回測不代表未來表現，不構成投資建議".

## Candlestick + Bollinger Bands (2026-12-14, user: 走勢買區圖，加入BB技術分析線，改成竹Ｋ線)
- Interpreted 竹Ｋ線 as 日K線 (daily candlesticks). `refreshQuotes` now always fetches Yahoo Finance daily OHLC (`range=2y&interval=1d`, unadjusted so levels match buy zones) and prefers it as history when ≥20 points; finance_ticker still supplies live price/change and is the fallback history (close-only). History JSON points gained nullable open/high/low; old cached rows parse with nulls and the client auto-refreshes once on open when recent points lack OHLC.
- Verified 2026-12-14 via curl: 0050.TW chart API returns open/high/low/close arrays (last bar 2026-12-14 O 87.70 H 88.70 L 86.75 C 87.05).
- Client: PriceChart.tsx renders daily candles (Taiwan red-up/green-down) + Bollinger Bands BB(20,2) computed from closes (population σ), latest %B/bandwidth readout, BB/買區帶 toggles, OHLC+BB tooltip; buy-zone bands and trend-confirm line retained.

## Turtle strategy (2026-12-14, user: 增加海龜法則建立停利停損策略)
- Spec: research_notes/etf-turtle/report.md — long-only Turtle Trading as trend-following take-profit/stop-loss discipline complementing staged buy zones: N=20d Wilder ATR, System1 20d breakout/10d exit, System2 55d/20d, 2N stop (raised 0.5N per add, simplified+labeled), pyramid +0.5N up to 4 units, unit shares=(capital*risk%)/N (risk default 1%, adjustable), no fixed take-profit (channel exit; +2N/+4N shown as non-original reference only).
- Observe page: TurtlePanel per-ETF signal (N, breakout/exit levels + distances, status 等待突破/趨勢中/跌破出場, 2N stop if entering today, unit sizing with editable capital/risk) computed from cached unadjusted OHLC history; PriceChart gains toggleable Donchian 20/55 overlay (prior days excl. today) alongside BB/zones.
- Backtest page: turtle section (system1/2 switch resetting entry/exit days, adjustable entry/exit days, stop N multiple, risk%, max units) vs lump-sum buy-and-hold, same ETF/period/capital/costs; metrics incl. win rate, round trips, avg holding trading days, exposure; per-fill records with entry/add/stop/channel-exit reasons. Fills are intraday-trigger based (gap fills at open; stop beats add same day); cash account caps adds (no margin), noted in UI. Whipsaw/low-win-rate and 00406A short-history warnings shown.
- Data: migration 0004 adds open/high/low to backtest_series; fetchAdjustedSeries scales Yahoo OHLC by adjclose/close factor; rows cached before OHLC (high='[]') treated as stale and refetched. Verified 2026-12-14 via getBacktestData: all 7 series returned parallel adjusted OHLC (0050 2430 bars, 00919 from 2022-10-13, 00406A 134 bars from 2026-06-02). Engine sanity-checked on synthetic series (breakout entry, pyramid add, channel exit, cash cap).
