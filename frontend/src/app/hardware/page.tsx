"use client";

import { useEffect, useState } from "react";
import { PageHero } from "@/components/ui/panel";
import { HardwareApiTab } from "./_components/api-tab";
import { HardwareDevicesTab } from "./_components/devices-tab";
import { HardwareMcpTab } from "./_components/mcp-tab";
import { HardwarePlazaTab } from "./_components/plaza-tab";

/**
 * 智能硬件（「工作台」栏目 · 一个菜单四个页签）：
 * 硬件广场 / 添加硬件 / 硬件MCP / 硬件API 收在同一页，深链用 ?tab= 保留；
 * 旧的 /hardware/devices|mcp|api 地址由子目录页重定向过来。
 */
const TAB_KEYS = ["plaza", "devices", "mcp", "api"] as const;

const TABS = [
  { key: "plaza", label: "硬件广场" },
  { key: "devices", label: "添加硬件" },
  { key: "mcp", label: "硬件MCP" },
  { key: "api", label: "硬件API" },
];

const TAB_DESC: Record<string, string> = {
  plaza:
    "浏览平台支持的硬件型号，下载配套开发包（SDK / 固件），烧录后到「添加硬件」生成设备令牌接入。型号默认工具与本人自建工具在「硬件MCP / 硬件API」按型号查看。",
  devices:
    "管理本人接入的设备：新增设备生成专属令牌（hw_ 前缀，仅本人可见可用），烧录固件后上报心跳即可在线。令牌只走设备通道，不能调用任何业务接口。",
  mcp: "智能硬件独立 MCP 服务端 /api/v1/hardware/mcp，与平台 MCP 完全分开：tools/list 只返回本人可见的硬件工具。复用「开发者 → API Key」的 ek_ Key 鉴权，写动作受工具授权闸约束。",
  api: "硬件对外 REST 通道 /api/v1/hardware，复用「开发者 → API Key」的 ek_ Key 鉴权，与平台业务接口完全分开。按型号查看 API 工具、参数与示例，并可站内试调。",
};

export default function HardwarePage() {
  const [tab, setTab] = useState<string>("plaza");
  useEffect(() => {
    const wantedTab = new URLSearchParams(window.location.search).get("tab") || "";
    if ((TAB_KEYS as readonly string[]).includes(wantedTab)) setTab(wantedTab);
  }, []);

  return (
    <>
      <PageHero
        title="智能硬件"
        desc={TAB_DESC[tab]}
        tabs={TABS}
        activeTab={tab}
        onTabChange={setTab}
      />

      {tab === "plaza" ? <HardwarePlazaTab /> : null}
      {tab === "devices" ? <HardwareDevicesTab /> : null}
      {tab === "mcp" ? <HardwareMcpTab /> : null}
      {tab === "api" ? <HardwareApiTab /> : null}
    </>
  );
}
