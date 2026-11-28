"use client";

import { ArrowLeftOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHero, TabStrip } from "@/components/ui/panel";
import CreditModelWorkspace from "../_components/credit-model-workspace";
import AgentWorkspace from "../_components/agent-workspace";
import { AnalysisHistory } from "../_components/analysis-common";

const TABS = [
  { key: "model", label: "评分卡与 ABS" },
  { key: "agent", label: "Agent 重能力" },
  { key: "history", label: "模型记录" },
];

export default function CreditModelPage() {
  const router = useRouter();
  const [tab, setTab] = useState("model");
  return (
    <>
      <PageHero title="信用建模与结构化融资" desc="平台内实现 WOE / IV、逻辑回归、KS / AUC / PSI、评分缩放与简化 ABS 瀑布；全量 scorecardpy / toad / AbsBox 由 Agent 技能承担。结果仅供内部风控与假设推演。" extra={<Button icon={<ArrowLeftOutlined aria-hidden />} onClick={() => router.push("/insight")}>返回工具总览</Button>} />
      <TabStrip items={TABS} value={tab} onChange={setTab} style={{ marginBottom: 16 }} />
      {tab === "model" ? <CreditModelWorkspace /> : tab === "agent" ? <AgentWorkspace /> : <AnalysisHistory kind="scorecard" />}
    </>
  );
}
