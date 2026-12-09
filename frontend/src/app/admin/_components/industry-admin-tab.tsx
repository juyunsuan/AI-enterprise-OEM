"use client";

import {
  AppstoreOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
} from "@ant-design/icons";
import {
  Button,
  Input,
  InputNumber,
  Modal,
  Space,
  Switch,
  Table,
  Tag,
  message,
} from "antd";
import { useCallback, useEffect, useState } from "react";
import type { IndustryOptionRow } from "@enterprise/contracts";
import { industryApi } from "@/api/industry";
import { EmptyState, Panel } from "@/components/ui/panel";

type IndustryDraft = {
  id?: number;
  name: string;
  sortOrder: number;
  enabled: boolean;
};

/**
 * 行业配置：平台管理员维护注册时可选行业。
 * 用户注册页只展示启用项；已注册用户保存的是选择时的行业名称快照。
 */
export function IndustryAdminTab() {
  const [rows, setRows] = useState<IndustryOptionRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [draft, setDraft] = useState<IndustryDraft | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await industryApi.list();
      setRows(data ?? []);
    } catch (error) {
      message.error((error as Error).message || "读取行业配置失败");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openNew = () => {
    setDraft({ name: "", sortOrder: rows.length, enabled: true });
  };

  const openEdit = (row: IndustryOptionRow) => {
    setDraft({
      id: row.id,
      name: row.name,
      sortOrder: row.sortOrder,
      enabled: row.enabled,
    });
  };

  const save = async () => {
    if (!draft) return;
    const name = draft.name.trim();
    if (!name) {
      message.warning("请填写行业名称");
      return;
    }
    setSaving(true);
    try {
      await industryApi.save({
        body: {
          ...(draft.id ? { id: draft.id } : {}),
          name,
          sortOrder: draft.sortOrder,
          enabled: draft.enabled,
        },
      });
      message.success("行业已保存");
      setDraft(null);
      await load();
    } catch (error) {
      message.error((error as Error).message || "保存行业失败");
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (row: IndustryOptionRow, enabled: boolean) => {
    try {
      await industryApi.save({
        body: {
          id: row.id,
          name: row.name,
          sortOrder: row.sortOrder,
          enabled,
        },
      });
      await load();
    } catch (error) {
      message.error((error as Error).message || "更新状态失败");
    }
  };

  const remove = (row: IndustryOptionRow) => {
    Modal.confirm({
      title: `删除行业「${row.name}」？`,
      content: "删除后注册页不再展示该行业，已选择过的用户仍保留原有行业名称。",
      okText: "删除",
      okButtonProps: { danger: true },
      onOk: async () => {
        try {
          await industryApi.remove({ params: { id: String(row.id) } });
          message.success("行业已删除");
          await load();
        } catch (error) {
          message.error((error as Error).message || "删除行业失败");
        }
      },
    });
  };

  const enabledCount = rows.filter((row) => row.enabled).length;

  return (
    <>
      <Panel
        title="行业配置"
        titleBadge={
          <span className="text-12 muted">
            注册页可选行业，共 {rows.length} 个（启用 {enabledCount}）
          </span>
        }
        extra={
          <Space>
            <Button
              icon={<ReloadOutlined />}
              loading={loading}
              onClick={() => void load()}
            >
              刷新
            </Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={openNew}>
              新增行业
            </Button>
          </Space>
        }
      >
        <div className="table-wrap">
          <Table<IndustryOptionRow>
            rowKey="id"
            loading={loading}
            dataSource={rows}
            pagination={false}
            size="middle"
            locale={{
              emptyText: (
                <EmptyState
                  icon={<AppstoreOutlined aria-hidden />}
                  text="还没有行业，点击右上角「新增行业」添加"
                />
              ),
            }}
            columns={[
              {
                title: "行业名称",
                dataIndex: "name",
                render: (value: string) => (
                  <span style={{ fontWeight: 600 }}>{value}</span>
                ),
              },
              { title: "排序", dataIndex: "sortOrder", width: 90 },
              {
                title: "状态",
                dataIndex: "enabled",
                width: 160,
                render: (_: unknown, row: IndustryOptionRow) => (
                  <Space size={8}>
                    <Switch
                      size="small"
                      checked={row.enabled}
                      onChange={(checked) => void toggleEnabled(row, checked)}
                    />
                    {row.enabled ? (
                      <Tag color="green">启用</Tag>
                    ) : (
                      <Tag>停用</Tag>
                    )}
                  </Space>
                ),
              },
              {
                title: "操作",
                width: 150,
                render: (_: unknown, row: IndustryOptionRow) => (
                  <Space size={4}>
                    <Button
                      size="small"
                      icon={<EditOutlined />}
                      onClick={() => openEdit(row)}
                    >
                      编辑
                    </Button>
                    <Button
                      size="small"
                      danger
                      icon={<DeleteOutlined />}
                      onClick={() => remove(row)}
                    />
                  </Space>
                ),
              },
            ]}
          />
        </div>
      </Panel>

      <Modal
        open={Boolean(draft)}
        title={draft?.id ? "编辑行业" : "新增行业"}
        confirmLoading={saving}
        onCancel={() => setDraft(null)}
        onOk={() => void save()}
        okText="保存"
        cancelText="取消"
      >
        {draft ? (
          <Space orientation="vertical" style={{ width: "100%" }} size={12}>
            <label>
              <div className="text-12 muted">行业名称</div>
              <Input
                maxLength={64}
                value={draft.name}
                onChange={(event) =>
                  setDraft({ ...draft, name: event.target.value })
                }
                placeholder="例如：制造业"
              />
            </label>
            <Space size={24}>
              <label>
                <div className="text-12 muted">排序（越小越前）</div>
                <InputNumber
                  min={0}
                  max={1000000}
                  value={draft.sortOrder}
                  onChange={(value) =>
                    setDraft({ ...draft, sortOrder: Number(value) || 0 })
                  }
                />
              </label>
              <label>
                <div className="text-12 muted">启用</div>
                <Switch
                  checked={draft.enabled}
                  onChange={(checked) =>
                    setDraft({ ...draft, enabled: checked })
                  }
                />
              </label>
            </Space>
          </Space>
        ) : null}
      </Modal>
    </>
  );
}