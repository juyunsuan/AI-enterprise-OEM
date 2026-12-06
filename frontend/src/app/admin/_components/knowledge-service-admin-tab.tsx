"use client";

import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import {
  App,
  Button,
  Empty,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Upload,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  KbSvcAdminItem,
  KbSvcAdminSystem,
  KbSvcItemSave,
  KbSvcSystemSave,
  KbSvcTopic,
  KbSvcTopicSave,
  KbSvcUpload,
} from "@enterprise/contracts";
import {
  kbServiceAdminApi,
  uploadKbServiceFile,
} from "@/api/knowledge-service";
import { formatBytes } from "@/lib/format";
import { Notice, Panel, PanelTabs } from "@/components/ui/panel";

type Tab = "topics" | "systems" | "items";

const EMPTY_TOPIC: KbSvcTopicSave = {
  id: 0,
  name: "",
  description: "",
  sortOrder: 0,
  enabled: true,
};

const EMPTY_SYSTEM: KbSvcSystemSave = {
  id: 0,
  topicId: 0,
  name: "",
  description: "",
  sortOrder: 0,
  enabled: true,
};

type ItemDraft = KbSvcItemSave & {
  fileName: string;
  fileSize: number;
  mimeType: string;
  ossKey: string;
  sha256: string;
};

const EMPTY_ITEM: ItemDraft = {
  id: 0,
  systemId: 0,
  title: "",
  description: "",
  fileName: "",
  fileSize: 0,
  mimeType: "",
  ossKey: "",
  sha256: "",
  sortOrder: 0,
  enabled: true,
};

/**
 * 知识库服务管理：主题 → 知识体系 → 文件条目。
 * 文件先上传拿 ossKey 等元数据，再由保存接口落库；删除条目时字节同步清理。
 */
export function KnowledgeServiceAdminTab() {
  const { message } = App.useApp();
  const [tab, setTab] = useState<Tab>("topics");
  const [topics, setTopics] = useState<KbSvcTopic[]>([]);
  const [systems, setSystems] = useState<KbSvcAdminSystem[]>([]);
  const [items, setItems] = useState<KbSvcAdminItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [topicOpen, setTopicOpen] = useState(false);
  const [topicDraft, setTopicDraft] = useState<KbSvcTopicSave>(EMPTY_TOPIC);
  const [systemOpen, setSystemOpen] = useState(false);
  const [systemDraft, setSystemDraft] =
    useState<KbSvcSystemSave>(EMPTY_SYSTEM);
  const [itemOpen, setItemOpen] = useState(false);
  const [itemDraft, setItemDraft] = useState<ItemDraft>(EMPTY_ITEM);
  const [uploading, setUploading] = useState(false);

  const [systemTopicFilter, setSystemTopicFilter] = useState("ALL");
  const [itemSystemFilter, setItemSystemFilter] = useState("ALL");

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [topicData, systemData, itemData] = await Promise.all([
        kbServiceAdminApi.topics(),
        kbServiceAdminApi.systems(),
        kbServiceAdminApi.items(),
      ]);
      setTopics(topicData?.topics ?? []);
      setSystems(systemData?.systems ?? []);
      setItems(itemData?.items ?? []);
    } catch (cause) {
      message.error(
        cause instanceof Error ? cause.message : "知识库服务加载失败",
      );
    } finally {
      setLoading(false);
    }
  }, [message]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const topicOptions = useMemo(
    () => topics.map((topic) => ({ value: topic.id, label: topic.name })),
    [topics],
  );
  const systemOptions = useMemo(
    () =>
      systems.map((system) => ({
        value: system.id,
        label: `${system.topicName || "未归属"} / ${system.name}`,
      })),
    [systems],
  );
  const visibleSystems = useMemo(
    () =>
      systemTopicFilter === "ALL"
        ? systems
        : systems.filter((row) => row.topicId === Number(systemTopicFilter)),
    [systems, systemTopicFilter],
  );
  const visibleItems = useMemo(
    () =>
      itemSystemFilter === "ALL"
        ? items
        : items.filter((row) => row.systemId === Number(itemSystemFilter)),
    [items, itemSystemFilter],
  );

  const saveTopic = async () => {
    if (!topicDraft.name.trim()) {
      message.warning("请填写主题名称");
      return;
    }
    setSaving(true);
    try {
      await kbServiceAdminApi.saveTopic({ body: topicDraft });
      message.success(topicDraft.id ? "主题已更新" : "主题已创建");
      setTopicOpen(false);
      await reload();
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const saveSystem = async () => {
    if (!systemDraft.topicId) {
      message.warning("请选择所属主题");
      return;
    }
    if (!systemDraft.name.trim()) {
      message.warning("请填写知识体系名称");
      return;
    }
    setSaving(true);
    try {
      await kbServiceAdminApi.saveSystem({ body: systemDraft });
      message.success(systemDraft.id ? "知识体系已更新" : "知识体系已创建");
      setSystemOpen(false);
      await reload();
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const saveItem = async () => {
    if (!itemDraft.systemId) {
      message.warning("请选择所属知识体系");
      return;
    }
    if (!itemDraft.title.trim()) {
      message.warning("请填写条目标题");
      return;
    }
    if (!itemDraft.id && !itemDraft.ossKey) {
      message.warning("请先上传知识文件");
      return;
    }
    setSaving(true);
    try {
      await kbServiceAdminApi.saveItem({ body: itemDraft });
      message.success(itemDraft.id ? "内容条目已更新" : "内容条目已创建");
      setItemOpen(false);
      await reload();
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const uploadFile = async (file: File) => {
    setUploading(true);
    try {
      const meta: KbSvcUpload = await uploadKbServiceFile(file);
      setItemDraft((prev) => ({
        ...prev,
        fileName: meta.fileName,
        fileSize: meta.fileSize,
        mimeType: meta.mimeType,
        ossKey: meta.ossKey,
        sha256: meta.sha256,
        title: prev.title || meta.fileName.replace(/\.[^.]+$/, ""),
      }));
      message.success("文件已上传，请补全条目信息后保存");
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : "文件上传失败");
    } finally {
      setUploading(false);
    }
  };

  const openTopic = (row?: KbSvcTopic) => {
    setTopicDraft(
      row
        ? {
            id: row.id,
            name: row.name,
            description: row.description,
            sortOrder: row.sortOrder,
            enabled: row.enabled,
          }
        : { ...EMPTY_TOPIC },
    );
    setTopicOpen(true);
  };

  const openSystem = (row?: KbSvcAdminSystem) => {
    setSystemDraft(
      row
        ? {
            id: row.id,
            topicId: row.topicId,
            name: row.name,
            description: row.description,
            sortOrder: row.sortOrder,
            enabled: row.enabled,
          }
        : { ...EMPTY_SYSTEM, topicId: topics[0]?.id ?? 0 },
    );
    setSystemOpen(true);
  };

  const openItem = (row?: KbSvcAdminItem) => {
    setItemDraft(
      row
        ? {
            id: row.id,
            systemId: row.systemId,
            title: row.title,
            description: row.description,
            fileName: row.fileName,
            fileSize: row.fileSize,
            mimeType: row.mimeType,
            ossKey: "",
            sha256: row.sha256,
            sortOrder: row.sortOrder,
            enabled: row.enabled,
          }
        : { ...EMPTY_ITEM, systemId: systems[0]?.id ?? 0 },
    );
    setItemOpen(true);
  };

  const removeTopic = async (id: number) => {
    try {
      await kbServiceAdminApi.removeTopic({ params: { id } });
      message.success("主题及其下内容已删除");
      await reload();
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : "删除失败");
    }
  };
  const removeSystem = async (id: number) => {
    try {
      await kbServiceAdminApi.removeSystem({ params: { id } });
      message.success("知识体系及其下条目已删除");
      await reload();
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : "删除失败");
    }
  };
  const removeItem = async (id: number) => {
    try {
      await kbServiceAdminApi.removeItem({ params: { id } });
      message.success("内容条目已删除");
      await reload();
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : "删除失败");
    }
  };

  const topicColumns: ColumnsType<KbSvcTopic> = [
    {
      title: "主题",
      dataIndex: "name",
      render: (name: string, row) => (
        <Space orientation="vertical" size={0}>
          <strong>{name}</strong>
          <span style={{ color: "var(--muted, #6b7280)", fontSize: 12 }}>
            {row.description || "未填写说明"}
          </span>
        </Space>
      ),
    },
    { title: "知识体系", dataIndex: "systemCount", width: 100 },
    { title: "内容条目", dataIndex: "itemCount", width: 100 },
    { title: "排序", dataIndex: "sortOrder", width: 80 },
    {
      title: "状态",
      dataIndex: "enabled",
      width: 90,
      render: (enabled: boolean) => (
        <Tag color={enabled ? "green" : "default"}>
          {enabled ? "启用" : "停用"}
        </Tag>
      ),
    },
    {
      title: "操作",
      width: 150,
      render: (_, row) => (
        <Space>
          <Button
            type="link"
            size="small"
            icon={<EditOutlined />}
            onClick={() => openTopic(row)}
          >
            编辑
          </Button>
          <Popconfirm
            title="删除主题"
            description="其下知识体系与条目会一并删除，文件同步清理。"
            okText="删除"
            cancelText="取消"
            onConfirm={() => void removeTopic(row.id)}
          >
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const systemColumns: ColumnsType<KbSvcAdminSystem> = [
    { title: "主题", dataIndex: "topicName", width: 160 },
    {
      title: "知识体系",
      dataIndex: "name",
      render: (name: string, row) => (
        <Space orientation="vertical" size={0}>
          <strong>{name}</strong>
          <span style={{ color: "var(--muted, #6b7280)", fontSize: 12 }}>
            {row.description || "未填写说明"}
          </span>
        </Space>
      ),
    },
    { title: "内容条目", dataIndex: "itemCount", width: 100 },
    { title: "排序", dataIndex: "sortOrder", width: 80 },
    {
      title: "状态",
      dataIndex: "enabled",
      width: 90,
      render: (enabled: boolean) => (
        <Tag color={enabled ? "green" : "default"}>
          {enabled ? "启用" : "停用"}
        </Tag>
      ),
    },
    {
      title: "操作",
      width: 150,
      render: (_, row) => (
        <Space>
          <Button
            type="link"
            size="small"
            icon={<EditOutlined />}
            onClick={() => openSystem(row)}
          >
            编辑
          </Button>
          <Popconfirm
            title="删除知识体系"
            description="其下内容条目会一并删除，文件同步清理。"
            okText="删除"
            cancelText="取消"
            onConfirm={() => void removeSystem(row.id)}
          >
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const itemColumns: ColumnsType<KbSvcAdminItem> = [
    { title: "主题", dataIndex: "topicName", width: 140 },
    { title: "知识体系", dataIndex: "systemName", width: 140 },
    {
      title: "条目",
      dataIndex: "title",
      render: (title: string, row) => (
        <Space orientation="vertical" size={0}>
          <strong>{title}</strong>
          <span style={{ color: "var(--muted, #6b7280)", fontSize: 12 }}>
            {row.fileName} · {formatBytes(row.fileSize)}
          </span>
        </Space>
      ),
    },
    { title: "下载", dataIndex: "downloadCount", width: 80 },
    { title: "排序", dataIndex: "sortOrder", width: 80 },
    {
      title: "状态",
      dataIndex: "enabled",
      width: 90,
      render: (enabled: boolean) => (
        <Tag color={enabled ? "green" : "default"}>
          {enabled ? "启用" : "停用"}
        </Tag>
      ),
    },
    {
      title: "操作",
      width: 150,
      render: (_, row) => (
        <Space>
          <Button
            type="link"
            size="small"
            icon={<EditOutlined />}
            onClick={() => openItem(row)}
          >
            编辑
          </Button>
          <Popconfirm
            title="删除内容条目"
            description="文件字节会同步从存储中清理。"
            okText="删除"
            cancelText="取消"
            onConfirm={() => void removeItem(row.id)}
          >
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Panel title="知识库服务">
      <Notice variant="info">
        按「主题 → 知识体系 → 内容条目」组织要发布的知识文件。启用后的内容会出现在前端「知识库服务」页；
        AWBotDSH 知识插件使用平台登录令牌即可拉取 manifest 与文件。
      </Notice>
      <PanelTabs
        value={tab}
        onChange={(key) => setTab(key as Tab)}
        items={[
          {
            key: "topics",
            label: "主题",
            children: (
              <Panel
                title="主题"
                titleExtra={
                  <Button
                    type="primary"
                    icon={<PlusOutlined />}
                    onClick={() => openTopic()}
                  >
                    新建主题
                  </Button>
                }
              >
                <Table
                  rowKey="id"
                  size="small"
                  loading={loading}
                  columns={topicColumns}
                  dataSource={topics}
                  pagination={false}
                  locale={{ emptyText: <Empty description="还没有主题" /> }}
                />
              </Panel>
            ),
          },
          {
            key: "systems",
            label: "知识体系",
            children: (
              <Panel
                title="知识体系"
                titleExtra={
                  <Space>
                    <Select
                      style={{ width: 180 }}
                      value={systemTopicFilter}
                      onChange={setSystemTopicFilter}
                      options={[
                        { value: "ALL", label: "全部主题" },
                        ...topicOptions,
                      ]}
                    />
                    <Button
                      type="primary"
                      icon={<PlusOutlined />}
                      onClick={() => openSystem()}
                      disabled={!topics.length}
                    >
                      新建知识体系
                    </Button>
                  </Space>
                }
              >
                <Table
                  rowKey="id"
                  size="small"
                  loading={loading}
                  columns={systemColumns}
                  dataSource={visibleSystems}
                  pagination={false}
                  locale={{ emptyText: <Empty description="还没有知识体系" /> }}
                />
              </Panel>
            ),
          },
          {
            key: "items",
            label: "内容条目",
            children: (
              <Panel
                title="内容条目"
                titleExtra={
                  <Space>
                    <Select
                      style={{ width: 220 }}
                      value={itemSystemFilter}
                      onChange={setItemSystemFilter}
                      options={[
                        { value: "ALL", label: "全部知识体系" },
                        ...systemOptions,
                      ]}
                    />
                    <Button
                      type="primary"
                      icon={<PlusOutlined />}
                      onClick={() => openItem()}
                      disabled={!systems.length}
                    >
                      新建内容条目
                    </Button>
                  </Space>
                }
              >
                <Table
                  rowKey="id"
                  size="small"
                  loading={loading}
                  columns={itemColumns}
                  dataSource={visibleItems}
                  pagination={false}
                  locale={{ emptyText: <Empty description="还没有内容条目" /> }}
                />
              </Panel>
            ),
          },
        ]}
      />

      <Modal
        open={topicOpen}
        title={topicDraft.id ? "编辑主题" : "新建主题"}
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        onOk={() => void saveTopic()}
        onCancel={() => setTopicOpen(false)}
      >
        <Space orientation="vertical" size={12} style={{ width: "100%" }}>
          <Input
            placeholder="主题名称"
            maxLength={120}
            value={topicDraft.name}
            onChange={(event) =>
              setTopicDraft((prev) => ({ ...prev, name: event.target.value }))
            }
          />
          <Input.TextArea
            placeholder="主题说明（可选）"
            rows={3}
            maxLength={500}
            value={topicDraft.description}
            onChange={(event) =>
              setTopicDraft((prev) => ({
                ...prev,
                description: event.target.value,
              }))
            }
          />
          <Space>
            <span>排序</span>
            <InputNumber
              min={0}
              max={9999}
              value={topicDraft.sortOrder}
              onChange={(value) =>
                setTopicDraft((prev) => ({
                  ...prev,
                  sortOrder: Number(value) || 0,
                }))
              }
            />
            <span>启用</span>
            <Switch
              checked={topicDraft.enabled}
              onChange={(checked) =>
                setTopicDraft((prev) => ({ ...prev, enabled: checked }))
              }
            />
          </Space>
        </Space>
      </Modal>

      <Modal
        open={systemOpen}
        title={systemDraft.id ? "编辑知识体系" : "新建知识体系"}
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        onOk={() => void saveSystem()}
        onCancel={() => setSystemOpen(false)}
      >
        <Space orientation="vertical" size={12} style={{ width: "100%" }}>
          <Select
            style={{ width: "100%" }}
            placeholder="所属主题"
            value={systemDraft.topicId || undefined}
            onChange={(value) =>
              setSystemDraft((prev) => ({ ...prev, topicId: value }))
            }
            options={topicOptions}
          />
          <Input
            placeholder="知识体系名称"
            maxLength={120}
            value={systemDraft.name}
            onChange={(event) =>
              setSystemDraft((prev) => ({ ...prev, name: event.target.value }))
            }
          />
          <Input.TextArea
            placeholder="知识体系说明（可选）"
            rows={3}
            maxLength={500}
            value={systemDraft.description}
            onChange={(event) =>
              setSystemDraft((prev) => ({
                ...prev,
                description: event.target.value,
              }))
            }
          />
          <Space>
            <span>排序</span>
            <InputNumber
              min={0}
              max={9999}
              value={systemDraft.sortOrder}
              onChange={(value) =>
                setSystemDraft((prev) => ({
                  ...prev,
                  sortOrder: Number(value) || 0,
                }))
              }
            />
            <span>启用</span>
            <Switch
              checked={systemDraft.enabled}
              onChange={(checked) =>
                setSystemDraft((prev) => ({ ...prev, enabled: checked }))
              }
            />
          </Space>
        </Space>
      </Modal>

      <Modal
        open={itemOpen}
        title={itemDraft.id ? "编辑内容条目" : "新建内容条目"}
        okText="保存"
        cancelText="取消"
        confirmLoading={saving}
        onOk={() => void saveItem()}
        onCancel={() => setItemOpen(false)}
      >
        <Space orientation="vertical" size={12} style={{ width: "100%" }}>
          <Select
            style={{ width: "100%" }}
            placeholder="所属知识体系"
            value={itemDraft.systemId || undefined}
            onChange={(value) =>
              setItemDraft((prev) => ({ ...prev, systemId: value }))
            }
            options={systemOptions}
          />
          <Input
            placeholder="条目标题"
            maxLength={200}
            value={itemDraft.title}
            onChange={(event) =>
              setItemDraft((prev) => ({ ...prev, title: event.target.value }))
            }
          />
          <Input.TextArea
            placeholder="条目说明（可选）"
            rows={3}
            maxLength={1000}
            value={itemDraft.description}
            onChange={(event) =>
              setItemDraft((prev) => ({
                ...prev,
                description: event.target.value,
              }))
            }
          />
          <Space wrap>
            <Upload
              showUploadList={false}
              beforeUpload={(file) => {
                void uploadFile(file);
                return false;
              }}
            >
              <Button icon={<UploadOutlined />} loading={uploading}>
                选择文件
              </Button>
            </Upload>
            <span style={{ fontSize: 12, color: "var(--muted, #6b7280)" }}>
              {itemDraft.fileName
                ? `${itemDraft.fileName} · ${formatBytes(itemDraft.fileSize)}`
                : "尚未选择文件"}
            </span>
          </Space>
          <Space>
            <span>排序</span>
            <InputNumber
              min={0}
              max={9999}
              value={itemDraft.sortOrder}
              onChange={(value) =>
                setItemDraft((prev) => ({
                  ...prev,
                  sortOrder: Number(value) || 0,
                }))
              }
            />
            <span>启用</span>
            <Switch
              checked={itemDraft.enabled}
              onChange={(checked) =>
                setItemDraft((prev) => ({ ...prev, enabled: checked }))
              }
            />
          </Space>
        </Space>
      </Modal>
    </Panel>
  );
}