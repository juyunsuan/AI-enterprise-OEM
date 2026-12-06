"use client";

import {
  CopyOutlined,
  ExperimentOutlined,
  LinkOutlined,
} from "@ant-design/icons";
import { App, Button, Drawer, Space, Skeleton, Table, Tag } from "antd";
import { useEffect, useMemo, useState } from "react";
import type { ApInterface, ApInterfaceDetail } from "@enterprise/contracts";
import { apiPlazaApi } from "@/api/api-plaza";
import { Notice, PillTabs } from "@/components/ui/panel";
import {
  AP_BILLING_FACTS,
  AP_LOCATOR_LABEL,
  AP_OPERATION_COLOR,
  AP_OPERATION_LABEL,
  AP_PLATFORM_COLOR,
  AP_PLATFORM_LABEL,
  apFreeQuotaText,
  apPricePair,
  apSampleBody,
  apUsage7dText,
  buildApSnippets,
} from "@/lib/api-plaza-format";
import { cardMoney, points } from "@/lib/model-plaza-pricing";

type Language = "curl" | "python" | "node";

const LANGUAGE_ITEMS = [
  { key: "curl", label: "cURL" },
  { key: "python", label: "Python" },
  { key: "node", label: "Node" },
];

/**
 * 接口详情抽屉：参数表、本站路径、合规说明（notices）、计费口径与试用入口。
 * 基础信息直接用目录项，notices 等我方累计口径进入抽屉后按 Ap_detail 补齐。
 */
export function InterfaceDetailDrawer({
  iface,
  baseUrl,
  onClose,
  onTrial,
}: {
  iface: ApInterface | null;
  baseUrl: string;
  onClose: () => void;
  onTrial: (iface: ApInterface) => void;
}) {
  const { message } = App.useApp();
  const [detail, setDetail] = useState<ApInterfaceDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [language, setLanguage] = useState<Language>("curl");

  const ifaceId = iface?.id;
  useEffect(() => {
    setDetail(null);
    setLoadError("");
    if (ifaceId === undefined) return;
    let cancelled = false;
    setLoading(true);
    apiPlazaApi
      .detail({ params: { id: ifaceId } })
      .then((data) => {
        if (!cancelled) setDetail(data);
      })
      .catch((cause: unknown) => {
        if (!cancelled)
          setLoadError(
            cause instanceof Error ? cause.message : "接口详情加载失败",
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ifaceId]);

  const params = detail?.params ?? iface?.params ?? [];
  const notices = detail?.notices ?? [];
  const priceSource = detail ?? iface;
  const price = priceSource
    ? apPricePair(priceSource.price, priceSource.billingUnit)
    : null;
  const freeText = iface ? apFreeQuotaText(iface) : "";

  const snippets = useMemo(() => {
    if (!iface || !baseUrl) return null;
    return buildApSnippets(baseUrl, iface.path, apSampleBody(iface));
  }, [baseUrl, iface]);

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      message.success(`${label}已复制`);
    } catch {
      message.error("复制失败，请手动选择复制");
    }
  };

  return (
    <Drawer
      open={Boolean(iface)}
      size={820}
      title={iface ? `接口详情 · ${iface.name}` : "接口详情"}
      onClose={onClose}
      extra={
        iface?.available ? (
          <Button
            type="primary"
            icon={<ExperimentOutlined aria-hidden />}
            onClick={() => onTrial(iface)}
          >
            在线试用
          </Button>
        ) : null
      }
    >
      {iface ? (
        <Space orientation="vertical" size={14} style={{ width: "100%" }}>
          <div>
            <Space size={6} wrap style={{ marginBottom: 6 }}>
              <Tag color={AP_PLATFORM_COLOR[iface.platform]}>
                {AP_PLATFORM_LABEL[iface.platform]}
              </Tag>
              <Tag color={AP_OPERATION_COLOR[iface.operation]}>
                {AP_OPERATION_LABEL[iface.operation]}
              </Tag>
              <Tag>{AP_LOCATOR_LABEL[iface.locator]}</Tag>
              {iface.paging ? <Tag color="gold">支持游标续页（每页计费）</Tag> : null}
              {iface.available ? null : <Tag color="red">暂不可用</Tag>}
            </Space>
            <div className="text-12 muted">{iface.summary}</div>
            {iface.available ? null : (
              <div style={{ marginTop: 6 }}>
                <Notice variant="error">
                  {iface.unavailableReason || "平台未配置上游凭据，暂不可调用"}
                </Notice>
              </div>
            )}
          </div>

          <div>
            <div className="text-12 muted" style={{ marginBottom: 6 }}>
              定价
            </div>
            <div className="text-12">
              {price ? (
                <>
                  <b>{points(iface.price.unitPoints, 4)} 积分 / 次</b>
                  {" · "}
                  售价 {cardMoney(iface.price.unitRmb)} 元/次
                  {price.minimum ? ` · ${price.minimum}` : ""}
                </>
              ) : (
                "—"
              )}
            </div>
            {freeText ? (
              <div className="text-12 muted" style={{ marginTop: 4 }}>
                免费额度：{freeText}
              </div>
            ) : null}
            {iface.upstreamName ? (
              <div className="text-12 muted" style={{ marginTop: 4 }}>
                上游渠道：{iface.upstreamName}
              </div>
            ) : null}
          </div>

          <div>
            <div className="text-12 muted" style={{ marginBottom: 6 }}>
              计费口径（与上游背靠背对齐）
            </div>
            <ul className="text-12 muted" style={{ margin: 0, paddingLeft: 18 }}>
              {AP_BILLING_FACTS.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>

          <div>
            <div className="text-12 muted" style={{ marginBottom: 6 }}>
              请求参数（上游字段名，网关原样透传）
            </div>
            <Table
              size="small"
              pagination={false}
              rowKey="name"
              dataSource={params.map((name) => ({ name }))}
              columns={[
                {
                  title: "参数",
                  dataIndex: "name",
                  width: 240,
                  render: (value: string) => (
                    <span className="mono text-12">{value}</span>
                  ),
                },
              ]}
              locale={{ emptyText: "该接口暂无额外参数（除定位字段外）" }}
            />
            {iface.idField ? (
              <div className="text-12 muted" style={{ marginTop: 6 }}>
                定位字段：<span className="mono">{iface.idField}</span>
                {iface.listKey ? (
                  <>
                    {" · 列表数据键："}
                    <span className="mono">{iface.listKey}</span>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>

          <div>
            <div className="text-12 muted" style={{ marginBottom: 6 }}>
              本站路径
            </div>
            <Space>
              <span className="mono text-12">POST {iface.path}</span>
              <Button
                size="small"
                type="link"
                icon={<CopyOutlined aria-hidden />}
                onClick={() => void copy(iface.path, "路径")}
              >
                复制路径
              </Button>
            </Space>
            {loading ? <Skeleton active paragraph={{ rows: 2 }} /> : null}
            {loadError ? (
              <div style={{ marginTop: 8 }}>
                <Notice variant="warn">
                  接口详情补充信息加载失败：{loadError}
                </Notice>
              </div>
            ) : null}
          </div>

          {detail?.remark ? (
            <div className="text-12 muted">备注：{detail.remark}</div>
          ) : null}

          {notices.length ? (
            <div>
              <div className="text-12 muted" style={{ marginBottom: 6 }}>
                合规说明
              </div>
              <Notice variant="info">
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {notices.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </Notice>
            </div>
          ) : null}

          {detail ? (
            <div className="text-12 muted">
              我的用量：近 7 天 {detail.myUsage7d.calls} 次 ·{" "}
              {points(detail.myUsage7d.pointsCost, 4)} 积分；累计{" "}
              {detail.myUsageTotal.calls} 次 ·{" "}
              {points(detail.myUsageTotal.pointsCost, 4)} 积分
            </div>
          ) : iface ? (
            <div className="text-12 muted">{apUsage7dText(iface)}</div>
          ) : null}

          {snippets ? (
            <div>
              <div className="text-12 muted" style={{ marginBottom: 6 }}>
                接入示例
              </div>
              <PillTabs
                items={LANGUAGE_ITEMS}
                value={language}
                onChange={(key) => setLanguage(key as Language)}
                style={{ marginBottom: 10, width: "fit-content" }}
              />
              <pre
                className="mono"
                style={{
                  margin: 0,
                  padding: 14,
                  background: "var(--bg-subtle, #f7f8fa)",
                  borderRadius: 8,
                  overflowX: "auto",
                  fontSize: 12,
                  lineHeight: 1.7,
                  whiteSpace: "pre-wrap",
                  wordBreak: "break-word",
                }}
              >
                {snippets[language]}
              </pre>
              <div className="text-12 muted" style={{ marginTop: 6 }}>
                把 <span className="mono">$API_PLAZA_KEY</span> 换成「API Key 管理」里签发的
                sk- Key；站内试用与外部调用同一套目录价与结算口径。
                {detail?.docUrl ? (
                  <span style={{ marginLeft: 8 }}>
                    <LinkOutlined aria-hidden />{" "}
                    <a href={detail.docUrl} target="_blank" rel="noreferrer">
                      上游接口文档
                    </a>
                  </span>
                ) : null}
              </div>
            </div>
          ) : null}
        </Space>
      ) : null}
    </Drawer>
  );
}
