// 2026-12-14 研究報告快照資料（規模/配息/費用率約 2026-12-11 公開資料）。
// 即時價格由伺服器報價覆蓋；這裡的數字是報告當下口徑，畫面會標日期。
export interface EtfInfo {
  symbol: string;
  name: string;
  role: string;
  reportPrice: number;
  aum: string;
  expense: string;
  yield12m: string;
  ret6m: string;
  ret1y: string;
  vol6m: string;
  maxDd1y: string;
  ret5y: string;
  rsiReport: number;
  zones: { z1Lo: number; z1Hi: number; z2Lo: number; z2Hi: number; z3Lo: number; z3Hi: number; trend: number };
  note: string;
}

export const ETFS: EtfInfo[] = [
  {
    symbol: "0050", name: "元大台灣50", role: "市值型核心",
    reportPrice: 87.05, aum: "23,082 億", expense: "0.22%", yield12m: "1.9%",
    ret6m: "-12.3%", ret1y: "41.4%", vol6m: "39.6%", maxDd1y: "-27.5%", ret5y: "23.8%",
    rsiReport: 36.3,
    zones: { z1Lo: 85, z1Hi: 88, z2Lo: 80, z2Hi: 83, z3Lo: 74, z3Hi: 78, trend: 92.3 },
    note: "長期資產成長優先。與 006208 追蹤同一臺灣50指數、台積電權重逾五成；規模大、流動性佳、費用略低。兩檔二選一，不要重複買。",
  },
  {
    symbol: "006208", name: "富邦台50", role: "市值型核心",
    reportPrice: 195.95, aum: "3,816 億", expense: "0.23%", yield12m: "4.5%",
    ret6m: "-12.0%", ret1y: "41.4%", vol6m: "40.1%", maxDd1y: "-27.3%", ret5y: "23.9%",
    rsiReport: 36.7,
    zones: { z1Lo: 192, z1Hi: 198, z2Lo: 180, z2Hi: 188, z3Lo: 167, z3Hi: 176, trend: 207.8 },
    note: "不是不好，但與 0050 是同一籃子。差別在規模、流動性、配息月份與入手價格；新資金優先比較 0050。",
  },
  {
    symbol: "0056", name: "元大高股息", role: "高股息",
    reportPrice: 44.52, aum: "7,096 億", expense: "0.57%", yield12m: "11.0%",
    ret6m: "-4.9%", ret1y: "36.1%", vol6m: "34.6%", maxDd1y: "-23.4%", ret5y: "17.0%",
    rsiReport: 33.3,
    zones: { z1Lo: 43.5, z1Hi: 45.0, z2Lo: 40.5, z2Hi: 42.5, z3Lo: 37.5, z3Hi: 39.5, trend: 47.2 },
    note: "歷史最久、規模大，以預測現金股利選股；近5年年化與波動沒有明顯勝過 00878。已持有不必急著換，新資金可優先比較 00878。",
  },
  {
    symbol: "00878", name: "國泰永續高股息", role: "高股息＋ESG",
    reportPrice: 27.47, aum: "5,608 億", expense: "0.52%", yield12m: "12.1%",
    ret6m: "-6.8%", ret1y: "44.8%", vol6m: "28.8%", maxDd1y: "-19.9%", ret5y: "17.5%",
    rsiReport: 28.6,
    zones: { z1Lo: 27.0, z1Hi: 27.8, z2Lo: 25.5, z2Hi: 26.5, z3Lo: 23.5, z3Hi: 24.5, trend: 29.1 },
    note: "現金流優先、能接受波動的均衡選擇：ESG＋過去三年平均殖利率篩選 30 檔，費用在高股息組較低。12/14 RSI 已進超賣區。",
  },
  {
    symbol: "00919", name: "群益台灣精選高息", role: "高股息進攻",
    reportPrice: 26.50, aum: "5,501 億", expense: "0.69%", yield12m: "12.9%",
    ret6m: "-6.1%", ret1y: "35.3%", vol6m: "25.7%", maxDd1y: "-19.5%", ret5y: "無完整5年",
    rsiReport: 25.6,
    zones: { z1Lo: 26.0, z1Hi: 26.8, z2Lo: 24.5, z2Hi: 25.5, z3Lo: 22.5, z3Hi: 23.5, trend: 28.2 },
    note: "偏重宣告股利與高息，配息率更高但費用也更高、成立時間較短（2022/10）。12/14 RSI 超賣最深，短線反彈機率高於追空，但不代表底部確認。",
  },
  {
    symbol: "00713", name: "元大台灣高息低波", role: "高息低波",
    reportPrice: 59.25, aum: "995 億", expense: "0.72%", yield12m: "6.4%",
    ret6m: "+3.7%", ret1y: "24.7%", vol6m: "16.3%", maxDd1y: "-12.6%", ret5y: "14.6%",
    rsiReport: 36.3,
    zones: { z1Lo: 58, z1Hi: 60, z2Lo: 55, z2Hi: 57, z3Lo: 51, z3Hi: 53.5, trend: 59.8 },
    note: "怕大跌的穩定器：波動與回撤明顯低於其他五檔，前五大以電信、民生消費為主。代價是長期報酬與配息率較低、總費用率最高、規模最小。",
  },
  {
    symbol: "00406A", name: "主動中信台灣收益", role: "主動選股＋掩護性買權・月配",
    reportPrice: 6.09, aum: "約1,734–1,937 億", expense: "經理+保管 0.785%", yield12m: "月配0.138元，年化帳面約27.2%*",
    ret6m: "近3月 -33.4%", ret1y: "掛牌後含息仍為負", vol6m: "約53.7%", maxDd1y: "約-42.2%", ret5y: "2026/06才掛牌",
    rsiReport: 42.6,
    zones: { z1Lo: 5.8, z1Hi: 6.2, z2Lo: 5.2, z2Hi: 5.6, z3Lo: 4.6, z3Hi: 5.0, trend: 6.6 },
    note: "要分開看：靠主動選股＋賣出臺指買權權利金配息，淨值已由 10 元發行價跌至 6 元附近，年化配息率升高主要來自價格下跌。若月配維持 0.138 元，一年配出約 1.656 元，基金需賺取相近幅度才能維持淨值，否則就是領息但本金縮水。只適合小部位現金流衛星，不適合作穩健核心；月配下修或跌破 5.7 元前低站不回來，應重新評估，不要只因殖利率變高就加碼。",
  },
];

export const ALLOCATIONS = [
  { name: "成長型", mix: "0050 70% ＋ 00878/00919 20% ＋ 00713 10%" },
  { name: "均衡型", mix: "0050 50% ＋ 00878 30% ＋ 00713 20%" },
  { name: "現金流型", mix: "00878/00919 50% ＋ 00713 30% ＋ 0050 20%" },
];
