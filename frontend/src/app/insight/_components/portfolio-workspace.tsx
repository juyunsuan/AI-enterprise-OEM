"use client";

import { App, Button, Input, Modal, Select, Space, Table, Tag } from "antd";
import { useCallback, useEffect, useMemo, useState } from "react";
import * as echarts from "echarts";
import { insightAssetApi, type AssetPortfolioRow, type AssetInstrumentRow } from "@/api/insight-asset";
import { insightAnalysisApi } from "@/api/insight-analysis";
import { Panel } from "@/components/ui/panel";
import { AiInterpretation, AnalysisChart, AnalysisWarnings, arrayOf, numberOf, percent, recordOf, requiredData, stringOf } from "./analysis-common";

type Mode = "risk" | "optimize" | "backtest";
type OptimizationMethod = "equal" | "inverseVolatility" | "minVariance" | "riskParity" | "hrp" | "monteCarlo";

export default function PortfolioWorkspace({ mode }: { mode: Mode }) {
  const { message } = App.useApp();
  const [portfolios, setPortfolios] = useState<AssetPortfolioRow[]>([]);
  const [instruments, setInstruments] = useState<AssetInstrumentRow[]>([]);
  const [portfolioId, setPortfolioId] = useState<number>();
  const [method, setMethod] = useState<OptimizationMethod>("hrp");
  const [symbols, setSymbols] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [modal, setModal] = useState(false);
  const [payload, setPayload] = useState(JSON.stringify({ name: "示例组合", baseCurrency: "CNY", asOfDate: "2026-11-27", holdings: [{ symbol: "CN:600519", quantity: 100, cost: 1500, marketValue: 150000, currency: "CNY" }] }, null, 2));

  const load = useCallback(async () => {
    const [portfolioRows, instrumentRows] = await Promise.all([insightAssetApi.portfolios(), insightAssetApi.instruments({ query: {} })]);
    const safePortfolios = portfolioRows ?? [];
    setPortfolios(safePortfolios);
    setInstruments(instrumentRows ?? []);
    setPortfolioId((current) => current ?? safePortfolios[0]?.id);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    try { await insightAssetApi.savePortfolio({ body: JSON.parse(payload) }); setModal(false); message.success("组合已保存"); await load(); }
    catch (error) { message.error((error as Error).message || "保存失败"); }
  };

  const run = async () => {
    if (mode !== "backtest" && !portfolioId) { message.warning("请先选择组合"); return; }
    if (mode === "backtest" && !symbols.length) { message.warning("请选择回测标的"); return; }
    setBusy(true);
    try {
      const row = requiredData(mode === "risk"
        ? await insightAnalysisApi.portfolio({ body: { portfolioId: portfolioId!, lookbackDays: 252 } })
        : mode === "optimize"
          ? await insightAnalysisApi.optimize({ body: { portfolioId: portfolioId!, lookbackDays: 252, method, monteCarloSamples: 2000 } })
          : await insightAnalysisApi.backtest({ body: { symbols, signal: { type: "momentum", lookback: 20, topK: Math.min(10, symbols.length) }, rebalanceEvery: 5, costBps: 10 } }));
      setResult(row.result);
      message.success("分析已生成");
    } catch (error) { message.error((error as Error).message || "分析失败"); }
    finally { setBusy(false); }
  };

  const equity = arrayOf<number>(result?.equityCurve);
  const chart = useMemo<echarts.EChartsOption>(() => ({
    tooltip: { trigger: "axis" },
    grid: { left: 56, right: 20, top: 30, bottom: 40 },
    xAxis: { type: "category", data: equity.map((_, index) => index) },
    yAxis: { type: "value", scale: true },
    series: [{ name: "组合净值", type: "line", showSymbol: false, data: equity }],
  }), [equity]);
  const metrics = recordOf(result?.metrics);
  const weights = arrayOf<Record<string, unknown>>(result?.weights);
  const rebalance = arrayOf<Record<string, unknown>>(result?.rebalance);
  const validation = recordOf(result?.validation);

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Panel title={mode === "risk" ? "风险诊断" : mode === "optimize" ? "优化建议" : "策略回测"} extra={<Space><Button onClick={() => setModal(true)}>新建组合</Button><Button type="primary" loading={busy} onClick={() => void run()}>运行分析</Button></Space>}>
        <Space wrap>
          {mode !== "backtest" ? <Select style={{ minWidth: 260 }} value={portfolioId} onChange={setPortfolioId} options={portfolios.map((item) => ({ value: item.id, label: item.name }))} placeholder="选择组合" /> : null}
          {mode === "optimize" ? <Select value={method} onChange={setMethod} style={{ width: 180 }} options={["equal", "inverseVolatility", "minVariance", "riskParity", "hrp", "monteCarlo"].map((value) => ({ value, label: value }))} /> : null}
          {mode === "backtest" ? <Select mode="multiple" allowClear style={{ minWidth: 420 }} value={symbols} onChange={setSymbols} options={instruments.map((item) => ({ value: item.symbol, label: `${item.symbol} · ${item.name}` }))} placeholder="选择回测标的" /> : null}
        </Space>
      </Panel>
      <Modal title="新建持仓快照" open={modal} onCancel={() => setModal(false)} onOk={() => void save()} width={720}>
        <Input.TextArea value={payload} onChange={(event) => setPayload(event.target.value)} autoSize={{ minRows: 14, maxRows: 24 }} spellCheck={false} />
      </Modal>
      {result ? <>
        <AnalysisWarnings result={result} />
        <AiInterpretation result={result} />
        <Panel title="指标摘要"><Space wrap size="large"><span>年化收益 <b>{percent(metrics.annualReturn)}</b></span><span>年化波动 <b>{percent(metrics.annualVolatility)}</b></span><span>Sharpe <b>{numberOf(metrics.sharpe).toFixed(2)}</b></span><span>最大回撤 <b>{percent(metrics.maxDrawdown)}</b></span></Space></Panel>
        <Panel title="净值曲线"><AnalysisChart option={chart} /></Panel>
        {weights.length ? <Panel title="目标权重"><Table rowKey={(row) => String(row.symbol)} size="small" dataSource={weights} pagination={false} columns={[{ title: "标的", dataIndex: "symbol" }, { title: "权重", dataIndex: "weight", render: (value: number) => percent(value) }]} /></Panel> : null}
        {rebalance.length ? <Panel title="再平衡清单"><Table rowKey={(row) => String(row.symbol)} size="small" dataSource={rebalance} pagination={false} columns={[{ title: "标的", dataIndex: "symbol" }, { title: "当前权重", dataIndex: "currentWeight", render: (value: number) => percent(value) }, { title: "目标权重", dataIndex: "targetWeight", render: (value: number) => percent(value) }, { title: "交易金额", dataIndex: "tradeValue" }, { title: "方向", dataIndex: "action", render: (value: string) => <Tag>{value}</Tag> }]} /></Panel> : null}
        {mode === "backtest" ? <Panel title="过拟合观察"><p>Deflated Sharpe：{numberOf(validation.deflatedSharpeRatio).toFixed(4)}</p><p>风险等级：<Tag>{stringOf(validation.overfitRisk)}</Tag></p><p>{stringOf(validation.note)}</p></Panel> : null}
      </> : null}
    </Space>
  );
}
