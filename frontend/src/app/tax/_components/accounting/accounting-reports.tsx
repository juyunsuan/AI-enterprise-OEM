"use client";

import { App, Button, Select, Space, Table, Tag } from "antd";
import { useState } from "react";
import { accountingApi } from "@/api/accounting";
import { useOperationMutation } from "@/query/business";
import { presentMutationError } from "@/query/errors";
import {
  accountingPeriod,
  useAccountingClosingPreview,
  useAccountingProfile,
  useAccountingReport,
  type AccountingReportType,
} from "@/query/accounting";
import { EmptyState, Notice, Panel, StatCard, StatGrid } from "@/components/ui/panel";
import {
  REPORT_LABELS,
  amountText,
  exportCsv,
  periodOptions,
  type AccountingReport,
} from "./accounting-common";

export function ReportsPanel({ accountSetId }: { accountSetId: number }) {
  const [type, setType] = useState<AccountingReportType>("balance-sheet");
  const [period, setPeriod] = useState(accountingPeriod());
  const [scope, setScope] = useState<"MONTH" | "YEAR">("MONTH");
  const query = useAccountingReport(accountSetId, { type, period, scope });
  const report = query.data;

  const download = () => {
    if (!report) return;
    exportCsv(
      `${report.title}_${period}.csv`,
      report.columns.map((column) => column.label),
      report.rows.map((row) => report.columns.map((column) => row[column.key] ?? "")),
    );
  };

  return (
    <Panel
      title="财务报表"
      titleBadge="由账套已过账凭证实时计算；报税仍走企享云申报链路"
      extra={<Button onClick={download} disabled={!report}>导出 CSV</Button>}
    >
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <Select
          style={{ width: 160 }}
          value={type}
          onChange={(value) => setType(value as AccountingReportType)}
          options={Object.entries(REPORT_LABELS).map(([value, label]) => ({ value, label }))}
        />
        <Select style={{ width: 130 }} value={period} onChange={setPeriod} options={periodOptions()} />
        <Select
          style={{ width: 130 }}
          value={scope}
          onChange={(value) => setScope(value as "MONTH" | "YEAR")}
          options={[
            { value: "MONTH", label: "本期" },
            { value: "YEAR", label: "本年累计" },
          ]}
        />
      </div>
      {query.isError ? <Notice variant="error">{query.error.message}</Notice> : null}
      {report ? (
        <>
          <ReportTable report={report} />
          <p className="text-12 muted" style={{ marginTop: 8 }}>{report.note}</p>
        </>
      ) : (
        <EmptyState text={query.isPending ? "正在计算报表…" : "暂无可展示的报表数据"} />
      )}
    </Panel>
  );
}

function ReportTable({ report }: { report: AccountingReport }) {
  return (
    <div className="table-wrap">
      <Table
        rowKey={(_, index) => String(index)}
        size="small"
        pagination={false}
        dataSource={report.rows}
        locale={{ emptyText: <EmptyState text="本期暂无数据" /> }}
        columns={report.columns.map((column) => ({
          title: column.label,
          dataIndex: column.key,
          align: column.align === "right" ? "right" : undefined,
          render: (value: string | number) =>
            column.align === "right" ? <span className="mono">{amountText(value)}</span> : value,
        }))}
      />
    </div>
  );
}

export function ClosingPanel({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const { message } = App.useApp();
  const [period, setPeriod] = useState(accountingPeriod());
  const previewQuery = useAccountingClosingPreview(accountSetId, period);
  const profileQuery = useAccountingProfile(accountSetId);
  const closeMutation = useOperationMutation(accountingApi.closePeriod, ["accounting"]);
  const uncloseMutation = useOperationMutation(accountingApi.unclosePeriod, ["accounting"]);
  const preview = previewQuery.data;
  const closed = Boolean(profileQuery.data?.lockedPeriod && profileQuery.data.lockedPeriod >= period);

  const run = async (task: () => Promise<unknown>, text: string) => {
    try {
      await task();
      message.success(text);
      await previewQuery.refetch();
      await profileQuery.refetch();
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (value) => message.error(value));
    }
  };

  return (
    <Panel
      title="期末结转与结账"
      titleBadge="结账只锁定账务期间，不改变企享云报税配置"
      extra={
        canWrite ? (
          <Space>
            {closed ? (
              <Button
                danger
                loading={uncloseMutation.isPending}
                onClick={() =>
                  run(
                    () => uncloseMutation.mutateAsync({ body: { accountSetId, period } }),
                    "已反结账并生成反结转凭证",
                  )
                }
              >
                反结账
              </Button>
            ) : (
              <Button
                type="primary"
                loading={closeMutation.isPending}
                disabled={!preview?.closable}
                onClick={() =>
                  run(
                    () => closeMutation.mutateAsync({ body: { accountSetId, period } }),
                    "已结转损益并结账",
                  )
                }
              >
                结转并结账
              </Button>
            )}
          </Space>
        ) : null
      }
    >
      <div style={{ display: "flex", gap: 10, alignItems: "center", marginBottom: 12 }}>
        <span className="text-12 muted">结账期间</span>
        <Select style={{ width: 130 }} value={period} onChange={setPeriod} options={periodOptions()} />
      </div>
      {previewQuery.isError ? <Notice variant="error">{previewQuery.error.message}</Notice> : null}
      {preview ? (
        <>
          <StatGrid>
            <StatCard label="本期收入" value={<span className="mono">{amountText(preview.revenue)}</span>} />
            <StatCard label="本期费用" value={<span className="mono">{amountText(preview.expense)}</span>} />
            <StatCard label="本期利润" value={<span className="mono">{amountText(preview.profit)}</span>} />
            <StatCard label="未过账凭证" value={preview.unposted} />
          </StatGrid>
          {preview.blockers.length ? (
            <Notice variant="warn">{preview.blockers.join("；")}</Notice>
          ) : (
            <Notice variant="success">本期可结账：损益将结转到「本年利润」，结账后期间锁定。</Notice>
          )}
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <Table
              rowKey="subjectCode"
              size="small"
              pagination={false}
              dataSource={preview.lines}
              locale={{ emptyText: <EmptyState text="本期没有需要结转的损益科目" /> }}
              columns={[
                { title: "科目", dataIndex: "subjectCode", width: 110, render: (value: string) => <span className="mono">{value}</span> },
                { title: "名称", dataIndex: "subjectName" },
                {
                  title: "方向",
                  dataIndex: "direction",
                  width: 80,
                  render: (value: string) => <Tag>{value === "DEBIT" ? "借" : "贷"}</Tag>,
                },
                {
                  title: "结转金额",
                  dataIndex: "amount",
                  align: "right",
                  render: (value: string) => <span className="mono">{amountText(value)}</span>,
                },
              ]}
            />
          </div>
        </>
      ) : null}
    </Panel>
  );
}