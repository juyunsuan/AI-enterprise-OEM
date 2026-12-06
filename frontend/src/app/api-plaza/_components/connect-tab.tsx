"use client";

import { CopyOutlined } from "@ant-design/icons";
import { App, Button, Input, Space, Table } from "antd";
import Link from "next/link";
import { useMemo, useState } from "react";
import type { ApConnection, ApInterface } from "@enterprise/contracts";
import { EmptyState, Notice, Panel, PillTabs } from "@/components/ui/panel";
import { points } from "@/lib/model-plaza-pricing";
import { apSampleBody, buildApSnippets } from "@/lib/api-plaza-format";

type Language = "curl" | "python" | "node";

const LANGUAGE_ITEMS = [
  { key: "curl", label: "cURL" },
  { key: "python", label: "Python" },
  { key: "node", label: "Node" },
];

/**
 * 接入方式页签：本站 baseUrl（= 站点域名 + /v1，由后端返回）+ 与上游同路径的调用示例。
 * 示例统一取目录里的真实接口路径，不在前端硬编码接口清单。
 */
export function ConnectTab({
  connection,
  baseUrl,
  interfaces,
}: {
  connection: ApConnection | null;
  baseUrl: string;
  /** 目录已返回的接口（优先取 available 的做示例）。 */
  interfaces: ApInterface[];
}) {
  const { message } = App.useApp();
  const [language, setLanguage] = useState<Language>("curl");

  const sample = useMemo(() => {
    if (!interfaces.length) return null;
    return (
      interfaces.find(
        (item) => item.available && item.operation === "search" && item.platform === "xhs",
      ) ??
      interfaces.find((item) => item.available) ??
      interfaces[0]
    );
  }, [interfaces]);

  const snippets = useMemo(
    () =>
      sample && baseUrl
        ? buildApSnippets(baseUrl, sample.path, apSampleBody(sample))
        : null,
    [baseUrl, sample],
  );

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      message.success(`${label}已复制`);
    } catch {
      message.error("复制失败，请手动选择复制");
    }
  };

  if (!connection) {
    return (
      <Panel title="接入方式">
        <EmptyState text="正在读取接入信息…（后端未就绪时此处不会伪造数据）" />
      </Panel>
    );
  }

  return (
    <Panel
      title="接入方式"
      titleExtra={
        <span className="text-12 muted">
          与上游同路径、同契约：客户端只改 Base URL 与 Key 即可平迁到本站
        </span>
      }
    >
      <Space orientation="vertical" size={14} style={{ width: "100%" }}>
        <div>
          <div className="text-12 muted" style={{ marginBottom: 6 }}>
            Base URL（站点域名 + /v1）
          </div>
          <Space.Compact style={{ width: "100%", maxWidth: 640 }}>
            <Input readOnly value={baseUrl} className="mono" />
            <Button
              icon={<CopyOutlined aria-hidden />}
              onClick={() => void copy(baseUrl, " Base URL ")}
            >
              复制
            </Button>
          </Space.Compact>
        </div>

        <Space size={24} wrap>
          <div>
            <div className="text-12 muted" style={{ marginBottom: 6 }}>
              新媒体接口前缀
            </div>
            <Space.Compact>
              <Input
                readOnly
                value={`${baseUrl}${connection.mediaPath}`}
                className="mono"
                style={{ width: 380 }}
              />
              <Button
                icon={<CopyOutlined aria-hidden />}
                onClick={() =>
                  void copy(`${baseUrl}${connection.mediaPath}`, "接口前缀")
                }
              />
            </Space.Compact>
          </div>
          <div>
            <div className="text-12 muted" style={{ marginBottom: 6 }}>
              MCP 入口（本站版，同一把 Key）
            </div>
            <Space.Compact>
              <Input
                readOnly
                value={`${baseUrl}${connection.mcpPath}`}
                className="mono"
                style={{ width: 380 }}
              />
              <Button
                icon={<CopyOutlined aria-hidden />}
                onClick={() =>
                  void copy(`${baseUrl}${connection.mcpPath}`, " MCP 地址 ")
                }
              />
            </Space.Compact>
          </div>
        </Space>

        <Notice variant="info">
          计费口径：一次调用扣一次积分（1 元 = {points(connection.rate, 0)} 积分，按系统汇率换算）；
          空结果与游标续页都各算一次调用。单 Key 每日上限 {connection.dailyLimit} 次
          （Key 上单独设置的限额优先，0 表示不限）。
        </Notice>
        {connection.awcoinNote ? (
          <Notice variant="warn">AWcoin 直连说明：{connection.awcoinNote}</Notice>
        ) : null}

        <div>
          <div className="text-12 muted" style={{ marginBottom: 6 }}>
            调用示例
          </div>
          {snippets ? (
            <>
              <div className="text-12 muted" style={{ marginBottom: 8 }}>
                以下示例使用目录中的真实接口{" "}
                <b>{sample?.name}</b>（POST {sample?.path}）；
                把 <span className="mono">$API_PLAZA_KEY</span> 换成「API Key 管理」签发的 sk- Key。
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
              <div style={{ marginTop: 8 }}>
                <Button
                  size="small"
                  icon={<CopyOutlined aria-hidden />}
                  onClick={() => void copy(snippets[language], "示例代码")}
                >
                  复制示例
                </Button>
              </div>
            </>
          ) : (
            <EmptyState text="目录还没有上架接口，示例将在接口上架后自动出现。" />
          )}
        </div>

        <div>
          <div className="text-12 muted" style={{ marginBottom: 6 }}>
            我的 API Key（只显示掩码，明文仅在创建时展示一次）
          </div>
          {connection.keys.length ? (
            <Table
              size="small"
              rowKey="id"
              pagination={false}
              dataSource={connection.keys}
              columns={[
                { title: "名称", dataIndex: "name" },
                {
                  title: "Key",
                  dataIndex: "masked",
                  render: (value: string) => (
                    <span className="mono">{value || "—"}</span>
                  ),
                },
                { title: "今日调用", dataIndex: "todayCalls", width: 100 },
                { title: "累计调用", dataIndex: "callCount", width: 100 },
                {
                  title: "日限额",
                  dataIndex: "rateLimitDay",
                  width: 100,
                  render: (value: number) => (value ? value : "不限"),
                },
                {
                  title: "最近使用",
                  dataIndex: "lastUsedAt",
                  width: 180,
                  render: (value: string | null) =>
                    value ? new Date(value).toLocaleString() : "—",
                },
              ]}
            />
          ) : (
            <EmptyState text="还没有可用的 API Key，先去「模型服务 → API Key 管理」创建一把。" />
          )}
          <div style={{ marginTop: 10 }}>
            <Link href="/developer/keys">前往 API Key 管理</Link>
          </div>
        </div>
      </Space>
    </Panel>
  );
}
