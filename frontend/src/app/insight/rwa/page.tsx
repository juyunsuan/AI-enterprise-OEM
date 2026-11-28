"use client";

import { ArrowLeftOutlined } from "@ant-design/icons";
import { Button } from "antd";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PageHero, TabStrip } from "@/components/ui/panel";
import RwaWorkspace from "../_components/rwa-workspace";
import AgentWorkspace from "../_components/agent-workspace";
import { AnalysisHistory } from "../_components/analysis-common";

const TABS = [
  { key: "analysis", label: "登记估值与结算" },
  { key: "agent", label: "Agent 数据导出" },
  { key: "history", label: "分析记录" },
];

export default function RwaPage() {
  const router = useRouter();
  const [tab, setTab] = useState("analysis");
  return (
    <>
      <PageHero title="链上资产（RWA）分析" desc="导入链上资产登记、多源估值、签名报价与结算导出，分析估值离散度、时效、偏离、抵押覆盖率与恢复状态；只读观察，不连钱包、不发交易、不做全量事件索引。" extra={<Button icon={<ArrowLeftOutlined aria-hidden />} onClick={() => router.push("/insight")}>返回工具总览</Button>} />
      <TabStrip items={TABS} value={tab} onChange={setTab} style={{ marginBottom: 16 }} />
      {tab === "analysis" ? <RwaWorkspace /> : tab === "agent" ? <AgentWorkspace /> : <AnalysisHistory kind="rwa" />}
    </>
  );
}
