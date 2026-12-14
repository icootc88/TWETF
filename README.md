# TWETF — ETF觀測

台灣 ETF 觀測與策略研究專案，追蹤 0050、006208、0056、00878、00919、00713、00406A。

## 功能

- **觀測**：七檔報價、三批買區位置（30% / 40% / 30%，可自行調整）、RSI、距 20/60 日均線、指標比較。
- **日K買區圖**：蠟燭 K 線（紅漲綠跌）、布林通道 BB(20, 2) 上/中/下軌與 %B、帶寬、買區帶與趨勢確認線，3 個月 / 6 個月 / 1 年區間切換。
- **海龜法則**：N 值（20 日 ATR）、系統 1（20 日突破 / 10 日出場）與系統 2（55 日突破 / 20 日出場）訊號、2N 停損、0.5N 加碼（最多 4 單位）、部位規模試算、唐奇安通道疊圖。
- **回測**：三批分批 vs 一次買進 vs 定期定額、海龜策略 vs 買入持有、RSI × 跌幅參數矩陣、每年進場分段檢驗、0050/00878/00713/00406A 組合權重與再平衡回測；手續費、證交稅、滑點可調。
- **資料**：Yahoo Finance 日線與含息還原價；00919 自 2022-10-13、00406A 自 2026-06-02 起算並明確標示。報價每個台股交易日 14:00（收盤後）自動更新，也可手動刷新。

## 專案結構

```
client/src/   React 前端（App、Backtest、PriceChart、TurtlePanel、回測與海龜引擎）
server/src/   Server actions（報價/回測資料抓取與快取）與 Drizzle schema
drizzle/      資料庫 migrations
docs/         ETF 比較與分批買區研究報告（2026-12-14）
DATA-PLAN.md  資料來源與更新規劃
space.json    Muse space 設定
```

## 開發

本專案原本以 Muse TypeScript space 形式開發與運行（`space.json`），前端 React 19 + Recharts、後端 server actions + Drizzle/SQLite，套件管理使用 Bun。

```bash
bun install
bun run typecheck
bun run build
```

注意：`package.json` 中的 `@hatch/space-sdk` 為 Muse space runtime 依賴（本機路徑），在 Muse 環境外獨立運行時需以相容的 server-actions runtime 取代或自行改寫 `server/src/actions.ts` 的資料層；前端與策略引擎（`backtest-engine.ts`、`turtle.ts`）為純 TypeScript，可獨立重用。

## 策略說明

- 三批買區是逆勢分批的研究區間，不是預測最低點；海龜法則是順勢紀律，沒有固定停利價，靠跌破通道出場讓獲利奔跑。兩套邏輯互補對照。
- 00406A 為主動式月配息掩護性買權 ETF，配息主要來自選擇權權利金，有淨值侵蝕風險，定位為小額衛星部位而非核心持有。

## 免責聲明

本專案僅供研究與教育用途。歷史回測不代表未來表現，不構成投資建議。投資有風險，請自行評估。

## Update 機制

「ETF觀測」空間是開發主線，TWETF repo 是公開鏡像，同步方式如下：

1. **偵測**：Muse 端 hook 每 30 分鐘比對空間原始碼與上次 push 的檔案雜湊（`scripts/twetf-sync.py --check`），有變更才喚醒同步工作，沒變更保持安靜。
2. **打包**：`scripts/twetf-sync.py --push` 把空間原始碼複製到 repo 套件（保留 README、.gitignore、docs），排除資料庫、快取、node_modules 與環境變數，push 前做密鑰掃描。
3. **上傳**：只 push 有變更的檔案到 `main`，commit 訊息列出變更檔案；成功後記錄 commit SHA 與檔案雜湊，作為下次比對基準。
4. **手動觸發**：隨時對 Muse 說「同步 TWETF」，或在本機執行 `python3 scripts/twetf-sync.py --push`（需 Muse GitHub 連接器環境）。

注意：刪除檔案不會自動同步到 repo（push 機制不支援刪除），需人工處理並在 commit 訊息註明。
