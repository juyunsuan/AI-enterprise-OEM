"use client";

import { ArrowLeftOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHero, TabStrip } from "@/components/ui/panel";
import AssetDataConsole from "../_components/asset-data-console";
import PortfolioWorkspace from "../_components/portfolio-workspace";
import AgentWorkspace from "../_components/agent-workspace";
import { AnalysisHistory } from "../_components/analysis-common";

const TABS = [
  { key: "data", label: "持仓与数据" },
  { key: "risk", label: "风险诊断" },
  { key: "optimize", label: "优化建议" },
  { key: "backtest", label: "策略回测" },
  { key: "agent", label: "Agent 重能力" },
  { key: "history", label: "分析记录" },
];

export default function PortfolioPage() {
  const router = useRouter();
  const [tab, setTab] = useState("data");
  return (
    <>
      <PageHero title="组合与策略分析" desc="导入持仓快照与基准，计算收益、回撤、相关性、风险贡献与集中度，运行六类优化器和规则策略回测；全量 Riskfolio / qlib 由 Agent 在用户环境执行。" extra={<Button icon={<ArrowLeftOutlined aria-hidden />} onClick={() => router.push("/insight")}>返回工具总览</Button>} />
      <TabStrip items={TABS} value={tab} onChange={setTab} style={{ marginBottom: 16 }} />
      {tab === "data" ? <AssetDataConsole kinds={["quotes"]} /> : tab === "agent" ? <AgentWorkspace /> : tab === "history" ? <AnalysisHistory kind={tab} /> : <PortfolioWorkspace mode={tab as "risk" | "optimize" | "backtest"} />}
    </>
  );
}
