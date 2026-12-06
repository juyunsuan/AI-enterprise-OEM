"use client";

import { App, Button, Modal, Space, Table, Tag } from "antd";
import { useState } from "react";
import { accountingApi } from "@/api/accounting";
import { useOperationMutation } from "@/query/business";
import { presentMutationError } from "@/query/errors";
import { useAccountingOverview } from "@/query/accounting";
import { EmptyState, Notice, Panel, PanelTabs, StatCard, StatGrid } from "@/components/ui/panel";
import { amountText, type AccountingAiSuggestion, type AccountingVoucher } from "./accounting-common";
import { SubjectsPanel } from "./accounting-subjects";
import { LedgerPanel, VouchersPanel } from "./accounting-vouchers";
import { ClosingPanel, ReportsPanel } from "./accounting-reports";
import { AssetsPanel, BudgetPanel, CashPanel, SalaryPanel } from "./accounting-operations";
import { ArchivesPanel, AuditPanel, InvoicePanel } from "./accounting-records";

function OverviewPanel({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const { message } = App.useApp();
  const query = useAccountingOverview(accountSetId);
  const initMutation = useOperationMutation(accountingApi.initSubjects, ["accounting"]);
  const suggestMutation = useOperationMutation(accountingApi.aiSuggest, ["accounting"]);
  const [aiOpen, setAiOpen] = useState(false);
  const [aiResult, setAiResult] = useState<AccountingAiSuggestion | null>(null);
  const data = query.data;

  if (query.isError) return <Notice variant="error">{query.error.message}</Notice>;
  if (!data) return <EmptyState text="正在加载账套概览…" />;

  return (
    <Panel
      title="财务概览"
      titleBadge={`期间 ${data.period} · 报税仍走企享云申报链路`}
      extra={
        <Space>
          {canWrite && !data.initialized ? (
            <Button
              type="primary"
              loading={initMutation.isPending}
              onClick={async () => {
                try {
                  await initMutation.mutateAsync({ body: { accountSetId } });
                  message.success("已初始化科目与辅助核算");
                } catch (error) {
                  if (error instanceof Error) presentMutationError(error, (text) => message.error(text));
                }
              }}
            >
              初始化科目
            </Button>
          ) : null}
          <Button
            loading={suggestMutation.isPending}
            onClick={async () => {
              try {
                const result = await suggestMutation.mutateAsync({
                  body: { accountSetId, period: data.period },
                });
                setAiResult(result);
                setAiOpen(true);
              } catch (error) {
                if (error instanceof Error)
                  presentMutationError(error, (text) => message.error(text));
              }
            }}
          >
            AI 财务建议
          </Button>
        </Space>
      }
    >
      {!data.initialized ? (
        <Notice variant="warn">
          账套尚未初始化：先初始化科目与期初，再录入凭证；报表与预警会随凭证实时更新。
        </Notice>
      ) : null}
      <StatGrid>
        <StatCard label="资产" value={<span className="mono">{amountText(data.assets)}</span>} />
        <StatCard label="负债" value={<span className="mono">{amountText(data.liabilities)}</span>} />
        <StatCard label="本月收入" value={<span className="mono">{amountText(data.revenue)}</span>} />
        <StatCard label="本月利润" value={<span className="mono">{amountText(data.profit)}</span>} />
        <StatCard label="现金及银行存款" value={<span className="mono">{amountText(data.cashBalance)}</span>} />
        <StatCard label="未过账凭证" value={data.unpostedVouchers} />
        <StatCard label="期末" value={data.pendingClosing ? <Tag color="orange">待结账</Tag> : <Tag color="green">已结账</Tag>} />
      </StatGrid>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 14, marginTop: 14 }}>
        <div>
          <div style={{ fontWeight: 600, marginBottom: 8 }}>资金收支趋势</div>
          <div className="table-wrap">
            <Table
              rowKey="period"
              size="small"
              pagination={false}
              dataSource={data.cashTrend}
              columns={[
                { title: "期间", dataIndex: "period", width: 100 },
                { title: "收入", dataIndex: "income", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                { title: "支出", dataIndex: "expense", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              ]}
            />
          </div>
        </div>
        <div>
          <div style={{ fontWeight: 600, marginBottom: 8 }}>最近凭证</div>
          <div className="table-wrap">
            <Table<AccountingVoucher>
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={data.recentVouchers}
              locale={{ emptyText: <EmptyState text="暂无凭证" /> }}
              columns={[
                { title: "日期", dataIndex: "voucherDate", width: 100, render: (value: string) => <span className="mono text-12">{value}</span> },
                { title: "凭证号", width: 90, render: (_, row) => <span className="mono">{row.voucherWord}{row.voucherNo}</span> },
                { title: "摘要", dataIndex: "summary" },
                { title: "金额", dataIndex: "totalDebit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              ]}
            />
          </div>
        </div>
      </div>

      <Modal
        open={aiOpen}
        title={`AI 财务建议 · ${aiResult?.period || data.period}`}
        footer={<Button onClick={() => setAiOpen(false)}>关闭</Button>}
        onCancel={() => setAiOpen(false)}
      >
        {aiResult ? (
          <>
            <p className="text-13">{aiResult.summary}</p>
            <ul className="text-13" style={{ paddingLeft: 18, lineHeight: 2 }}>
              {aiResult.suggestions.map((item, index) => (
                <li key={`${index}-${item}`}>{item}</li>
              ))}
            </ul>
            <p className="text-12 muted">
              {aiResult.mode === "llm"
                ? "由统一模型通道生成，仅供财务判断参考。"
                : "当前未命中模型通道，展示规则式财务检查建议。"}
              建议不会自动过账；申报仍按企享云配置执行。
            </p>
          </>
        ) : null}
      </Modal>
    </Panel>
  );
}

export function AccountingWorkspace({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const [tab, setTab] = useState("overview");
  return (
    <PanelTabs
      value={tab}
      onChange={setTab}
      style={{ flexWrap: "wrap" }}
      items={[
        { key: "overview", label: "财务概览", children: <OverviewPanel accountSetId={accountSetId} canWrite={canWrite} /> },
        { key: "subjects", label: "科目与期初", children: <SubjectsPanel accountSetId={accountSetId} canWrite={canWrite} /> },
        { key: "vouchers", label: "凭证", children: <VouchersPanel accountSetId={accountSetId} canWrite={canWrite} /> },
        { key: "ledger", label: "账簿", children: <LedgerPanel accountSetId={accountSetId} /> },
        { key: "reports", label: "报表", children: <ReportsPanel accountSetId={accountSetId} /> },
        { key: "closing", label: "期末", children: <ClosingPanel accountSetId={accountSetId} canWrite={canWrite} /> },
        { key: "cash", label: "出纳", children: <CashPanel accountSetId={accountSetId} canWrite={canWrite} /> },
        { key: "assets", label: "资产", children: <AssetsPanel accountSetId={accountSetId} canWrite={canWrite} /> },
        { key: "salary", label: "工资", children: <SalaryPanel accountSetId={accountSetId} canWrite={canWrite} /> },
        { key: "budget", label: "预算", children: <BudgetPanel accountSetId={accountSetId} canWrite={canWrite} /> },
        { key: "archives", label: "档案", children: <ArchivesPanel accountSetId={accountSetId} canWrite={canWrite} /> },
        { key: "invoices", label: "发票台账", children: <InvoicePanel accountSetId={accountSetId} canWrite={canWrite} /> },
        { key: "audit", label: "审计", children: <AuditPanel accountSetId={accountSetId} /> },
      ]}
    />
  );
}