"use client";

import { ArrowLeftOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHero, TabStrip } from "@/components/ui/panel";
import AssetDataConsole from "../_components/asset-data-console";
import AssetResearchWorkspace from "../_components/asset-research-workspace";
import AgentWorkspace from "../_components/agent-workspace";
import { AnalysisHistory } from "../_components/analysis-common";

const TABS = [
  { key: "data", label: "资产数据" },
  { key: "research", label: "行情估值与 AI 研判" },
  { key: "agent", label: "Agent 重能力" },
  { key: "history", label: "分析记录" },
];

export default function AssetResearchPage() {
  const router = useRouter();
  const [tab, setTab] = useState("data");
  return (
    <>
      <PageHero title="资产研究分析" desc="导入资产主数据、日行情、多源估值与新闻公告，计算行情、技术指标、估值质量与事件情绪；AI 只解释已算出的指标，不输出目标价与买卖评级。" extra={<Button icon={<ArrowLeftOutlined aria-hidden />} onClick={() => router.push("/insight")}>返回工具总览</Button>} />
      <TabStrip items={TABS} value={tab} onChange={setTab} style={{ marginBottom: 16 }} />
      {tab === "data" ? <AssetDataConsole kinds={["quotes", "valuations", "news"]} /> : tab === "research" ? <AssetResearchWorkspace /> : tab === "agent" ? <AgentWorkspace /> : <AnalysisHistory kind="research" />}
    </>
  );
}
