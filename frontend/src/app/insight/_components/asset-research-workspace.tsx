"use client";

import { App, Button, DatePicker, Select, Space, Table, Tag } from "antd";
import dayjs from "dayjs";
import { useCallback, useEffect, useMemo, useState } from "react";
import * as echarts from "echarts";
import { insightAssetApi, type AssetInstrumentRow } from "@/api/insight-asset";
import { insightAnalysisApi } from "@/api/insight-analysis";
import { Panel } from "@/components/ui/panel";
import { AnalysisChart, AnalysisWarnings, arrayOf, numberOf, percent, recordOf, requiredData, stringOf } from "./analysis-common";

export default function AssetResearchWorkspace() {
  const { message } = App.useApp();
  const [instruments, setInstruments] = useState<AssetInstrumentRow[]>([]);
  const [symbol, setSymbol] = useState<string>();
  const [benchmark, setBenchmark] = useState<string>();
  const [from, setFrom] = useState<dayjs.Dayjs | null>(dayjs().subtract(1, "year"));
  const [to, setTo] = useState<dayjs.Dayjs | null>(dayjs());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);

  const load = useCallback(async () => {
    const rows = (await insightAssetApi.instruments({ query: {} })) ?? [];
    setInstruments(rows);
    setSymbol((current) => current ?? rows[0]?.symbol);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async () => {
    if (!symbol) { message.warning("请先选择资产"); return; }
    setBusy(true);
    try {
      const row = requiredData(await insightAnalysisApi.research({ body: { symbol, benchmarkSymbol: benchmark, from: from?.format("YYYY-MM-DD"), to: to?.format("YYYY-MM-DD"), newsLimit: 30 } }));
      setResult(row.result);
      message.success("研究分析已生成");
    } catch (error) { message.error((error as Error).message || "分析失败"); }
    finally { setBusy(false); }
  };

  const series = arrayOf<{ date: string; price: number }>(result?.series);
  const chart = useMemo<echarts.EChartsOption>(() => ({
    tooltip: { trigger: "axis" },
    grid: { left: 56, right: 20, top: 30, bottom: 40 },
    xAxis: { type: "category", data: series.map((item) => item.date) },
    yAxis: { type: "value", scale: true },
    dataZoom: [{ type: "inside" }, { type: "slider" }],
    series: [{ name: "价格", type: "line", showSymbol: false, smooth: true, data: series.map((item) => item.price), areaStyle: { opacity: 0.08 } }],
  }), [series]);
  const news = arrayOf<Record<string, unknown>>(result?.news);
  const ai = recordOf(result?.ai);
  const metrics = recordOf(result?.metrics);
  const options = instruments.map((item) => ({ value: item.symbol, label: `${item.symbol} · ${item.name}` }));

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Panel title="行情与估值分析" extra={<Button type="primary" loading={busy} onClick={() => void run()}>生成研究简报</Button>}>
        <Space wrap>
          <Select showSearch allowClear placeholder="选择资产" value={symbol} onChange={setSymbol} options={options} style={{ width: 260 }} />
          <Select allowClear placeholder="可选基准" value={benchmark} onChange={setBenchmark} options={options} style={{ width: 220 }} />
          <DatePicker value={from} onChange={setFrom} />
          <DatePicker value={to} onChange={setTo} />
        </Space>
      </Panel>
      {result ? <>
        <AnalysisWarnings result={result} />
        <Panel title="指标摘要">
          <Space wrap size="large">
            <span>区间收益 <b>{percent(metrics.totalReturn)}</b></span>
            <span>年化波动 <b>{percent(metrics.annualVolatility)}</b></span>
            <span>Sharpe <b>{numberOf(metrics.sharpe).toFixed(2)}</b></span>
            <span>最大回撤 <b>{percent(metrics.maxDrawdown)}</b></span>
            <span>RSI(14) <b>{numberOf(recordOf(result.technical).rsi14).toFixed(2)}</b></span>
          </Space>
        </Panel>
        <Panel title="价格与复权净值"><AnalysisChart option={chart} /></Panel>
        <Panel title="资讯与证据">
          <Table rowKey={(row) => String(row.newsId)} size="small" dataSource={news} pagination={{ pageSize: 10 }} columns={[
            { title: "时间", dataIndex: "date", width: 180, render: (value: string) => new Date(value).toLocaleString() },
            { title: "标题", dataIndex: "title" },
            { title: "情绪", dataIndex: "sentiment", width: 100, render: (value: string) => <Tag color={value === "positive" ? "green" : value === "negative" ? "red" : "default"}>{value}</Tag> },
            { title: "摘要", dataIndex: "summary", ellipsis: true },
          ]} />
        </Panel>
        <Panel title="AI 研判" titleExtra="AI 只解释指标与证据，不输出目标价或买卖评级。">
          {ai.stance ? <Space direction="vertical" size={12} style={{ width: "100%" }}>
            <div>综合立场：<Tag>{stringOf(ai.stance)}</Tag></div>
            <div><b>积极因素</b><ul>{arrayOf<Record<string, unknown>>(ai.positiveDevelopments).map((item, index) => <li key={index}>{stringOf(item.text)}（证据 {arrayOf<number>(item.evidenceNewsIds).join(", ")}）</li>)}</ul></div>
            <div><b>潜在担忧</b><ul>{arrayOf<Record<string, unknown>>(ai.concerns).map((item, index) => <li key={index}>{stringOf(item.text)}（证据 {arrayOf<number>(item.evidenceNewsIds).join(", ")}）</li>)}</ul></div>
            <div><b>信息缺口</b><ul>{arrayOf<string>(ai.dataGaps).map((item, index) => <li key={index}>{item}</li>)}</ul></div>
          </Space> : <span className="muted">AI 通道不可用，已降级为指标与新闻列表。</span>}
        </Panel>
      </> : null}
    </Space>
  );
}
