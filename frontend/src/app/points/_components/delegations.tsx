"use client";

import { PlusOutlined, ReloadOutlined } from "@ant-design/icons";
import {
  App,
  Button,
  DatePicker,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Space,
  Table,
  Tag,
} from "antd";
import type { Dayjs } from "dayjs";
import { useCallback, useEffect, useState } from "react";
import type { PointDelegation } from "@enterprise/contracts";
import { pointsAccessApi } from "@/api/points-access";
import { Notice, PillTabs } from "@/components/ui/panel";
import { useI18n } from "@/lib/i18n/i18n";

type Direction = "OUTGOING" | "INCOMING";
type DelegationPage = {
  list: PointDelegation[];
  total: number;
  page: number;
  pageSize: number;
};

const STATUS_META: Record<PointDelegation["status"], { label: string; color: string }> = {
  ACTIVE: { label: "生效中", color: "green" },
  REVOKED: { label: "已撤销", color: "default" },
  EXPIRED: { label: "已过期", color: "orange" },
  EXHAUSTED: { label: "已用完", color: "blue" },
};

function fmtPoints(value: number) {
  return Number(value || 0).toLocaleString("zh-CN", { maximumFractionDigits: 4 });
}

export function DelegationsPanel() {
  const { t } = useI18n();
  const { message } = App.useApp();
  const [direction, setDirection] = useState<Direction>("OUTGOING");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [data, setData] = useState<DelegationPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [identifier, setIdentifier] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [expiresAt, setExpiresAt] = useState<Dayjs | null>(null);
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await pointsAccessApi.delegations({ query: { direction, page, pageSize } }));
    } catch (error) {
      message.error(error instanceof Error ? error.message : t("积分授权加载失败"));
    } finally {
      setLoading(false);
    }
  }, [direction, message, page, pageSize, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const submit = async () => {
    if (!identifier.trim() || !amount || amount <= 0) {
      message.warning(t("请填写被授权账号和大于 0 的额度"));
      return;
    }
    setSaving(true);
    try {
      await pointsAccessApi.createDelegation({
        body: {
          identifier: identifier.trim(),
          amount,
          expiresAt: expiresAt?.toISOString() ?? null,
          note: note.trim(),
        },
      });
      message.success(t("积分授权已创建"));
      setOpen(false);
      setIdentifier("");
      setAmount(null);
      setExpiresAt(null);
      setNote("");
      setPage(1);
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : t("创建授权失败"));
    } finally {
      setSaving(false);
    }
  };

  const revoke = async (row: PointDelegation) => {
    try {
      await pointsAccessApi.revokeDelegation({ params: { id: String(row.id) } });
      message.success(t("授权已撤销"));
      await load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : t("撤销失败"));
    }
  };

  const columns = [
    {
      title: t(direction === "OUTGOING" ? "被授权账号" : "授权账号"),
      key: "counterparty",
      render: (_: unknown, row: PointDelegation) =>
        direction === "OUTGOING" ? row.granteeUsername : row.grantorUsername,
    },
    {
      title: t("授权额度"),
      dataIndex: "limitAmount",
      key: "limitAmount",
      render: (value: number) => fmtPoints(value),
    },
    {
      title: t("已使用"),
      dataIndex: "usedAmount",
      key: "usedAmount",
      render: (value: number) => fmtPoints(value),
    },
    {
      title: t("剩余额度"),
      dataIndex: "remainingAmount",
      key: "remainingAmount",
      render: (value: number) => fmtPoints(value),
    },
    {
      title: t("状态"),
      dataIndex: "status",
      key: "status",
      render: (status: PointDelegation["status"]) => {
        const meta = STATUS_META[status];
        return <Tag color={meta.color}>{t(meta.label)}</Tag>;
      },
    },
    {
      title: t("到期时间"),
      dataIndex: "expiresAt",
      key: "expiresAt",
      render: (value: string | null) => (value ? value.replace("T", " ").slice(0, 19) : t("长期有效")),
    },
    {
      title: t("备注"),
      dataIndex: "note",
      key: "note",
      render: (value: string) => value || "—",
    },
    ...(direction === "OUTGOING"
      ? [
          {
            title: t("操作"),
            key: "action",
            render: (_: unknown, row: PointDelegation) =>
              row.status === "ACTIVE" ? (
                <Popconfirm
                  title={t("撤销后该账号将不能继续使用这份授权额度，已使用额度不退。")}
                  okText={t("确认撤销")}
                  cancelText={t("取消")}
                  onConfirm={() => revoke(row)}
                >
                  <Button type="link" danger>{t("撤销")}</Button>
                </Popconfirm>
              ) : (
                "—"
              ),
          },
        ]
      : []),
  ];

  return (
    <div>
      <Notice variant="info">
        {t("积分授权不是一次性转账：被授权账号消费时优先扣自己的余额，余额不足时再整笔使用一份可覆盖本次消费的有效授权；不会跨多份授权拆分扣减。授权人可随时撤销，已使用额度不退。")}
      </Notice>
      <Space style={{ width: "100%", justifyContent: "space-between", margin: "14px 0" }}>
        <PillTabs
          value={direction}
          onChange={(value) => {
            setDirection(value as Direction);
            setPage(1);
          }}
          items={[
            { key: "OUTGOING", label: t("我授权的") },
            { key: "INCOMING", label: t("授权给我的") },
          ]}
          variant="soft"
        />
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => void load()} loading={loading}>{t("刷新")}</Button>
          {direction === "OUTGOING" ? (
            <Button type="primary" icon={<PlusOutlined />} onClick={() => setOpen(true)}>
              {t("新建积分授权")}
            </Button>
          ) : null}
        </Space>
      </Space>
      <Table
        rowKey="id"
        loading={loading}
        columns={columns}
        dataSource={data?.list || []}
        pagination={{
          current: page,
          pageSize,
          total: data?.total || 0,
          showSizeChanger: true,
          onChange: (nextPage, nextSize) => {
            setPage(nextPage);
            setPageSize(nextSize);
          },
        }}
      />

      <Modal
        title={t("新建积分授权")}
        open={open}
        onCancel={() => setOpen(false)}
        onOk={() => void submit()}
        confirmLoading={saving}
        okText={t("创建授权")}
        cancelText={t("取消")}
      >
        <Space direction="vertical" size={14} style={{ width: "100%" }}>
          <label>
            <div>{t("被授权账号（用户名或邀请码）")}</div>
            <Input
              value={identifier}
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder={t("请输入对方用户名或邀请码")}
              maxLength={64}
            />
          </label>
          <label>
            <div>{t("授权额度")}</div>
            <InputNumber
              value={amount}
              onChange={(value) => setAmount(value)}
              min={0.0001}
              precision={4}
              style={{ width: "100%" }}
              placeholder={t("可使用的最高积分额度")}
            />
          </label>
          <label>
            <div>{t("到期时间（不选则长期有效）")}</div>
            <DatePicker
              value={expiresAt}
              onChange={setExpiresAt}
              showTime
              needConfirm={false}
              style={{ width: "100%" }}
            />
          </label>
          <label>
            <div>备注</div>
            <Input.TextArea
              value={note}
              onChange={(event) => setNote(event.target.value)}
              maxLength={200}
              rows={3}
              placeholder={t("例如：仅用于内容创作消耗")}
            />
          </label>
        </Space>
      </Modal>
    </div>
  );
}
