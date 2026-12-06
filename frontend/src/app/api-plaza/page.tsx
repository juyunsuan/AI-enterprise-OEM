"use client";

import { ApiOutlined } from "@ant-design/icons";
import { Button, Input, Select, Skeleton, Tag, Tooltip } from "antd";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  ApCatalog,
  ApConnection,
  ApInterface,
  ApOperation,
  ApPlatform,
} from "@enterprise/contracts";
import { apiPlazaApi } from "@/api/api-plaza";
import {
  EmptyState,
  Notice,
  PageHero,
  Panel,
  PillTabs,
  StatCard,
  StatGrid,
} from "@/components/ui/panel";
import { cardMoney, points } from "@/lib/model-plaza-pricing";
import {
  AP_LOCATOR_LABEL,
  AP_LOCATOR_OPTIONS,
  AP_OPERATION_COLOR,
  AP_OPERATION_LABEL,
  AP_OPERATION_OPTIONS,
  AP_PLATFORM_COLOR,
  AP_PLATFORM_LABEL,
  apFreeQuotaText,
  apUsage7dText,
} from "@/lib/api-plaza-format";
import { ConnectTab } from "./_components/connect-tab";
import { InterfaceDetailDrawer } from "./_components/interface-detail-drawer";
import { TrialDrawer } from "./_components/trial-drawer";
import { UsageTab } from "./_components/usage-tab";

type Tab = "catalog" | "usage" | "connect";

const TAB_ITEMS = [
  { key: "catalog", label: "接口目录" },
  { key: "usage", label: "我的用量" },
  { key: "connect", label: "接入方式" },
];

export default function ApiPlazaPage() {
  const [tab, setTab] = useState<Tab>("catalog");
  const [catalog, setCatalog] = useState<ApCatalog | null>(null);
  const [connection, setConnection] = useState<ApConnection | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [origin, setOrigin] = useState("");

  // 目录仅十余个接口：一次性拉全后在本地按平台 / 操作 / 定位方式 / 关键词筛选（与模型广场同口径）
  const [platform, setPlatform] = useState<"ALL" | ApPlatform>("ALL");
  const [operation, setOperation] = useState<"ALL" | ApOperation>("ALL");
  const [locator, setLocator] = useState("");
  const [keyword, setKeyword] = useState("");

  const [detail, setDetail] = useState<ApInterface | null>(null);
  const [trial, setTrial] = useState<ApInterface | null>(null);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const loadBase = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [nextCatalog, nextConnection] = await Promise.all([
        apiPlazaApi.catalog(),
        apiPlazaApi.connection(),
      ]);
      setCatalog(nextCatalog);
      setConnection(nextConnection);
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "API 广场加载失败，请稍后重试",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  // 后端未配置站点域名时只返回相对路径 /v1，这里补成当前访问域名，示例才可直接复制运行
  const baseUrl = connection
    ? /^https?:\/\//i.test(connection.baseUrl)
      ? connection.baseUrl
      : `${origin}${connection.baseUrl}`
    : "";

  const interfaces = useMemo(() => {
    const list = catalog?.list ?? [];
    const text = keyword.trim().toLowerCase();
    return list.filter((iface) => {
      if (platform !== "ALL" && iface.platform !== platform) return false;
      if (operation !== "ALL" && iface.operation !== operation) return false;
      if (locator && iface.locator !== locator) return false;
      if (!text) return true;
      return [iface.name, iface.summary, ...iface.tags, iface.path]
        .join(" ")
        .toLowerCase()
        .includes(text);
    });
  }, [catalog, keyword, locator, operation, platform]);

  const filtersActive =
    Boolean(keyword.trim()) || platform !== "ALL" || operation !== "ALL" || Boolean(locator);

  const resetFilters = () => {
    setKeyword("");
    setPlatform("ALL");
    setOperation("ALL");
    setLocator("");
  };

  return (
    <>
      <PageHero
        title="API 广场"
        desc="平台统一上架的按次接口：小红书 / 抖音 / 微信公众号的新媒体查询能力，一次调用扣一次积分，计费与上游背靠背对齐（空结果、游标续页各算一次）；可在线试用，也可用 API Key 走与上游同路径的对外网关。"
        tabs={TAB_ITEMS}
        activeTab={tab}
        onTabChange={(key) => setTab(key as Tab)}
      />

      {error ? (
        <Notice variant="error">
          {error}
          <Button size="small" type="link" onClick={() => void loadBase()}>
            重试
          </Button>
        </Notice>
      ) : null}

      {tab === "catalog" ? (
        <>
          {catalog && !catalog.enabled ? (
            <Notice variant="warn">
              平台尚未开启「API 广场」总开关：目录照常展示，但暂时无法调用。
            </Notice>
          ) : null}
          {catalog && !catalog.aipdd.configured ? (
            <Notice variant="warn">
              AIPDD 平台 Key 未配置（{catalog.aipdd.source === "env" ? "环境变量" : "系统设置"}侧）：
              目录与价格可查，接口暂不可试用，请等待平台管理员完成对接。
            </Notice>
          ) : null}
          <StatGrid>
            <StatCard
              label="积分余额"
              value={catalog ? points(catalog.balance, 4) : "—"}
              hint={<Link href="/points">去积分中心充值</Link>}
            />
            <StatCard
              label="汇率"
              value={catalog ? `1 元 = ${points(catalog.rate, 0)} 积分` : "—"}
              hint="平台统一口径，与模型广场同一汇率"
            />
            <StatCard
              label="已上架接口"
              value={
                catalog
                  ? `${catalog.list.filter((item) => item.available).length} / ${catalog.total}`
                  : "—"
              }
              hint="可调用 / 目录总数"
            />
            <StatCard
              label="今日免费额度"
              value={
                catalog
                  ? catalog.list.reduce(
                      (sum, item) =>
                        sum +
                        Math.max(0, item.price.freeCallsDaily - item.myFreeToday),
                      0,
                    ) || "无"
                  : "—"
              }
              hint="命中免费额度的调用不扣分"
            />
          </StatGrid>

          <Panel
            title="接口目录"
            titleExtra={
              catalog ? (
                <span className="text-12 muted">共 {catalog.total} 个接口</span>
              ) : null
            }
          >
            <div className="mp-filters">
              <PillTabs
                size="small"
                variant="soft"
                value={platform}
                onChange={(key) => setPlatform(key as "ALL" | ApPlatform)}
                items={[
                  {
                    key: "ALL",
                    label: "全部平台",
                    count: catalog?.list.length ?? 0,
                  },
                  ...(catalog?.platforms ?? []).map((item) => ({
                    key: item.name,
                    label: AP_PLATFORM_LABEL[item.name],
                    count: item.count,
                  })),
                ]}
              />
              <div className="mp-filter-row">
                <Input.Search
                  allowClear
                  placeholder="搜索接口名 / 说明 / 路径"
                  style={{ width: 220 }}
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                />
                <Select
                  style={{ width: 150 }}
                  value={operation}
                  onChange={setOperation}
                  options={[
                    { value: "ALL", label: "全部操作" },
                    ...AP_OPERATION_OPTIONS,
                  ]}
                />
                <Select
                  style={{ width: 140 }}
                  value={locator || "ALL"}
                  onChange={(value) => setLocator(value === "ALL" ? "" : value)}
                  options={[{ value: "ALL", label: "全部定位方式" }, ...AP_LOCATOR_OPTIONS]}
                />
                {filtersActive ? (
                  <Button type="link" size="small" onClick={resetFilters}>
                    重置筛选
                  </Button>
                ) : null}
                <span className="mp-filter-count">
                  筛选出 {interfaces.length} 个接口
                </span>
              </div>
            </div>

            {loading ? <Skeleton active paragraph={{ rows: 6 }} /> : null}
            {!loading && !interfaces.length ? (
              <EmptyState
                icon={<ApiOutlined style={{ fontSize: 40 }} aria-hidden />}
                text={
                  catalog && !catalog.list.length
                    ? "平台还没有上架接口，请等待管理员在后台补齐目录。"
                    : "没有符合条件的接口，换个筛选条件试试。"
                }
              />
            ) : null}
            {!loading && interfaces.length ? (
              <div className="mp-grid">
                {interfaces.map((iface) => {
                  const free = apFreeQuotaText(iface);
                  return (
                    <button
                      key={iface.id}
                      type="button"
                      className={`mp-card${iface.available ? "" : " mp-card-off"}`}
                      onClick={() => setDetail(iface)}
                    >
                      <span className="mp-card-head">
                        <span className="mp-card-name">{iface.name}</span>
                      </span>

                      <span className="mp-card-tags">
                        <Tag color={AP_PLATFORM_COLOR[iface.platform]}>
                          {AP_PLATFORM_LABEL[iface.platform]}
                        </Tag>
                        <Tag color={AP_OPERATION_COLOR[iface.operation]}>
                          {AP_OPERATION_LABEL[iface.operation]}
                        </Tag>
                        <span className="mp-card-vendor">
                          {AP_LOCATOR_LABEL[iface.locator]}
                        </span>
                        {iface.available ? null : (
                          <Tooltip
                            title={iface.unavailableReason || "暂不可用"}
                          >
                            <Tag color="red">暂不可用</Tag>
                          </Tooltip>
                        )}
                      </span>

                      <span className="mp-card-price">
                        <span className="mp-card-price-row">
                          <span className="mp-price-cell">
                            <b>{points(iface.price.unitPoints, 4)}</b>
                          </span>
                          <span className="mp-price-cell">
                            <em>积分</em>
                            <b>{cardMoney(iface.price.unitRmb)}</b>
                          </span>
                        </span>
                        <span className="mp-card-price-meta">
                          <span>每 次 · 按次背靠背计费</span>
                          <span>{free || "无每日免费额度"}</span>
                        </span>
                      </span>

                      <span className="mp-card-note">{iface.summary}</span>

                      <span className="mp-card-foot">
                        <span className="mp-card-usage">
                          {apUsage7dText(iface)}
                        </span>
                        <span className="mp-card-more">查看接口详情 ›</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </Panel>
        </>
      ) : null}

      {tab === "usage" ? <UsageTab /> : null}

      {tab === "connect" ? (
        <ConnectTab
          connection={connection}
          baseUrl={baseUrl}
          interfaces={catalog?.list ?? []}
        />
      ) : null}

      <InterfaceDetailDrawer
        iface={detail}
        baseUrl={baseUrl}
        onClose={() => setDetail(null)}
        onTrial={(iface) => {
          setDetail(null);
          setTrial(iface);
        }}
      />
      <TrialDrawer
        iface={trial}
        balance={catalog ? catalog.balance : null}
        onClose={() => setTrial(null)}
        onResult={(result) =>
          setCatalog((prev) => (prev ? { ...prev, balance: result.balance } : prev))
        }
      />
    </>
  );
}
