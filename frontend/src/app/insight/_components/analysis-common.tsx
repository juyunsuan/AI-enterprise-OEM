"use client";

import { Alert, App, Button, Card, Descriptions, Empty, Space, Table, Tag } from "antd";
import { useCallback, useEffect, useRef, useState } from "react";
import * as echarts from "echarts";
import { EmptyState, Panel, StatCard, StatGrid } from "@/components/ui/panel";
import { insightAnalysisApi, type InsightAnalysisRow } from "@/api/insight-analysis";

export function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function arrayOf<T = unknown>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

export function numberOf(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function stringOf(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

export function percent(value: unknown, digits = 2): string {
  return `${(numberOf(value) * 100).toFixed(digits)}%`;
}

export function compact(value: unknown): string {
  const number = numberOf(value);
  if (Math.abs(number) >= 1e8) return `${(number / 1e8).toFixed(2)} 亿`;
  if (Math.abs(number) >= 1e4) return `${(number / 1e4).toFixed(2)} 万`;
  return number.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
}

export function requiredData<T>(value: T | null | undefined): T {
  if (value == null) throw new Error("接口未返回数据");
  return value;
}

export function AnalysisChart({
  option,
  height = 320,
}: {
  option: echarts.EChartsOption;
  height?: number;
}) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);

  useEffect(() => {
    if (!hostRef.current) return;
    const chart = echarts.init(hostRef.current);
    chartRef.current = chart;
    const resize = () => chart.resize();
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      chart.dispose();
      chartRef.current = null;
    };
  }, []);

  useEffect(() => {
    chartRef.current?.setOption(option, true);
    chartRef.current?.resize();
  }, [option, height]);

  return <div ref={hostRef} style={{ width: "100%", height }} />;
}

export function AnalysisWarnings({ result }: { result: Record<string, unknown> }) {
  const warnings = arrayOf<string>(result.warnings);
  if (!warnings.length) return null;
  return <Alert type="warning" showIcon title="口径与数据提示" description={<ul style={{ margin: 0, paddingLeft: 18 }}>{warnings.map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul>} />;
}

export function AnalysisHistory({ kind }: { kind: string }) {
  const { message } = App.useApp();
  const [rows, setRows] = useState<InsightAnalysisRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [selected, setSelected] = useState<InsightAnalysisRow | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try { setRows((await insightAnalysisApi.records({ query: { kind, limit: "50" } })) ?? []); }
    catch (error) { message.error((error as Error).message || "记录加载失败"); }
    finally { setLoading(false); }
  }, [kind, message]);
  useEffect(() => { void load(); }, [load]);
  return (
    <Panel title="分析记录" extra={<Button onClick={() => void load()} loading={loading}>加载记录</Button>}>
      <Table<InsightAnalysisRow>
        rowKey="id"
        size="small"
        loading={loading}
        dataSource={rows}
        pagination={{ pageSize: 10 }}
        columns={[
          { title: "标题", dataIndex: "title" },
          { title: "状态", dataIndex: "status", width: 100, render: (value: string) => <Tag color={value === "success" ? "green" : "red"}>{value}</Tag> },
          { title: "模型", dataIndex: "model", width: 140 },
          { title: "时间", dataIndex: "createdAt", width: 180, render: (value: string) => new Date(value).toLocaleString() },
          { title: "操作", width: 260, render: (_value, row) => <Space><Button size="small" onClick={() => setSelected(row)}>查看</Button><Button size="small" onClick={async () => { const exported = await insightAnalysisApi.exportRecord({ params: { id: String(row.id) }, body: { format: "xlsx" } }); if (exported?.downloadUrl) window.open(exported.downloadUrl, "_blank", "noopener,noreferrer"); else message.error(exported?.error || "导出失败"); }}>XLSX</Button><Button size="small" onClick={async () => { const exported = await insightAnalysisApi.exportRecord({ params: { id: String(row.id) }, body: { format: "pptx" } }); if (exported?.downloadUrl) window.open(exported.downloadUrl, "_blank", "noopener,noreferrer"); else message.error(exported?.error || "导出失败"); }}>PPTX</Button><Button size="small" danger onClick={async () => { await insightAnalysisApi.removeRecord({ params: { id: String(row.id) } }); await load(); }}>删除</Button></Space> },
        ]}
        locale={{ emptyText: <EmptyState text="还没有分析记录。" /> }}
      />
      {selected ? <Card size="small" title={selected.title} style={{ marginTop: 16 }} extra={<Button onClick={() => setSelected(null)}>关闭</Button>}><pre style={{ maxHeight: 520, overflow: "auto", whiteSpace: "pre-wrap" }}>{JSON.stringify(selected.result, null, 2)}</pre></Card> : null}
    </Panel>
  );
}

export function ResultSummary({ result }: { result: Record<string, unknown> | null }) {
  if (!result) return <EmptyState text="运行分析后在这里查看结果。" />;
  const metrics = recordOf(result.metrics);
  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <AnalysisWarnings result={result} />
      <StatGrid>
        <StatCard label="年化收益" value={metrics.annualReturn == null ? "—" : percent(metrics.annualReturn)} />
        <StatCard label="年化波动" value={metrics.annualVolatility == null ? "—" : percent(metrics.annualVolatility)} />
        <StatCard label="Sharpe" value={metrics.sharpe == null ? "—" : numberOf(metrics.sharpe).toFixed(2)} />
        <StatCard label="最大回撤" value={metrics.maxDrawdown == null ? "—" : percent(metrics.maxDrawdown)} />
      </StatGrid>
      <Descriptions size="small" column={2} bordered items={Object.entries(metrics).map(([key, value]) => ({ key, label: key, children: typeof value === "number" ? value.toFixed(4) : JSON.stringify(value) }))} />
    </Space>
  );
}

export function AiInterpretation({ result }: { result: Record<string, unknown> }) {
  const ai = recordOf(result.ai);
  if (!Object.keys(ai).length) return null;
  const lists: Array<[string, unknown]> = [["风险", ai.risks], ["行动", ai.actions], ["监控", ai.monitoring], ["信息缺口", ai.dataGaps]];
  return (
    <Panel title="AI 解读" titleExtra={stringOf(ai.disclaimer)}>
      <Space direction="vertical" size={12} style={{ width: "100%" }}>
        {stringOf(ai.summary) ? <p style={{ margin: 0 }}>{stringOf(ai.summary)}</p> : null}
        {lists.map(([label, value]) => arrayOf<string>(value).length ? <div key={label}><b>{label}</b><ul>{arrayOf<string>(value).map((item, index) => <li key={`${item}-${index}`}>{item}</li>)}</ul></div> : null)}
        <span className="muted text-12">模型：{stringOf(ai.model, "规则式结果")}</span>
      </Space>
    </Panel>
  );
}

export function EmptyPanel({ text }: { text: string }) {
  return <Panel title="结果"><Empty description={text} /></Panel>;
}
