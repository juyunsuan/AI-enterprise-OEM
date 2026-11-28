"use client";

import { ShopOutlined } from "@ant-design/icons";
import { Button, Tag } from "antd";
import Link from "next/link";
import { useEffect, useState } from "react";
import { serviceMarketApi } from "@/api/service-market";
import { EmptyState, Panel, type HeroTab } from "@/components/ui/panel";
import type { ServiceMarketProduct } from "@enterprise/contracts";

/** 各业务板块顶栏的「服务商城」页签：只展示该板块可购商品，不提供发布入口。 */
export function digitalMarketTab(label = "服务商城"): HeroTab {
  return { key: "digital-market", label: <><ShopOutlined aria-hidden /> {label}</> };
}

export function BoardDigitalMarketTab({
  domain,
  label,
  type = "SERVICE",
}: {
  domain: string;
  label: string;
  type?: "SERVICE" | "DIGITAL";
}) {
  const [items, setItems] = useState<ServiceMarketProduct[]>([]);
  const [, setLoading] = useState(false);

  useEffect(() => {
    setLoading(true);
    serviceMarketApi
      .products({ query: { domain, type, page: 1, pageSize: 48 } })
      .then((page) => setItems(page?.list ?? []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [domain, type]);

  return (
    <Panel title={label}>
      {items.length ? (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill,minmax(240px,1fr))",
            gap: 12,
          }}
        >
          {items.map((item) => (
            <Link key={item.id} href={`/service-market/product/${item.id}`}>
              <div className="panel" style={{ padding: 14, height: "100%" }}>
                <div style={{ fontWeight: 600 }}>{item.title}</div>
                <div className="text-12 muted" style={{ margin: "6px 0", minHeight: 32 }}>
                  {item.subtitle || item.description.slice(0, 50) || "—"}
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 8 }}>
                  <Tag>{item.type === "DIGITAL" ? "数字商品" : "服务商品"}</Tag>
                  <Tag color="blue">
                    {item.minPoints == null ? "询价" : `${item.minPoints} 积分起`}
                  </Tag>
                </div>
                <div className="text-12 muted">{item.storeName || "服务商"}</div>
                <Button type="primary" block style={{ marginTop: 8 }}>
                  查看并购买
                </Button>
              </div>
            </Link>
          ))}
        </div>
      ) : (
        <EmptyState text="本板块暂无可购商品" />
      )}
    </Panel>
  );
}
