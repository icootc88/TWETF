import { useQuery } from "@tanstack/react-query";
import { api } from "./api";
import { ETFS } from "./data";
import { List, WidgetFrame } from "./widget-kit";
import { widgetId } from "./spaceTarget";

function shortStatus(price: number, z: (typeof ETFS)[number]["zones"]): { label: string; rank: number } {
  if (price >= z.z3Lo && price <= z.z3Hi) return { label: "恐慌區", rank: 0 };
  if (price >= z.z2Lo && price <= z.z2Hi) return { label: "第二批區", rank: 1 };
  if (price >= z.z1Lo && price <= z.z1Hi) return { label: "第一批區", rank: 2 };
  if (price < z.z3Lo) return { label: "跌破恐慌區", rank: 0 };
  if (price >= z.trend) return { label: "站上確認價", rank: 3 };
  return { label: "等進區", rank: 4 };
}

export function Widget() {
  const dashboard = useQuery({ queryKey: ["dashboard"], queryFn: () => api.getDashboard({}) });
  const quotes = new Map((dashboard.data?.quotes ?? []).map((q) => [q.symbol, q]));
  const overrides = new Map((dashboard.data?.zoneOverrides ?? []).map((o) => [o.symbol, o]));

  const rows = ETFS.map((etf) => {
    const price = quotes.get(etf.symbol)?.price ?? null;
    const zones = overrides.get(etf.symbol) ?? etf.zones;
    const status = price != null ? shortStatus(price, zones) : { label: "尚無報價", rank: 5 };
    return { etf, price, ...status };
  }).sort((a, b) => a.rank - b.rank);


  return (
    <WidgetFrame>
      <div data-widget={widgetId ?? "default"} style={{ display: "contents" }}>
        <List
          title="ETF買區檢測"
          empty="尚無報價，點開更新"
          items={rows.map((r) => ({
            id: r.etf.symbol,
            title: `${r.etf.symbol} ${r.etf.name}`,
            detail: r.price != null ? `${r.price.toFixed(2)}・${r.label}` : r.label,
          }))}
        />
      </div>
    </WidgetFrame>
  );
}
