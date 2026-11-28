"use client";

import { App, Button, Input, Select, Space, Table } from "antd";
import { useState } from "react";
import { insightAnalysisApi } from "@/api/insight-analysis";
import { Panel } from "@/components/ui/panel";
import { AiInterpretation, AnalysisWarnings, arrayOf, numberOf, recordOf, requiredData } from "./analysis-common";

type Kind = "assets" | "valuations" | "quotes" | "settlements";
const SAMPLES: Record<Kind, unknown> = {
  assets: { rows: [{ chainId: 1, contract: "0x0000000000000000000000000000000000000001", tokenId: "1", definitionUrl: "ipfs://example", status: "active", recoveryStatus: "normal", referencePrice: 1000000, maxPriceDeviation: 0.1, maxQuoteAge: 86400, maxLtv: 0.6 }] },
  valuations: { rows: [{ chainId: 1, contract: "0x0000000000000000000000000000000000000001", tokenId: "1", source: "manual-a", value: 1000000, currency: "USD", confidence: 0.8, valuedAt: "2026-11-27T00:00:00Z" }, { chainId: 1, contract: "0x0000000000000000000000000000000000000001", tokenId: "1", source: "manual-b", value: 1050000, currency: "USD", confidence: 0.6, valuedAt: "2026-11-27T00:00:00Z" }] },
  quotes: { rows: [{ chainId: 1, contract: "0x0000000000000000000000000000000000000001", tokenId: "1", source: "signed", price: 1020000, currency: "USD", timestamp: "2026-11-27T00:00:00Z", duration: 3600 }] },
  settlements: { rows: [{ chainId: 1, contract: "0x0000000000000000000000000000000000000001", tokenId: "1", txHash: "0xabc", type: "trade", buyer: "买家", seller: "卖家", price: 1010000, fee: 1000, settledAt: "2026-11-27T00:00:00Z", status: "settled" }] },
};

export default function RwaWorkspace() {
  const { message } = App.useApp();
  const [kind, setKind] = useState<Kind>("assets");
  const [payload, setPayload] = useState(JSON.stringify(SAMPLES.assets, null, 2));
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [rpcUrl, setRpcUrl] = useState("");
  const [chainId, setChainId] = useState(1);
  const [contractTo, setContractTo] = useState("");
  const [calldata, setCalldata] = useState("0x");
  const [readResult, setReadResult] = useState<Record<string, unknown> | null>(null);
  const importRows = async () => {
    setBusy(true);
    try {
      const parsed = JSON.parse(payload);
      if (kind === "assets") await insightAnalysisApi.importRwaAssets({ body: parsed });
      else if (kind === "valuations") await insightAnalysisApi.importRwaValuations({ body: parsed });
      else if (kind === "quotes") await insightAnalysisApi.importRwaQuotes({ body: parsed });
      else await insightAnalysisApi.importRwaSettlements({ body: parsed });
      message.success("RWA 数据已导入");
    } catch (error) { message.error((error as Error).message || "导入失败"); }
    finally { setBusy(false); }
  };
  const analyze = async () => {
    setBusy(true);
    try { const row = requiredData(await insightAnalysisApi.analyzeRwa({ body: {} })); setResult(row.result); message.success("RWA 分析已生成"); }
    catch (error) { message.error((error as Error).message || "分析失败"); }
    finally { setBusy(false); }
  };
  const readContract = async () => {
    setBusy(true);
    try { const row = requiredData(await insightAnalysisApi.readRwaContract({ body: { chainId, rpcUrl, to: contractTo, data: calldata } })); setReadResult(row); message.success("只读调用完成"); }
    catch (error) { message.error((error as Error).message || "只读调用失败"); }
    finally { setBusy(false); }
  };
  const valuations = arrayOf<Record<string, unknown>>(result?.valuations);
  const quotes = recordOf(result?.quotes);
  const settlements = recordOf(result?.settlements);
  return (
    <Space direction="vertical" size={16} style={{ width: "100%" }}>
      <Panel title="链上导出导入" extra={<Space><Button onClick={() => void importRows()} loading={busy}>导入</Button><Button type="primary" onClick={() => void analyze()} loading={busy}>生成分析</Button></Space>}>
        <Space wrap style={{ marginBottom: 12 }}><Select value={kind} onChange={(next) => { setKind(next); setPayload(JSON.stringify(SAMPLES[next], null, 2)); }} options={[{ value: "assets", label: "资产登记" }, { value: "valuations", label: "估值事实" }, { value: "quotes", label: "签名报价" }, { value: "settlements", label: "成交与结算" }]} /></Space>
        <Input.TextArea value={payload} onChange={(event) => setPayload(event.target.value)} autoSize={{ minRows: 12, maxRows: 22 }} spellCheck={false} />
      </Panel>
      <Panel title="链上单点只读查询" extra={<Button onClick={() => void readContract()} loading={busy}>eth_call</Button>}>
        <Space wrap style={{ marginBottom: 12 }}><Input type="number" min={1} value={chainId} onChange={(event) => setChainId(Number(event.target.value))} style={{ width: 120 }} placeholder="chainId" /><Input value={rpcUrl} onChange={(event) => setRpcUrl(event.target.value)} style={{ width: 360 }} placeholder="https:// 公共 RPC，禁止内网" /><Input value={contractTo} onChange={(event) => setContractTo(event.target.value)} style={{ width: 360 }} placeholder="0x 合约地址" /></Space>
        <Input.TextArea value={calldata} onChange={(event) => setCalldata(event.target.value)} autoSize={{ minRows: 2, maxRows: 4 }} spellCheck={false} placeholder="0x 编码后的 calldata" />
        <div className="muted text-12" style={{ marginTop: 8 }}>仅允许 eth_call；不连接钱包、不签名、不发交易、不扫描事件。</div>
        {readResult ? <pre style={{ marginTop: 12, maxHeight: 240, overflow: "auto" }}>{JSON.stringify(readResult, null, 2)}</pre> : null}
      </Panel>
      {result ? <><AnalysisWarnings result={result} /><AiInterpretation result={result} /><Panel title="估值与抵押摘要"><Space wrap size="large"><span>平均估值离散度 <b>{numberOf(result.averageDispersion).toFixed(4)}</b></span><span>最大陈旧度 <b>{numberOf(result.maxStalenessDays).toFixed(0)} 天</b></span><span>陈旧报价占比 <b>{(numberOf(quotes.count) ? numberOf(quotes.stale) / numberOf(quotes.count) * 100 : 0).toFixed(2)}%</b></span><span>平均 LTV <b>{(numberOf(settlements.averageLtv) * 100).toFixed(2)}%</b></span></Space></Panel><Panel title="估值画像"><Table rowKey={(row) => String(row.assetKey)} size="small" dataSource={valuations} pagination={false} columns={[{ title: "资产", dataIndex: "assetKey", ellipsis: true }, { title: "估值来源数", dataIndex: "sourceCount", width: 100 }, { title: "中位数", dataIndex: "median" }, { title: "置信加权中位数", dataIndex: "confidenceWeightedMedian" }, { title: "相对离散度", dataIndex: "relativeDispersion", render: (value: number) => `${(numberOf(value) * 100).toFixed(2)}%` }, { title: "陈旧天数", dataIndex: "stalenessDays", width: 100 }]} /></Panel><Panel title="结构化结果"><pre style={{ maxHeight: 480, overflow: "auto" }}>{JSON.stringify(result, null, 2)}</pre></Panel></> : null}
    </Space>
  );
}
