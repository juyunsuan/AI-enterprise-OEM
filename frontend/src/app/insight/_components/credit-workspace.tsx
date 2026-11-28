"use client";

import { App, Button, Select, Space, Table } from "antd";
import { useCallback, useEffect, useState } from "react";
import { insightAssetApi, type CreditSnapshotRow } from "@/api/insight-asset";
import { insightAnalysisApi } from "@/api/insight-analysis";
import { Panel, StatCard, StatGrid } from "@/components/ui/panel";
import { AiInterpretation, AnalysisWarnings, arrayOf, compact, numberOf, percent, recordOf, requiredData } from "./analysis-common";

export default function CreditWorkspace() {
  const { message } = App.useApp();
  const [snapshots, setSnapshots] = useState<CreditSnapshotRow[]>([]);
  const [snapshotId, setSnapshotId] = useState<number>();
  const [previousId, setPreviousId] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const load = useCallback(async () => {
    const rows = (await insightAssetApi.creditSnapshots()) ?? [];
    setSnapshots(rows);
    setSnapshotId((current) => current ?? rows[0]?.id);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async () => {
    if (!snapshotId) { message.warning("请先导入并选择信贷快照"); return; }
    setBusy(true);
    try { const row = requiredData(await insightAnalysisApi.credit({ body: { snapshotId, previousSnapshotId: previousId } })); setResult(row.result); message.success("信贷组合分析已生成"); }
    catch (error) { message.error((error as Error).message || "分析失败"); }
    finally { setBusy(false); }
  };
  const profile = recordOf(result?.profile);
  const concentration = recordOf(result?.concentration);
  const distributions = recordOf(result?.distributions);
  const industry = arrayOf<Record<string, unknown>>(distributions.industry);
  const lgd = recordOf(result?.lgdEcl);

  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Panel title="信贷组合画像" extra={<Button type="primary" loading={busy} onClick={() => void run()}>生成风险报告</Button>}>
        <Space wrap>
          <Select style={{ minWidth: 260 }} placeholder="当前快照" value={snapshotId} onChange={setSnapshotId} options={snapshots.map((item) => ({ value: item.id, label: `${item.name} · ${item.asOfDate}` }))} />
          <Select allowClear style={{ minWidth: 260 }} placeholder="上期快照（可选）" value={previousId} onChange={setPreviousId} options={snapshots.map((item) => ({ value: item.id, label: `${item.name} · ${item.asOfDate}` }))} />
        </Space>
      </Panel>
      {result ? <>
        <AnalysisWarnings result={result} />
        <AiInterpretation result={result} />
        <StatGrid>
          <StatCard label="总余额" value={compact(profile.totalBalance)} />
          <StatCard label="贷款笔数" value={String(profile.loanCount ?? "—")} />
          <StatCard label="加权平均利率" value={percent(profile.weightedAverageInterestRate)} />
          <StatCard label="不良率" value={percent(profile.nonPerformingRate)} />
          <StatCard label="HHI" value={numberOf(concentration.hhi).toFixed(4)} />
          <StatCard label="ECL 试算" value={compact(lgd.totalEcl)} />
        </StatGrid>
        <Panel title="行业暴露"><Table rowKey={(row) => String(row.name)} size="small" dataSource={industry} pagination={false} columns={[{ title: "行业", dataIndex: "name" }, { title: "余额", dataIndex: "value", render: compact }, { title: "占比", dataIndex: "share", render: (value: number) => percent(value) }]} /></Panel>
        <Panel title="LGD / ECL"><p>方法：{String(lgd.method ?? "")}</p><p>加权 LGD：{percent(lgd.weightedLgd)}</p><p>交易对手名称已脱敏；结果仅供内部风控参考。</p></Panel>
        <Panel title="原始结构化结果"><pre style={{ maxHeight: 480, overflow: "auto" }}>{JSON.stringify(result, null, 2)}</pre></Panel>
      </> : null}
    </Space>
  );
}
