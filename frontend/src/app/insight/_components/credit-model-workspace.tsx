"use client";

import { App, Button, Input, Space, Table, Tabs } from "antd";
import { useState } from "react";
import { insightAnalysisApi } from "@/api/insight-analysis";
import { Panel } from "@/components/ui/panel";
import { arrayOf, numberOf, recordOf, requiredData } from "./analysis-common";

export default function CreditModelWorkspace() {
  const { message } = App.useApp();
  const [datasetText, setDatasetText] = useState(JSON.stringify({ name: "示例评分卡样本", labelColumn: "label", rows: [
    { age: 22, income: 3000, debt: 1200, label: 1 }, { age: 35, income: 9000, debt: 1800, label: 0 }, { age: 48, income: 15000, debt: 3000, label: 0 }, { age: 27, income: 4500, debt: 3600, label: 1 }, { age: 55, income: 22000, debt: 2500, label: 0 }, { age: 31, income: 6200, debt: 4100, label: 1 },
  ] }, null, 2));
  const [datasetId, setDatasetId] = useState<number>();
  const [features, setFeatures] = useState("age,income,debt");
  const [absText, setAbsText] = useState(JSON.stringify({ name: "示例 ABS", input: { poolBalance: 100000000, poolRate: 0.06, periods: 36, amortization: "amortizing", defaultRate: 0.02, prepaymentRate: 0.08, recoveryRate: 0.4, tranches: [{ name: "优先 A", balance: 80000000, rate: 0.035, seniority: 0 }, { name: "次级 B", balance: 15000000, rate: 0.06, seniority: 1 }, { name: "股权", balance: 5000000, rate: 0, seniority: 2 }] }, scenarios: [{ name: "压力", defaultRate: 0.06, prepaymentRate: 0.03, recoveryRate: 0.25 }] }, null, 2));
  const [busy, setBusy] = useState(false);
  const [scorecard, setScorecard] = useState<Record<string, unknown> | null>(null);
  const [absResult, setAbsResult] = useState<Record<string, unknown> | null>(null);

  const importDataset = async () => {
    setBusy(true);
    try { const result = requiredData(await insightAnalysisApi.importDataset({ body: JSON.parse(datasetText) })); setDatasetId(result.id); message.success(`已导入 ${result.rows} 行样本`); }
    catch (error) { message.error((error as Error).message || "样本导入失败"); }
    finally { setBusy(false); }
  };
  const train = async () => {
    if (!datasetId) { message.warning("请先导入样本"); return; }
    setBusy(true);
    try { const row = requiredData(await insightAnalysisApi.buildScorecard({ body: { datasetId, features: features.split(",").map((item) => item.trim()).filter(Boolean), bins: 5, l2: 1, baseScore: 600, baseOdds: 50, pdo: 20 } })); setScorecard(row.result); message.success("评分卡已生成"); }
    catch (error) { message.error((error as Error).message || "建模失败"); }
    finally { setBusy(false); }
  };
  const runAbs = async () => {
    setBusy(true);
    try { const row = requiredData(await insightAnalysisApi.runAbs({ body: JSON.parse(absText) })); setAbsResult(row.result); message.success("ABS 现金流已生成"); }
    catch (error) { message.error((error as Error).message || "ABS 运行失败"); }
    finally { setBusy(false); }
  };
  const metrics = recordOf(scorecard?.metrics);
  const base = recordOf(absResult?.base);
  const tranches = arrayOf<Record<string, unknown>>(base.tranches);

  return (
    <Tabs items={[
      { key: "scorecard", label: "评分卡建模", children: <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Panel title="建模样本" extra={<Space><Button onClick={() => void importDataset()} loading={busy}>导入样本</Button><Button type="primary" onClick={() => void train()} loading={busy}>训练评分卡</Button></Space>}>
          <Input value={features} onChange={(event) => setFeatures(event.target.value)} placeholder="特征列，逗号分隔" style={{ marginBottom: 12 }} />
          <Input.TextArea value={datasetText} onChange={(event) => setDatasetText(event.target.value)} autoSize={{ minRows: 12, maxRows: 24 }} spellCheck={false} />
        </Panel>
        {scorecard ? <Panel title="评分卡指标"><Space wrap size="large"><span>AUC <b>{numberOf(metrics.auc).toFixed(4)}</b></span><span>KS <b>{numberOf(metrics.ks).toFixed(4)}</b></span><span>Gini <b>{numberOf(metrics.gini).toFixed(4)}</b></span><span>PSI <b>{numberOf(metrics.psi).toFixed(4)}</b></span></Space><pre style={{ maxHeight: 420, overflow: "auto" }}>{JSON.stringify(scorecard, null, 2)}</pre></Panel> : null}
      </Space> },
      { key: "abs", label: "ABS 现金流", children: <Space direction="vertical" size={16} style={{ width: "100%" }}>
        <Panel title="交易与情景" extra={<Button type="primary" loading={busy} onClick={() => void runAbs()}>运行瀑布</Button>}><Input.TextArea value={absText} onChange={(event) => setAbsText(event.target.value)} autoSize={{ minRows: 16, maxRows: 28 }} spellCheck={false} /></Panel>
        {absResult ? <Panel title="分层结果"><Table rowKey={(row) => String(row.name)} size="small" dataSource={tranches} pagination={false} columns={[{ title: "分层", dataIndex: "name" }, { title: "WAL", dataIndex: "wal", render: (value: number) => numberOf(value).toFixed(3) }, { title: "收益率", dataIndex: "yield", render: (value: number) => `${(numberOf(value) * 100).toFixed(2)}%` }, { title: "损失", dataIndex: "loss", render: (value: number) => numberOf(value).toFixed(2) }]} /><pre style={{ maxHeight: 420, overflow: "auto" }}>{JSON.stringify(absResult, null, 2)}</pre></Panel> : null}
      </Space> },
    ]} />
  );
}
