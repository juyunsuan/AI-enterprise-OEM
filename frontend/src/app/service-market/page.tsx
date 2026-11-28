"use client";

import { SearchOutlined } from "@ant-design/icons";
import { Button, Input, Select, Tag } from "antd";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { serviceMarketApi } from "@/api/service-market";
import { EmptyState, PageHero, Panel, type HeroTab } from "@/components/ui/panel";
import { useSession } from "@/lib/session";
import {
  SERVICE_MARKET_DOMAINS,
  SERVICE_MARKET_PRICE_GUIDE_LABELS,
  type ServiceMarketCategory,
  type ServiceMarketProduct,
} from "@enterprise/contracts";
import { ServiceMarketManagePanel } from "./_components/manage-panel";
import { ServiceMarketOrdersPanel } from "./_components/orders-panel";

const DOMAIN_LABELS: Record<string, string> = {
  MARKETING: "营销服务",
  SUPPLY: "供销网络",
  TAX: "财税服务",
  OVERSEAS: "跨境出海",
  FLEX: "灵活用工",
  LOGISTICS: "物流服务",
  SMART: "IT服务",
  IP: "知识产权",
  LEGAL: "法律服务",
  THINK_TANK: "智库服务",
  ASSET: "资产交易",
};

export default function ServiceMarketPage() {
  const { me } = useSession();
  const [categories, setCategories] = useState<ServiceMarketCategory[]>([]);
  const [items, setItems] = useState<ServiceMarketProduct[]>([]);
  const [domain, setDomain] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [keyword, setKeyword] = useState("");
  const [activeTab, setActiveTab] = useState("mall");
  const [, setLoading] = useState(false);

  const roles = (me?.roles || []) as string[];
  const identities = ((me?.identities || []) as string[]);
  const canManage =
    roles.includes("SERVICE_PROVIDER") ||
    roles.includes("PLATFORM_ADMIN") ||
    identities.includes("SERVICE_PROVIDER") ||
    identities.includes("PLATFORM_ADMIN");

  const tabs: HeroTab[] = [
    { key: "mall", label: "服务商城" },
    { key: "orders", label: "我的订单" },
    ...(canManage ? [{ key: "manage", label: "商家中心" }] : []),
  ];

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const nextDomain = query.get("domain") || "";
    const nextCategory = query.get("categoryId") || "";
    const wantedTab = query.get("tab") || "";
    if (nextDomain) setDomain(nextDomain);
    if (nextCategory) setCategoryId(nextCategory);
    if (wantedTab === "orders") setActiveTab("orders");
    if (wantedTab === "manage" && canManage) setActiveTab("manage");
  }, [canManage]);

  useEffect(() => {
    serviceMarketApi
      .categories({ query: {} })
      .then((rows) =>
        setCategories(
          (rows ?? []).filter(
            (row) => row.enabled && row.domain !== "DIGITAL",
          ),
        ),
      )
      .catch(() => setCategories([]));
  }, []);

  useEffect(() => {
    if (activeTab !== "mall") return;
    setLoading(true);
    serviceMarketApi
      .products({
        query: {
          domain: domain || undefined,
          categoryId: categoryId || undefined,
          keyword: keyword || undefined,
          type: "SERVICE",
          page: 1,
          pageSize: 48,
        },
      })
      .then((page) => setItems(page?.list ?? []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [activeTab, domain, categoryId, keyword]);

  const leaves = useMemo(
    () => categories.filter((row) => !domain || row.domain === domain),
    [categories, domain],
  );

  return (
    <>
      <PageHero
        title="服务商城"
        desc="服务商品按板块由对应类目服务商发布；数字商品在「数字资产管理 → 数字商城」发布与购买。"
        tabs={tabs}
        activeTab={activeTab}
        onTabChange={setActiveTab}
      />
      {activeTab === "orders" ? (
        <ServiceMarketOrdersPanel />
      ) : activeTab === "manage" && canManage ? (
        <ServiceMarketManagePanel />
      ) : (
        <>
          <Panel title="筛选" extra={<span className="text-12 muted">{items.length} 件商品</span>}>
            <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
              <Select
                allowClear
                placeholder="全部板块"
                style={{ width: 160 }}
                value={domain || undefined}
                onChange={(value) => {
                  setDomain(value || "");
                  setCategoryId("");
                }}
                options={SERVICE_MARKET_DOMAINS.filter((value) => value !== "DIGITAL").map((value) => ({
                  value,
                  label: DOMAIN_LABELS[value] || value,
                }))}
              />
              <Select
                allowClear
                placeholder="全部类目"
                style={{ width: 220 }}
                value={categoryId || undefined}
                onChange={(value) => setCategoryId(value || "")}
                options={leaves.map((row) => ({
                  value: row.categoryId,
                  label: `${row.parentName ? `${row.parentName} / ` : ""}${row.name}`,
                }))}
              />
              <Input
                allowClear
                prefix={<SearchOutlined />}
                placeholder="搜索商品"
                style={{ width: 260 }}
                value={keyword}
                onChange={(event) => setKeyword(event.target.value)}
              />
            </div>
          </Panel>
          <Panel title="可购服务商品">
            {items.length ? (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill,minmax(260px,1fr))",
                  gap: 14,
                }}
              >
                {items.map((item) => (
                  <Link key={item.id} href={`/service-market/product/${item.id}`}>
                    <div
                      className="panel"
                      style={{
                        padding: 16,
                        height: "100%",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      <div style={{ fontWeight: 600, fontSize: 15 }}>{item.title}</div>
                      <div className="text-12 muted" style={{ minHeight: 34 }}>
                        {item.subtitle || item.description.slice(0, 60) || "—"}
                      </div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <Tag>{DOMAIN_LABELS[item.domain] || item.domain}</Tag>
                        <Tag color="blue">
                          {SERVICE_MARKET_PRICE_GUIDE_LABELS[item.priceGuideMode] ||
                            "自主定价"}
                        </Tag>
                      </div>
                      <div style={{ marginTop: "auto", fontWeight: 600 }}>
                        {item.minPoints == null ? "询价" : `${item.minPoints} 积分起`}
                      </div>
                      <div className="text-12 muted">{item.storeName || "服务商"}</div>
                      <Button type="primary" block>
                        查看并购买
                      </Button>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyState text="暂无符合条件的服务商品" />
            )}
          </Panel>
        </>
      )}
    </>
  );
}