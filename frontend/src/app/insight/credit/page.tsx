"use client";

import { ArrowLeftOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHero, TabStrip } from "@/components/ui/panel";
import AssetDataConsole from "../_components/asset-data-console";
import CreditWorkspace from "../_components/credit-workspace";
import AgentWorkspace from "../_components/agent-workspace";
import { AnalysisHistory } from "../_components/analysis-common";

const TABS = [
  { key: "data", label: "贷款台账" },
  { key: "analysis", label: "组合画像与风险" },
  { key: "agent", label: "Agent 重能力" },
  { key: "history", label: "分析记录" },
];

export default function CreditPage() {
  const router = useRouter();
  const [tab, setTab] = useState("data");
  return (
    <>
      <PageHero title="信贷组合分析" desc="导入多期贷款快照，计算组合画像、DPD / Stage 分层、集中度、LGD / ECL 专家法试算与迁徙矩阵；交易对手默认脱敏，不输出授信结论。" extra={<Button icon={<ArrowLeftOutlined aria-hidden />} onClick={() => router.push("/insight")}>返回工具总览</Button>} />
      <TabStrip items={TABS} value={tab} onChange={setTab} style={{ marginBottom: 16 }} />
      {tab === "data" ? <AssetDataConsole kinds={["credit-loans"]} showInstruments={false} /> : tab === "analysis" ? <CreditWorkspace /> : tab === "agent" ? <AgentWorkspace /> : <AnalysisHistory kind="credit" />}
    </>
  );
}
