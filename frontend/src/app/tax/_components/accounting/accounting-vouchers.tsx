"use client";

import { App, Button, Input, Modal, Popconfirm, Select, Space, Table, Tag } from "antd";
import type { TableProps } from "antd";
import { useState } from "react";
import { accountingApi } from "@/api/accounting";
import { useOperationMutation } from "@/query/business";
import { presentMutationError } from "@/query/errors";
import {
  useAccountingAuxItems,
  useAccountingGeneralLedger,
  useAccountingSubjects,
  useAccountingSubsidiaryLedger,
  useAccountingTrialBalance,
  useAccountingVoucherSummary,
  useAccountingVouchers,
  accountingPeriod,
} from "@/query/accounting";
import { EmptyState, Notice, Panel, PillTabs } from "@/components/ui/panel";
import {
  STATUS_LABELS,
  amountText,
  periodOptions,
  type AccountingVoucher,
} from "./accounting-common";
import { VoucherEditor } from "./accounting-voucher-editor";

const SOURCE_LABELS: Record<string, string> = {
  MANUAL: "手工",
  IMPORT: "导入",
  INVOICE: "发票",
  PAYROLL: "工资",
  ASSET: "折旧",
  CLOSING: "结转",
  TRANSFER: "转账",
  ERP: "ERP",
};

export function VouchersPanel({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const { message } = App.useApp();
  const [period, setPeriod] = useState(accountingPeriod());
  const [status, setStatus] = useState("");
  const [keyword, setKeyword] = useState("");
  const [page, setPage] = useState(1);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<AccountingVoucher | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const query = useAccountingVouchers(accountSetId, {
    period: period || undefined,
    status: status || undefined,
    keyword: keyword || undefined,
    page,
    pageSize: 20,
  });
  const subjectsQuery = useAccountingSubjects(accountSetId);
  const auxQuery = useAccountingAuxItems(accountSetId);
  const subjects = subjectsQuery.data ?? [];
  const auxItems = auxQuery.data ?? [];
  const rows = query.data?.list ?? [];

  const removeMutation = useOperationMutation(accountingApi.removeVoucher, ["accounting"]);
  const postMutation = useOperationMutation(accountingApi.postVoucher, ["accounting"]);
  const unpostMutation = useOperationMutation(accountingApi.unpostVoucher, ["accounting"]);
  const importMutation = useOperationMutation(accountingApi.importVouchers, ["accounting"]);

  const run = async (task: () => Promise<unknown>, text: string) => {
    try {
      await task();
      message.success(text);
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (value) => message.error(value));
    }
  };

  const doImport = async () => {
    const lines = importText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const groups = new Map<string, { voucherDate: string; voucherWord: string; summary: string; entries: { subjectCode: string; debit: number; credit: number; summary: string }[] }>();
    const errors: string[] = [];
    lines.forEach((line, index) => {
      const cells = line.split(",").map((cell) => cell.trim());
      if (cells.length < 7) {
        errors.push(`第 ${index + 1} 行：至少需要 7 列（凭证组,日期,凭证字,摘要,科目编码,借方,贷方）`);
        return;
      }
      const [group, date, word, lineSummary, subjectCode, debit, credit] = cells;
      if (!group || !date || !subjectCode) {
        errors.push(`第 ${index + 1} 行：凭证组、日期、科目编码必填`);
        return;
      }
      const item = groups.get(group) || {
        voucherDate: date,
        voucherWord: word || "记",
        summary: lineSummary || "导入凭证",
        entries: [],
      };
      item.entries.push({
        subjectCode,
        debit: Number(debit) || 0,
        credit: Number(credit) || 0,
        summary: lineSummary || "",
      });
      groups.set(group, item);
    });
    if (errors.length) {
      message.error(errors.slice(0, 3).join("；"));
      return;
    }
    await run(async () => {
      const result = await importMutation.mutateAsync({
        body: { accountSetId, rows: [...groups.values()] },
      });
      if (result?.errors?.length) message.warning(result.errors.slice(0, 3).join("；"));
    }, `已导入 ${groups.size} 张凭证`);
    setImportOpen(false);
    setImportText("");
  };

  const columns: TableProps<AccountingVoucher>["columns"] = [
    {
      title: "日期",
      dataIndex: "voucherDate",
      width: 110,
      render: (value: string) => <span className="mono text-12">{value}</span>,
    },
    {
      title: "凭证号",
      width: 100,
      render: (_, row) => <span className="mono">{row.voucherWord}{row.voucherNo}</span>,
    },
    { title: "摘要", dataIndex: "summary", render: (value: string) => value || "—" },
    {
      title: "借方",
      dataIndex: "totalDebit",
      width: 120,
      align: "right",
      render: (value: string) => <span className="mono">{amountText(value)}</span>,
    },
    {
      title: "贷方",
      dataIndex: "totalCredit",
      width: 120,
      align: "right",
      render: (value: string) => <span className="mono">{amountText(value)}</span>,
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 90,
      render: (value: string) => (
        <Tag color={value === "POSTED" ? "green" : "orange"}>{STATUS_LABELS[value] || value}</Tag>
      ),
    },
    {
      title: "来源",
      dataIndex: "source",
      width: 90,
      render: (value: string) => SOURCE_LABELS[value] || value,
    },
    {
      title: "操作",
      width: 240,
      render: (_, row) => (
        <Space size={6} wrap>
          <Button size="small" onClick={() => { setEditing(row); setEditorOpen(true); }}>查看</Button>
          {canWrite && row.status === "DRAFT" ? (
            <>
              <Button size="small" onClick={() => { setEditing(row); setEditorOpen(true); }}>编辑</Button>
              <Button size="small" onClick={() => run(() => postMutation.mutateAsync({ body: { accountSetId, id: row.id } }), "凭证已过账")}>过账</Button>
              <Popconfirm title="删除该凭证？" onConfirm={() => run(() => removeMutation.mutateAsync({ body: { accountSetId, id: row.id } }), "凭证已删除")}>
                <Button size="small" danger>删除</Button>
              </Popconfirm>
            </>
          ) : null}
          {canWrite && row.status === "POSTED" ? (
            <Button size="small" onClick={() => run(() => unpostMutation.mutateAsync({ body: { accountSetId, id: row.id } }), "凭证已反过账")}>反过账</Button>
          ) : null}
        </Space>
      ),
    },
  ];

  return (
    <Panel
      title="记账凭证"
      titleBadge={`共 ${query.data?.total ?? 0} 张`}
      extra={
        canWrite ? (
          <Space>
            <Button onClick={() => setImportOpen(true)}>导入</Button>
            <Button type="primary" onClick={() => { setEditing(null); setEditorOpen(true); }}>＋ 新增凭证</Button>
          </Space>
        ) : null
      }
    >
      {query.isError ? <Notice variant="error">{query.error.message}</Notice> : null}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <Select
          style={{ width: 130 }}
          value={period}
          onChange={(value) => { setPeriod(value); setPage(1); }}
          options={[{ value: "", label: "全部期间" }, ...periodOptions()]}
        />
        <Select
          style={{ width: 130 }}
          value={status}
          onChange={(value) => { setStatus(value); setPage(1); }}
          options={[
            { value: "", label: "全部状态" },
            { value: "DRAFT", label: "草稿" },
            { value: "POSTED", label: "已过账" },
          ]}
        />
        <Input
          style={{ width: 220 }}
          value={keyword}
          onChange={(event) => { setKeyword(event.target.value); setPage(1); }}
          placeholder="搜索摘要 / 凭证字"
          allowClear
        />
      </div>
      <div className="table-wrap">
        <Table<AccountingVoucher>
          rowKey="id"
          size="small"
          loading={query.isPending}
          dataSource={rows}
          columns={columns}
          pagination={{
            current: page,
            pageSize: 20,
            total: query.data?.total ?? 0,
            showSizeChanger: false,
            onChange: setPage,
          }}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: <EmptyState text="暂无凭证：新增或导入凭证后在此查看" /> }}
        />
      </div>

      <VoucherEditor
        open={editorOpen}
        accountSetId={accountSetId}
        subjects={subjects}
        auxItems={auxItems}
        initial={editing}
        onClose={() => setEditorOpen(false)}
        onSaved={() => { setEditing(null); void query.refetch(); }}
      />

      <Modal
        open={importOpen}
        title="导入凭证"
        width={720}
        onCancel={() => setImportOpen(false)}
        footer={
          <Space>
            <Button onClick={() => setImportOpen(false)}>取消</Button>
            <Button type="primary" loading={importMutation.isPending} onClick={doImport}>开始导入</Button>
          </Space>
        }
      >
        <p className="text-12 muted">
          CSV 每行一条分录，逗号分隔 7 列：凭证组,日期,凭证字,摘要,科目编码,借方,贷方。
          同一「凭证组」的多行合并为一张凭证；导入后直接过账。
        </p>
        <Input.TextArea
          rows={12}
          value={importText}
          onChange={(event) => setImportText(event.target.value)}
          placeholder={"1,2026-12-01,记,报销办公费,6602,500,0\n1,2026-12-01,记,报销办公费,1001,0,500"}
        />
      </Modal>
    </Panel>
  );
}

export function LedgerPanel({ accountSetId }: { accountSetId: number }) {
  const [kind, setKind] = useState("trial");
  const [period, setPeriod] = useState(accountingPeriod());
  const [subjectCode, setSubjectCode] = useState("");
  const [from, setFrom] = useState(`${accountingPeriod().slice(0, 4)}-01`);
  const [to, setTo] = useState(accountingPeriod());
  const [page, setPage] = useState(1);
  const subjectsQuery = useAccountingSubjects(accountSetId);
  const subjects = subjectsQuery.data ?? [];
  const trialQuery = useAccountingTrialBalance(accountSetId, period, kind === "trial");
  const generalQuery = useAccountingGeneralLedger(
    accountSetId,
    { subjectCode, from, to },
    kind === "general",
  );
  const subsidiaryQuery = useAccountingSubsidiaryLedger(
    accountSetId,
    { subjectCode, from, to, page, pageSize: 20 },
    kind === "subsidiary",
  );
  const summaryQuery = useAccountingVoucherSummary(accountSetId, { from, to }, kind === "summary");
  const subjectOptions = subjects.map((item) => ({ value: item.code, label: `${item.code} ${item.name}` }));

  return (
    <Panel title="账簿" titleBadge="总账 · 明细账 · 科目余额表 · 凭证汇总">
      <PillTabs
        value={kind}
        onChange={(value) => { setKind(value); setPage(1); }}
        items={[
          { key: "trial", label: "科目余额表" },
          { key: "general", label: "总账" },
          { key: "subsidiary", label: "明细账" },
          { key: "summary", label: "凭证汇总" },
        ]}
      />
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", margin: "10px 0" }}>
        {kind === "trial" ? (
          <Select style={{ width: 140 }} value={period} onChange={setPeriod} options={periodOptions()} />
        ) : (
          <>
            <Select
              showSearch
              style={{ width: 260 }}
              value={subjectCode || undefined}
              onChange={(value) => { setSubjectCode(value); setPage(1); }}
              options={subjectOptions}
              placeholder="选择科目"
              optionFilterProp="label"
            />
            <Input style={{ width: 130 }} value={from} onChange={(event) => setFrom(event.target.value)} placeholder="起始期间 YYYY-MM" />
            <Input style={{ width: 130 }} value={to} onChange={(event) => setTo(event.target.value)} placeholder="结束期间 YYYY-MM" />
          </>
        )}
      </div>

      {kind === "trial" ? (
        <div className="table-wrap">
          <Table
            rowKey="code"
            size="small"
            loading={trialQuery.isPending}
            dataSource={trialQuery.data ?? []}
            pagination={false}
            scroll={{ x: "max-content" }}
            locale={{ emptyText: <EmptyState text="暂无科目余额" /> }}
            columns={[
              { title: "科目", dataIndex: "code", width: 110, render: (value: string) => <span className="mono">{value}</span> },
              { title: "名称", dataIndex: "name" },
              { title: "期初借方", dataIndex: "openingDebit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              { title: "期初贷方", dataIndex: "openingCredit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              { title: "本期借方", dataIndex: "periodDebit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              { title: "本期贷方", dataIndex: "periodCredit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              { title: "期末借方", dataIndex: "closingDebit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              { title: "期末贷方", dataIndex: "closingCredit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            ]}
          />
        </div>
      ) : null}

      {kind === "general" ? (
        generalQuery.data ? (
          <>
            <p className="text-12 muted">{generalQuery.data.subjectCode} {generalQuery.data.subjectName}</p>
            <div className="table-wrap">
              <Table
                rowKey="period"
                size="small"
                loading={generalQuery.isPending}
                dataSource={generalQuery.data.rows}
                pagination={false}
                columns={[
                  { title: "期间", dataIndex: "period", width: 110 },
                  { title: "期初借方", dataIndex: "openingDebit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                  { title: "期初贷方", dataIndex: "openingCredit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                  { title: "本期借方", dataIndex: "debit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                  { title: "本期贷方", dataIndex: "credit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                  { title: "期末借方", dataIndex: "closingDebit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                  { title: "期末贷方", dataIndex: "closingCredit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                ]}
              />
            </div>
          </>
        ) : (
          <EmptyState text={subjectCode ? "该科目暂无发生额" : "请选择科目查看总账"} />
        )
      ) : null}

      {kind === "subsidiary" ? (
        subsidiaryQuery.data ? (
          <>
            <p className="text-12 muted">
              {subsidiaryQuery.data.subjectCode} {subsidiaryQuery.data.subjectName} · 期初余额{" "}
              <span className="mono">{amountText(subsidiaryQuery.data.opening)}</span>
            </p>
            <div className="table-wrap">
              <Table
                rowKey="id"
                size="small"
                loading={subsidiaryQuery.isPending}
                dataSource={subsidiaryQuery.data.rows}
                pagination={{
                  current: page,
                  pageSize: 20,
                  total: subsidiaryQuery.data.total,
                  showSizeChanger: false,
                  onChange: setPage,
                }}
                columns={[
                  { title: "日期", dataIndex: "voucherDate", width: 110, render: (value: string) => <span className="mono text-12">{value}</span> },
                  { title: "凭证号", width: 90, render: (_, row) => <span className="mono">{row.voucherWord}{row.voucherNo}</span> },
                  { title: "摘要", dataIndex: "summary" },
                  { title: "借方", dataIndex: "debit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                  { title: "贷方", dataIndex: "credit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                  { title: "余额", dataIndex: "balance", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                ]}
                locale={{ emptyText: <EmptyState text="该科目暂无明细" /> }}
              />
            </div>
          </>
        ) : (
          <EmptyState text={subjectCode ? "该科目暂无明细" : "请选择科目查看明细账"} />
        )
      ) : null}

      {kind === "summary" ? (
        <div className="table-wrap">
          <Table
            rowKey={(row) => `${row.period}-${row.voucherWord}`}
            size="small"
            loading={summaryQuery.isPending}
            dataSource={summaryQuery.data ?? []}
            pagination={false}
            columns={[
              { title: "期间", dataIndex: "period", width: 120 },
              { title: "凭证字", dataIndex: "voucherWord", width: 90 },
              { title: "张数", dataIndex: "count", width: 80 },
              { title: "借方合计", dataIndex: "debit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              { title: "贷方合计", dataIndex: "credit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            ]}
            locale={{ emptyText: <EmptyState text="暂无凭证汇总" /> }}
          />
        </div>
      ) : null}
    </Panel>
  );
}