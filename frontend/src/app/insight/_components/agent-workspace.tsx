"use client";

import { App, Button, Input, Select, Space, Table, Tag } from "antd";
import { useCallback, useEffect, useState } from "react";
import { insightAnalysisApi } from "@/api/insight-analysis";
import { Panel } from "@/components/ui/panel";
import { requiredData } from "./analysis-common";

type Skill = { slug: string; version: string; zipFile: string; title: string; dependencies: string[] };
type Tool = { name: string; description: string; readOnly: boolean };
type Run = { id: number; tool: string; skillSlug: string; status: string; error: string; createdAt: string };

export default function AgentWorkspace() {
  const { message } = App.useApp();
  const [skills, setSkills] = useState<Skill[]>([]);
  const [tools, setTools] = useState<Tool[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [skillSlug, setSkillSlug] = useState<string>();
  const [tool, setTool] = useState("portfolio");
  const [input, setInput] = useState(JSON.stringify({ returns: [[0.01, -0.02], [0.02, 0.01]], constraints: { longOnly: true } }, null, 2));
  const [bundle, setBundle] = useState<Record<string, unknown> | null>(null);
  const [result, setResult] = useState("{}");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const [skillRows, runRows, toolRows] = await Promise.all([insightAnalysisApi.skills(), insightAnalysisApi.runs(), insightAnalysisApi.tools()]);
    const safeSkills = skillRows ?? [];
    setSkills(safeSkills);
    setRuns(runRows ?? []);
    setTools(toolRows ?? []);
    setSkillSlug((current) => current ?? safeSkills[0]?.slug);
  }, []);
  useEffect(() => { void load(); }, [load]);
  const create = async () => {
    if (!skillSlug) return;
    setBusy(true);
    try { const row = requiredData(await insightAnalysisApi.createRun({ body: { tool, skillSlug, input: JSON.parse(input) } })); setBundle(row.bundle); message.success("作业包已生成，请下载后放入 Agent 工作区"); await load(); }
    catch (error) { message.error((error as Error).message || "创建失败"); }
    finally { setBusy(false); }
  };
  const download = () => {
    if (!bundle) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `insight-agent-${String(bundle.runId)}.json`; anchor.click(); URL.revokeObjectURL(url);
  };
  const importResult = async (runId: number) => {
    try { await insightAnalysisApi.importResult({ body: { runId, result: JSON.parse(result), usage: { reported: false } } }); message.success("结果已导入"); await load(); }
    catch (error) { message.error((error as Error).message || "导入失败"); }
  };
  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Panel title="Agent 重能力作业" extra={<Button type="primary" loading={busy} onClick={() => void create()}>生成作业包</Button>}>
        <Space wrap style={{ marginBottom: 12 }}><Select style={{ width: 220 }} value={tool} onChange={setTool} options={["research", "portfolio", "credit", "credit-model", "rwa"].map((value) => ({ value, label: value }))} /><Select style={{ width: 320 }} value={skillSlug} onChange={setSkillSlug} options={skills.map((skill) => ({ value: skill.slug, label: `${skill.title} v${skill.version}` }))} /><Button onClick={() => { const skill = skills.find((item) => item.slug === skillSlug); if (skill) window.open(`/downloads/${skill.zipFile}`, "_blank", "noopener,noreferrer"); }}>下载技能包</Button></Space>
        <Input.TextArea value={input} onChange={(event) => setInput(event.target.value)} autoSize={{ minRows: 10, maxRows: 20 }} spellCheck={false} />
        <div className="muted text-12" style={{ marginTop: 8 }}>脚本只在用户环境执行；本地算力、自有渠道或 WorkBuddy 云账号由用户承担，平台不代跑 Python。</div>
      </Panel>
      {bundle ? <Panel title="作业包" extra={<Button onClick={download}>下载 JSON 作业包</Button>}><pre style={{ maxHeight: 420, overflow: "auto" }}>{JSON.stringify(bundle, null, 2)}</pre></Panel> : null}
      <Panel title="Agent 只读工具"><Table<Tool> rowKey="name" size="small" dataSource={tools} pagination={false} columns={[{ title: "工具", dataIndex: "name" }, { title: "说明", dataIndex: "description" }, { title: "权限", dataIndex: "readOnly", width: 100, render: (value: boolean) => <Tag color={value ? "green" : "orange"}>{value ? "只读" : "可写"}</Tag> }]} /></Panel>
      <Panel title="运行台账"><Table<Run> rowKey="id" size="small" dataSource={runs} pagination={{ pageSize: 10 }} columns={[{ title: "技能", dataIndex: "skillSlug" }, { title: "工具", dataIndex: "tool", width: 120 }, { title: "状态", dataIndex: "status", width: 100, render: (value: string) => <Tag color={value === "succeeded" ? "green" : value === "failed" ? "red" : "orange"}>{value}</Tag> }, { title: "时间", dataIndex: "createdAt", width: 180, render: (value: string) => new Date(value).toLocaleString() }, { title: "操作", width: 260, render: (_value, row) => <Space><Input.TextArea value={result} onChange={(event) => setResult(event.target.value)} autoSize={{ minRows: 1, maxRows: 3 }} style={{ width: 140 }} placeholder="result JSON" /><Button size="small" onClick={() => void importResult(row.id)}>导入结果</Button></Space> }]} /></Panel>
    </Space>
  );
}
