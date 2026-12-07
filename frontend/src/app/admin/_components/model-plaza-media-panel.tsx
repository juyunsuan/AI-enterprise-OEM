"use client";

import { App, Button, Input, Modal, Select, Space, Switch, Table, Tag } from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useState } from "react";
import type {
  MpBillingView,
  MpBillingSnapshot,
  MpBillingUnit,
  MpMediaTool,
  MpUpstream,
} from "@enterprise/contracts";
import { modelPlazaAdminApi } from "@/api/model-plaza";
import { EmptyState, Notice, Panel } from "@/components/ui/panel";

const UNIT_OPTIONS: { value: MpBillingUnit; label: string }[] = [
  { value: "token", label: "Token" },
  { value: "image", label: "按张" },
  { value: "second", label: "按秒" },
  { value: "minute", label: "按分钟" },
  { value: "call", label: "按次" },
  { value: "thousand", label: "按千次" },
  { value: "gib", label: "按 GiB" },
  { value: "character", label: "按字符" },
];

function today() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

export function ModelPlazaMediaPanel() {
  const { message } = App.useApp();
  const [tools, setTools] = useState<MpMediaTool[]>([]);
  const [upstreams, setUpstreams] = useState<MpUpstream[]>([]);
  const [billing, setBilling] = useState<MpBillingView | null>(null);
  const [snapshots, setSnapshots] = useState<MpBillingSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [upstreamId, setUpstreamId] = useState(0);
  const [period, setPeriod] = useState(today());
  const [editing, setEditing] = useState<MpMediaTool | null>(null);
  const [draftUnit, setDraftUnit] = useState<MpBillingUnit>("minute");
  const [draftMetering, setDraftMetering] = useState("{}");
  const [draftEnabled, setDraftEnabled] = useState(false);
  const [accessKey, setAccessKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [billingEnabled, setBillingEnabled] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [toolView, upstreamView, billingView, snapshotView] =
        await Promise.all([
          modelPlazaAdminApi.mediaTools(),
          modelPlazaAdminApi.upstreams(),
          modelPlazaAdminApi.billing(),
          modelPlazaAdminApi.billingSnapshots({
            query: { page: 1, pageSize: 20 },
          }),
        ]);
      setTools(toolView?.list ?? []);
      const mediaUpstreams = (upstreamView?.list ?? []).filter((row) =>
        ["mediakit", "ark", "doubao-speech"].includes(row.protocol),
      );
      setUpstreams(mediaUpstreams);
      if (!upstreamId && mediaUpstreams[0]) setUpstreamId(mediaUpstreams[0].id);
      setBilling(billingView ?? null);
      setBillingEnabled(Boolean(billingView?.enabled));
      setSnapshots(snapshotView?.list ?? []);
    } catch (error) {
      message.error(error instanceof Error ? error.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }, [message, upstreamId]);

  useEffect(() => {
    void load();
  }, [load]);

  const edit = (row: MpMediaTool) => {
    setEditing(row);
    setDraftUnit(row.billingUnit);
    setDraftMetering(JSON.stringify(row.metering ?? {}, null, 2));
    setDraftEnabled(row.enabled);
  };

  const saveTool = async () => {
    if (!editing) return;
    let metering: Record<string, unknown>;
    try {
      metering = JSON.parse(draftMetering) as Record<string, unknown>;
    } catch {
      message.error("计量规则不是合法 JSON");
      return;
    }
    try {
      await modelPlazaAdminApi.saveMediaTool({
        params: { id: String(editing.id) },
        body: { enabled: draftEnabled, billingUnit: draftUnit, metering },
      });
      message.success("已保存");
      setEditing(null);
      void load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    }
  };

  const importTools = async () => {
    if (!upstreamId) {
      message.warning("先选择一条媒体上游");
      return;
    }
    try {
      const result = await modelPlazaAdminApi.importMediaTools({
        body: { upstreamId },
      });
      message.success(
        `导入完成：新增 ${result?.created ?? 0} / 更新 ${result?.updated ?? 0}`,
      );
      void load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "导入失败");
    }
  };

  const saveBilling = async () => {
    try {
      await modelPlazaAdminApi.saveBillingCredentials({
        body: {
          accessKey,
          secretKey,
          region: billing?.region || "cn-beijing",
          action: billing?.action || "ListBillOverviewByProd",
          version: billing?.version || "2022-01-01",
          enabled: billingEnabled,
        },
      });
      setAccessKey("");
      setSecretKey("");
      message.success("账单凭证已保存");
      void load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    }
  };

  const reconcile = async () => {
    try {
      const run = await modelPlazaAdminApi.reconcileBilling({
        body: { period, provider: "ALL" },
      });
      message.info(`对账 ${run?.status ?? "已执行"}：${run?.message ?? ""}`);
      void load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "对账失败");
    }
  };

  const toolColumns: ColumnsType<MpMediaTool> = [
    { title: "工具", dataIndex: "displayName", render: (value, row) => value || row.modelKey },
    { title: "产品线", dataIndex: "provider", width: 120 },
    { title: "上游", dataIndex: "upstreamName", width: 160 },
    {
      title: "单位",
      dataIndex: "billingUnit",
      width: 100,
      render: (value: MpBillingUnit) =>
        UNIT_OPTIONS.find((item) => item.value === value)?.label ?? value,
    },
    {
      title: "状态",
      width: 110,
      render: (_, row) => (
        <Tag color={row.enabled && row.available ? "green" : row.enabled ? "orange" : "default"}>
          {row.enabled ? (row.available ? "已上架" : "待补凭证") : "未上架"}
        </Tag>
      ),
    },
    {
      title: "操作",
      width: 90,
      render: (_, row) => <Button size="small" onClick={() => edit(row)}>编辑</Button>,
    },
  ];

  const snapshotColumns: ColumnsType<MpBillingSnapshot> = [
    { title: "期间", dataIndex: "period", width: 110 },
    { title: "产品线", dataIndex: "provider", width: 120 },
    { title: "产品", dataIndex: "product" },
    { title: "单位", dataIndex: "unit", width: 80 },
    { title: "账单金额", dataIndex: "amountRmb", width: 110, render: (v) => `¥${Number(v).toFixed(4)}` },
    { title: "内部成本", dataIndex: "internalCostRmb", width: 110, render: (v) => `¥${Number(v).toFixed(4)}` },
    {
      title: "差异",
      dataIndex: "varianceRmb",
      width: 100,
      render: (v) => (
        <span style={{ color: Math.abs(Number(v)) > 0.01 ? "#cf1322" : undefined }}>
          ¥{Number(v).toFixed(4)}
        </span>
      ),
    },
    { title: "来源", dataIndex: "source", width: 80 },
  ];

  return (
    <Space orientation="vertical" size={14} style={{ width: "100%" }}>
      <Panel
        title="媒体工具（MediaKit / 方舟 / 豆包语音）"
        extra={
          <Space wrap>
            <Select
              style={{ width: 220 }}
              value={upstreamId || undefined}
              placeholder="选择媒体上游"
              onChange={setUpstreamId}
              options={upstreams.map((row) => ({
                value: row.id,
                label: `${row.name}（${row.protocol}）`,
              }))}
            />
            <Button onClick={() => void importTools()}>导入内置工具</Button>
          </Space>
        }
      >
        {tools.length ? (
          <Table
            size="small"
            rowKey="id"
            loading={loading}
            dataSource={tools}
            columns={toolColumns}
            pagination={false}
          />
        ) : (
          <EmptyState text="还没有媒体工具：先保存一条 MediaKit / 方舟 / 豆包语音上游，再点「导入内置工具」。" />
        )}
      </Panel>

      <Panel title="火山账单自动对账（可选）">
        <Notice variant={billing?.configured ? "success" : "info"}>
          {billing?.configured
            ? `已配置 ${billing.accessKeyMasked}，${billing.enabled ? "自动对账已启用" : "自动对账未启用"}`
            : "未配置火山 AK/SK：不影响媒体调用与积分结算，可先手动导入账单或留空。"}
        </Notice>
        <Space wrap style={{ marginTop: 10 }}>
          <Input.Password
            placeholder="AccessKey（留空沿用）"
            value={accessKey}
            onChange={(event) => setAccessKey(event.target.value)}
            style={{ width: 220 }}
          />
          <Input.Password
            placeholder="SecretKey（留空沿用）"
            value={secretKey}
            onChange={(event) => setSecretKey(event.target.value)}
            style={{ width: 220 }}
          />
          <span className="text-12 muted">启用自动对账</span>
          <Switch checked={billingEnabled} onChange={setBillingEnabled} />
          <Button onClick={() => void saveBilling()}>保存凭证</Button>
          <Input
            value={period}
            onChange={(event) => setPeriod(event.target.value)}
            style={{ width: 130 }}
            placeholder="YYYY-MM-DD"
          />
          <Button onClick={() => void reconcile()}>立即对账</Button>
        </Space>
        <div className="text-12 muted" style={{ marginTop: 8 }}>
          对账只做成本核算与差异告警，不自动调整用户积分；对账失败不影响调用。
        </div>
        {snapshots.length ? (
          <Table
            size="small"
            rowKey="id"
            style={{ marginTop: 12 }}
            dataSource={snapshots}
            columns={snapshotColumns}
            pagination={false}
          />
        ) : null}
      </Panel>

      <Modal
        open={Boolean(editing)}
        title={editing ? `编辑媒体工具 · ${editing.modelKey}` : "编辑媒体工具"}
        onCancel={() => setEditing(null)}
        onOk={() => void saveTool()}
        width={720}
      >
        <Space orientation="vertical" size={10} style={{ width: "100%" }}>
          <Space>
            <span className="text-12 muted">计费单位</span>
            <Select
              style={{ width: 180 }}
              value={draftUnit}
              onChange={(value) => setDraftUnit(value)}
              options={UNIT_OPTIONS}
            />
            <span className="text-12 muted">上架</span>
            <Switch checked={draftEnabled} onChange={setDraftEnabled} />
          </Space>
          <Input.TextArea
            className="mono"
            value={draftMetering}
            onChange={(event) => setDraftMetering(event.target.value)}
            autoSize={{ minRows: 12, maxRows: 22 }}
          />
          <div className="text-12 muted">
            计量规则字段：basis、unit、unitScale、listPriceRmb、salePriceRmb、costRate、
            resolutionTiers、fpsTiers、versionCoefficients、minChargeRmb、maxDurationSec、
            inputParams、tokenPricing、speech、arkApi。
          </div>
        </Space>
      </Modal>
    </Space>
  );
}