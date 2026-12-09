"use client";

import {
  DownloadOutlined,
  FolderOpenOutlined,
  ReadOutlined,
} from "@ant-design/icons";
import { App, Button, Empty, Space, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { KbSvcCatalog, KbSvcItem } from "@enterprise/contracts";
import {
  downloadKbServiceItem,
  kbServiceApi,
} from "@/api/knowledge-service";
import { kbApi, type KbSpace } from "@/api/kb";
import { EmptyState, Notice, PageHero, Panel } from "@/components/ui/panel";
import { formatBytes } from "@/lib/format";

type CatalogTopic = KbSvcCatalog["topics"][number];

/**
 * 知识库服务（前端）：登录用户按主题浏览知识体系并下载内容文件。
 * 目录由平台管理员在后台维护；停用的主题 / 体系 / 条目不展示。
 */
export default function KnowledgeServicePage() {
  const { message } = App.useApp();
  const [topics, setTopics] = useState<CatalogTopic[]>([]);
  const [topicId, setTopicId] = useState(0);
  const [systemId, setSystemId] = useState(0);
  const [items, setItems] = useState<KbSvcItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [error, setError] = useState("");
  const [downloading, setDownloading] = useState(0);
  const [internalSpaces, setInternalSpaces] = useState<KbSpace[]>([]);

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const data = await kbServiceApi.catalog();
      const rows = data?.topics ?? [];
      setTopics(rows);
      setTopicId((prev) => {
        const current = rows.find((row) => row.id === prev);
        return current?.id ?? rows[0]?.id ?? 0;
      });
      setError("");
    } catch (cause) {
      setTopics([]);
      setError(cause instanceof Error ? cause.message : "知识库服务加载失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    kbApi
      .listSpaces()
      .then((rows) =>
        setInternalSpaces(
          (rows || []).filter((row) => row.visibility === "ORG"),
        ),
      )
      .catch(() => setInternalSpaces([]));
  }, []);

  const topic = useMemo(
    () => topics.find((row) => row.id === topicId) ?? null,
    [topics, topicId],
  );

  useEffect(() => {
    const first = topic?.systems[0]?.id ?? 0;
    setSystemId((prev) =>
      topic?.systems.some((system) => system.id === prev) ? prev : first,
    );
  }, [topic]);

  const system = useMemo(
    () => topic?.systems.find((row) => row.id === systemId) ?? null,
    [topic, systemId],
  );

  useEffect(() => {
    if (!systemId) {
      setItems([]);
      return;
    }
    let alive = true;
    setItemsLoading(true);
    kbServiceApi
      .items({ query: { systemId } })
      .then((data) => {
        if (alive) setItems(data?.items ?? []);
      })
      .catch((cause: unknown) => {
        if (!alive) return;
        setItems([]);
        message.error(cause instanceof Error ? cause.message : "条目加载失败");
      })
      .finally(() => {
        if (alive) setItemsLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [systemId, message]);

  const download = async (item: KbSvcItem) => {
    setDownloading(item.id);
    try {
      await downloadKbServiceItem(item.id, item.fileName || item.title);
      setItems((prev) =>
        prev.map((row) =>
          row.id === item.id
            ? { ...row, downloadCount: row.downloadCount + 1 }
            : row,
        ),
      );
      message.success("开始下载，请留意浏览器下载列表");
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : "下载失败");
    } finally {
      setDownloading(0);
    }
  };

  const columns: ColumnsType<KbSvcItem> = [
    {
      title: "内容",
      dataIndex: "title",
      render: (title: string, row) => (
        <Space orientation="vertical" size={2}>
          <strong>{title}</strong>
          <span style={{ color: "var(--muted, #6b7280)", fontSize: 12 }}>
            {row.description || row.fileName}
          </span>
        </Space>
      ),
    },
    {
      title: "文件",
      dataIndex: "fileName",
      width: 260,
      render: (fileName: string, row) => (
        <Space size={6}>
          <Tag>{row.fileName || "未命名"}</Tag>
          <span style={{ color: "var(--muted, #6b7280)", fontSize: 12 }}>
            {formatBytes(row.fileSize)}
          </span>
        </Space>
      ),
    },
    { title: "下载次数", dataIndex: "downloadCount", width: 100 },
    {
      title: "操作",
      width: 120,
      render: (_, row) => (
        <Button
          type="primary"
          size="small"
          icon={<DownloadOutlined />}
          loading={downloading === row.id}
          onClick={() => void download(row)}
        >
          下载
        </Button>
      ),
    },
  ];

  return (
    <>
      <PageHero
        title="知识库服务"
        desc="平台发布的知识服务内容：按主题划分为不同知识体系，登录后可直接浏览并下载文件；AWBotDSH 知识插件也可用平台账号直接拉取。"
      />
      {error ? <Notice variant="warn">{error}</Notice> : null}
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 16,
          alignItems: "flex-start",
        }}
      >
        <Space
          orientation="vertical"
          size={16}
          style={{ flex: "1 1 260px", maxWidth: 340, minWidth: 240 }}
        >
          <Panel title="主题">
            {loading ? (
              <Empty description="加载中…" />
            ) : topics.length ? (
              <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                {topics.map((row) => {
                  const active = row.id === topicId;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => setTopicId(row.id)}
                      style={{
                        width: "100%",
                        textAlign: "left",
                        padding: "10px 12px",
                        borderRadius: 8,
                        border: `1px solid ${active ? "var(--brand, #2563eb)" : "var(--line, #e5e7eb)"}`,
                        background: active
                          ? "var(--brand-weak, rgba(37,99,235,.08))"
                          : "transparent",
                        cursor: "pointer",
                      }}
                    >
                      <Space size={8}>
                        <ReadOutlined />
                        <strong>{row.name}</strong>
                      </Space>
                      <div
                        style={{
                          marginTop: 4,
                          fontSize: 12,
                          color: "var(--muted, #6b7280)",
                        }}
                      >
                        {row.description || "暂无说明"}
                      </div>
                      <div
                        style={{
                          marginTop: 4,
                          fontSize: 12,
                          color: "var(--muted, #6b7280)",
                        }}
                      >
                        {row.systemCount} 个知识体系 · {row.itemCount} 个文件
                      </div>
                    </button>
                  );
                })}
              </Space>
            ) : (
              <EmptyState
                icon={<FolderOpenOutlined aria-hidden />}
                text="平台还没有发布知识库服务内容"
              />
            )}
          </Panel>

          <Panel title="知识体系">
            {topic?.systems.length ? (
              <Space orientation="vertical" size={8} style={{ width: "100%" }}>
                {topic.systems.map((row) => {
                  const active = row.id === systemId;
                  return (
                    <button
                      key={row.id}
                      type="button"
                      onClick={() => setSystemId(row.id)}
                      style={{
                        width: "100%",
                        textAlign: "left",
                        padding: "8px 10px",
                        borderRadius: 8,
                        border: `1px solid ${active ? "var(--brand, #2563eb)" : "var(--line, #e5e7eb)"}`,
                        background: active
                          ? "var(--brand-weak, rgba(37,99,235,.08))"
                          : "transparent",
                        cursor: "pointer",
                      }}
                    >
                      <strong>{row.name}</strong>
                      <div
                        style={{
                          marginTop: 2,
                          fontSize: 12,
                          color: "var(--muted, #6b7280)",
                        }}
                      >
                        {row.description || `${row.itemCount} 个文件`}
                      </div>
                    </button>
                  );
                })}
              </Space>
            ) : (
              <EmptyState text="该主题下还没有知识体系" />
            )}
          </Panel>
        </Space>

        <div style={{ flex: "3 1 480px", minWidth: 0 }}>
          <Panel
            title={system ? `${topic?.name ?? ""} / ${system.name}` : "内容下载"}
          titleExtra={
            system ? (
              <Tag color="blue">{system.itemCount} 个文件</Tag>
            ) : undefined
          }
        >
          {!system ? (
            <EmptyState text="请选择左侧主题与知识体系" />
          ) : system.description ? (
            <Notice variant="info">{system.description}</Notice>
          ) : null}
          {system ? (
            <Table
              rowKey="id"
              size="small"
              loading={itemsLoading}
              columns={columns}
              dataSource={items}
              pagination={false}
              locale={{ emptyText: <Empty description="该知识体系还没有内容" /> }}
              style={{ marginTop: system.description ? 12 : 0 }}
            />
          ) : null}
          </Panel>
        </div>
      </div>

      <Panel
        title="内部共享知识库"
        titleExtra={
          <Link href="/kb">
            <Button size="small">前往知识库管理</Button>
          </Link>
        }
      >
        {internalSpaces.length ? (
          <Space orientation="vertical" size={8} style={{ width: "100%" }}>
            {internalSpaces.map((space) => (
              <div
                key={space.id}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "8px 10px",
                  border: "1px solid var(--line, #e5e7eb)",
                  borderRadius: 8,
                }}
              >
                <div>
                  <strong>{space.name}</strong>
                  <div style={{ fontSize: 12, color: "var(--muted, #6b7280)" }}>
                    {space.description || "企业 / 服务商内部共享"} ·{" "}
                    {space.pageCount} 页
                  </div>
                </div>
                <Tag color="blue">{space.orgType || "组织"}</Tag>
              </div>
            ))}
          </Space>
        ) : (
          <EmptyState text="当前账号还没有可见的内部共享知识库（企业 / 服务商组织空间）" />
        )}
      </Panel>
    </>
  );
}