"use client";

import {
  App,
  Button,
  DatePicker,
  Form,
  Input,
  InputNumber,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
} from "antd";
import dayjs from "dayjs";
import { useState } from "react";
import { accountingApi } from "@/api/accounting";
import { useOperationMutation } from "@/query/business";
import { presentMutationError } from "@/query/errors";
import {
  accountingPeriod,
  useAccountingAssets,
  useAccountingAuxItems,
  useAccountingBankLines,
  useAccountingBudgets,
  useAccountingBudgetVariance,
  useAccountingCashJournal,
  useAccountingSalarySheet,
  useAccountingSalarySheets,
  useAccountingSubjects,
} from "@/query/accounting";
import { EmptyState, Notice, Panel, StatCard, StatGrid } from "@/components/ui/panel";
import {
  STATUS_LABELS,
  amountText,
  periodOptions,
  todayString,
  type AccountingAsset,
  type AccountingBankLine,
  type AccountingBudget,
  type AccountingBudgetVariance,
  type AccountingSalaryItem,
} from "./accounting-common";

export function CashPanel({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const { message } = App.useApp();
  const [period, setPeriod] = useState(accountingPeriod());
  const [bankAccount, setBankAccount] = useState("");
  const [transferOpen, setTransferOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [bankAccountName, setBankAccountName] = useState("基本户");
  const [form] = Form.useForm();
  const query = useAccountingCashJournal(accountSetId, { period, bankAccount: bankAccount || undefined });
  const bankQuery = useAccountingBankLines(accountSetId, {
    period,
    bankAccount: bankAccountName || undefined,
  });
  const auxQuery = useAccountingAuxItems(accountSetId);
  const subjectsQuery = useAccountingSubjects(accountSetId);
  const cashSubjects = (subjectsQuery.data ?? []).filter(
    (item) => ["1001", "1002", "1012"].includes(item.code),
  );
  const bankOptions = (auxQuery.data ?? [])
    .filter((item) => item.type === "BANK_ACCOUNT" && item.enabled)
    .map((item) => ({ value: item.code, label: `${item.code} ${item.name}` }));
  const transferMutation = useOperationMutation(accountingApi.transfer, ["accounting"]);
  const importMutation = useOperationMutation(accountingApi.importBankLines, ["accounting"]);
  const matchMutation = useOperationMutation(accountingApi.matchBankLine, ["accounting"]);

  const submitTransfer = async () => {
    try {
      const values = await form.validateFields();
      await transferMutation.mutateAsync({
        body: {
          accountSetId,
          date: values.date ? dayjs(values.date).format("YYYY-MM-DD") : todayString(),
          fromSubjectCode: values.fromSubjectCode,
          toSubjectCode: values.toSubjectCode,
          amount: Number(values.amount),
          summary: values.summary || "内部转账",
        },
      });
      message.success("内部转账已生成凭证");
      setTransferOpen(false);
      form.resetFields();
      await query.refetch();
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (value) => message.error(value));
    }
  };

  const doImportBank = async () => {
    const rows = importText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const cells = line.split(",").map((cell) => cell.trim());
        return {
          date: cells[0] || "",
          summary: cells[1] || "",
          income: Number(cells[2]) || 0,
          expense: Number(cells[3]) || 0,
          balance: Number(cells[4]) || 0,
        };
      })
      .filter((row) => row.date);
    if (!rows.length) {
      message.error("没有可导入的流水行");
      return;
    }
    try {
      await importMutation.mutateAsync({
        body: { accountSetId, bankAccount: bankAccountName, rows },
      });
      message.success(`已导入 ${rows.length} 行银行流水`);
      setImportOpen(false);
      setImportText("");
      await bankQuery.refetch();
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (value) => message.error(value));
    }
  };

  const matchLine = async (row: AccountingBankLine) => {
    try {
      await matchMutation.mutateAsync({ body: { accountSetId, id: row.id } });
      message.success("已匹配已过账凭证");
      await bankQuery.refetch();
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (value) => message.error(value));
    }
  };

  return (
    <Panel
      title="资金出纳"
      titleBadge="现金与银行存款日记账；内部转账自动生成双边凭证"
      extra={
        canWrite ? (
          <Space>
            <Button onClick={() => setImportOpen(true)}>导入银行流水</Button>
            <Button type="primary" onClick={() => setTransferOpen(true)}>＋ 内部转账</Button>
          </Space>
        ) : null
      }
    >
      {query.isError ? <Notice variant="error">{query.error.message}</Notice> : null}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 10 }}>
        <Select style={{ width: 130 }} value={period} onChange={setPeriod} options={periodOptions()} />
        <Select
          style={{ width: 180 }}
          value={bankAccount}
          onChange={setBankAccount}
          options={[{ value: "", label: "全部银行账户" }, ...bankOptions]}
        />
      </div>
      <div className="table-wrap">
        <Table
          rowKey="id"
          size="small"
          loading={query.isPending}
          dataSource={query.data ?? []}
          pagination={false}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: <EmptyState text="本期暂无现金/银行凭证" /> }}
          columns={[
            { title: "日期", dataIndex: "voucherDate", width: 110, render: (value: string) => <span className="mono text-12">{value}</span> },
            { title: "凭证号", width: 90, render: (_, row) => <span className="mono">{row.voucherWord}{row.voucherNo}</span> },
            { title: "银行账户", dataIndex: "bankAccount", width: 130 },
            { title: "摘要", dataIndex: "summary" },
            { title: "收入", dataIndex: "debit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "支出", dataIndex: "credit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "余额", dataIndex: "balance", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
          ]}
        />
      </div>

      <div style={{ fontWeight: 600, margin: "16px 0 8px" }}>银行流水（导入与匹配）</div>
      {(bankQuery.error || query.error) ? (
        <Notice variant="error">{bankQuery.error?.message || query.error?.message}</Notice>
      ) : null}
      <div className="table-wrap">
        <Table<AccountingBankLine>
          rowKey="id"
          size="small"
          loading={bankQuery.isPending}
          dataSource={bankQuery.data ?? []}
          pagination={false}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: <EmptyState text="本期暂无导入的银行流水" /> }}
          columns={[
            { title: "日期", dataIndex: "date", width: 110, render: (value: string) => <span className="mono text-12">{value}</span> },
            { title: "账户", dataIndex: "bankAccount", width: 120 },
            { title: "摘要", dataIndex: "summary" },
            { title: "收入", dataIndex: "income", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "支出", dataIndex: "expense", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "余额", dataIndex: "balance", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            {
              title: "状态",
              dataIndex: "status",
              width: 90,
              render: (value: string) => (
                <Tag color={value === "MATCHED" ? "green" : "orange"}>{STATUS_LABELS[value] || value}</Tag>
              ),
            },
            {
              title: "操作",
              width: 110,
              render: (_, row) =>
                canWrite && row.status !== "MATCHED" ? (
                  <Button size="small" loading={matchMutation.isPending} onClick={() => matchLine(row)}>匹配</Button>
                ) : row.voucherId ? (
                  <span className="text-12 muted">凭证 {row.voucherId}</span>
                ) : (
                  <span className="text-12 muted">—</span>
                ),
            },
          ]}
        />
      </div>

      <Modal
        open={importOpen}
        title="导入银行流水"
        okText="开始导入"
        confirmLoading={importMutation.isPending}
        onCancel={() => setImportOpen(false)}
        onOk={doImportBank}
      >
        <div className="form-2col">
          <div>
            <div className="text-12 muted">银行账户</div>
            <Input value={bankAccountName} onChange={(event) => setBankAccountName(event.target.value)} />
          </div>
          <div className="text-12 muted" style={{ alignSelf: "end" }}>
            CSV 每行：日期,摘要,收入,支出,余额
          </div>
        </div>
        <Input.TextArea
          rows={10}
          style={{ marginTop: 10 }}
          value={importText}
          onChange={(event) => setImportText(event.target.value)}
          placeholder={"2026-12-01,收到货款,10000,0,10000\n2026-12-02,支付房租,0,3000,7000"}
        />
        <p className="text-12 muted" style={{ marginTop: 8 }}>
          匹配按「日期 + 金额」寻找已过账的现金/银行凭证；匹配成功后流水标记为已匹配。
        </p>
      </Modal>

      <Modal
        open={transferOpen}
        title="内部转账"
        okText="生成凭证"
        onCancel={() => setTransferOpen(false)}
        onOk={submitTransfer}
        confirmLoading={transferMutation.isPending}
      >
        <Form form={form} layout="vertical" initialValues={{ date: dayjs(), summary: "内部转账" }}>
          <Form.Item name="date" label="转账日期" rules={[{ required: true }]}>
            <DatePicker style={{ width: "100%" }} />
          </Form.Item>
          <div className="form-2col">
            <Form.Item name="fromSubjectCode" label="转出科目" rules={[{ required: true, message: "请选择转出科目" }]}>
              <Select options={cashSubjects.map((item) => ({ value: item.code, label: `${item.code} ${item.name}` }))} />
            </Form.Item>
            <Form.Item name="toSubjectCode" label="转入科目" rules={[{ required: true, message: "请选择转入科目" }]}>
              <Select options={cashSubjects.map((item) => ({ value: item.code, label: `${item.code} ${item.name}` }))} />
            </Form.Item>
          </div>
          <Form.Item name="amount" label="转账金额" rules={[{ required: true, message: "请填写金额" }]}>
            <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
          </Form.Item>
          <Form.Item name="summary" label="摘要">
            <Input />
          </Form.Item>
        </Form>
      </Modal>
    </Panel>
  );
}

export function AssetsPanel({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const { message } = App.useApp();
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AccountingAsset | null>(null);
  const [period, setPeriod] = useState(accountingPeriod());
  const [form] = Form.useForm();
  const query = useAccountingAssets(accountSetId, page, 20);
  const saveMutation = useOperationMutation(accountingApi.saveAsset, ["accounting"]);
  const removeMutation = useOperationMutation(accountingApi.removeAsset, ["accounting"]);
  const depreciateMutation = useOperationMutation(accountingApi.depreciate, ["accounting"]);
  const rows = query.data?.list ?? [];

  const totalOriginal = rows.reduce((sum, row) => sum + Number(row.originalValue), 0);
  const totalNet = rows.reduce((sum, row) => sum + Number(row.netValue), 0);

  const openForm = (row?: AccountingAsset) => {
    setEditing(row || null);
    form.resetFields();
    form.setFieldsValue(
      row
        ? {
            code: row.code,
            name: row.name,
            category: row.category,
            department: row.department,
            originalValue: Number(row.originalValue),
            salvageRate: Number(row.salvageRate),
            usefulLifeMonths: row.usefulLifeMonths,
            startDate: row.startDate ? dayjs(row.startDate) : dayjs(),
            status: row.status,
            note: row.note,
          }
        : { salvageRate: 5, usefulLifeMonths: 60, startDate: dayjs(), status: "IN_USE" },
    );
    setOpen(true);
  };

  const run = async (task: () => Promise<unknown>, text: string) => {
    try {
      await task();
      message.success(text);
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (value) => message.error(value));
    }
  };

  return (
    <Panel
      title="固定资产"
      titleBadge="直线法折旧；同资产同期间不重复计提"
      extra={
        canWrite ? (
          <Space>
            <Select style={{ width: 130 }} value={period} onChange={setPeriod} options={periodOptions()} />
            <Button
              loading={depreciateMutation.isPending}
              onClick={() =>
                run(async () => {
                  const result = await depreciateMutation.mutateAsync({ body: { accountSetId, period } });
                  message.success(`已计提 ${result?.count ?? 0} 项，金额 ${amountText(result?.amount)}`);
                }, "折旧计提完成")
              }
            >
              计提本期折旧
            </Button>
            <Button type="primary" onClick={() => openForm()}>＋ 新增资产</Button>
          </Space>
        ) : null
      }
    >
      <StatGrid>
        <StatCard label="资产原值（本页）" value={<span className="mono">{amountText(totalOriginal)}</span>} />
        <StatCard label="资产净值（本页）" value={<span className="mono">{amountText(totalNet)}</span>} />
        <StatCard label="资产数量" value={query.data?.total ?? 0} />
      </StatGrid>
      {query.isError ? <Notice variant="error">{query.error.message}</Notice> : null}
      <div className="table-wrap">
        <Table<AccountingAsset>
          rowKey="id"
          size="small"
          loading={query.isPending}
          dataSource={rows}
          pagination={{
            current: page,
            pageSize: 20,
            total: query.data?.total ?? 0,
            showSizeChanger: false,
            onChange: setPage,
          }}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: <EmptyState text="暂无固定资产：新增后可按期计提折旧" /> }}
          columns={[
            { title: "编码", dataIndex: "code", width: 100, render: (value: string) => <span className="mono">{value}</span> },
            { title: "名称", dataIndex: "name" },
            { title: "类别", dataIndex: "category", width: 100 },
            { title: "部门", dataIndex: "department", width: 100 },
            { title: "原值", dataIndex: "originalValue", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "累计折旧", dataIndex: "accumulatedDepreciation", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "净值", dataIndex: "netValue", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "月折旧", dataIndex: "monthlyDepreciation", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            {
              title: "状态",
              dataIndex: "status",
              width: 90,
              render: (value: string) => <Tag color={value === "IN_USE" ? "green" : "default"}>{STATUS_LABELS[value] || value}</Tag>,
            },
            ...(canWrite
              ? [
                  {
                    title: "操作",
                    width: 140,
                    render: (_: unknown, row: AccountingAsset) => (
                      <Space size={6}>
                        <Button size="small" onClick={() => openForm(row)}>编辑</Button>
                        <Popconfirm title="删除该资产？" onConfirm={() => run(() => removeMutation.mutateAsync({ body: { accountSetId, id: row.id } }), "资产已删除")}>
                          <Button size="small" danger>删除</Button>
                        </Popconfirm>
                      </Space>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </div>

      <Modal
        open={open}
        title={editing ? "编辑固定资产" : "新增固定资产"}
        okText="保存"
        onCancel={() => setOpen(false)}
        onOk={async () => {
          const values = await form.validateFields();
          await run(async () => {
            await saveMutation.mutateAsync({
              body: {
                id: editing?.id,
                accountSetId,
                code: values.code,
                name: values.name,
                category: values.category || "",
                department: values.department || "",
                originalValue: Number(values.originalValue),
                salvageRate: Number(values.salvageRate),
                usefulLifeMonths: Number(values.usefulLifeMonths),
                startDate: values.startDate ? dayjs(values.startDate).format("YYYY-MM-DD") : todayString(),
                status: values.status || "IN_USE",
                note: values.note || "",
              },
            });
          }, "资产已保存");
          setOpen(false);
        }}
      >
        <Form form={form} layout="vertical">
          <div className="form-2col">
            <Form.Item name="code" label="资产编码" rules={[{ required: true, message: "请填写编码" }]}>
              <Input />
            </Form.Item>
            <Form.Item name="name" label="资产名称" rules={[{ required: true, message: "请填写名称" }]}>
              <Input />
            </Form.Item>
          </div>
          <div className="form-2col">
            <Form.Item name="category" label="资产类别"><Input placeholder="如 电子设备" /></Form.Item>
            <Form.Item name="department" label="使用部门"><Input /></Form.Item>
          </div>
          <div className="form-2col">
            <Form.Item name="originalValue" label="原值" rules={[{ required: true, message: "请填写原值" }]}>
              <InputNumber min={0.01} precision={2} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item name="salvageRate" label="残值率（%）" rules={[{ required: true }]}>
              <InputNumber min={0} max={100} precision={2} style={{ width: "100%" }} />
            </Form.Item>
          </div>
          <div className="form-2col">
            <Form.Item name="usefulLifeMonths" label="使用月数" rules={[{ required: true }]}>
              <InputNumber min={1} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item name="startDate" label="启用日期" rules={[{ required: true }]}>
              <DatePicker style={{ width: "100%" }} />
            </Form.Item>
          </div>
          <div className="form-2col">
            <Form.Item name="status" label="状态">
              <Select options={[{ value: "IN_USE", label: "使用中" }, { value: "DISPOSED", label: "已处置" }]} />
            </Form.Item>
            <Form.Item name="note" label="备注"><Input /></Form.Item>
          </div>
        </Form>
      </Modal>
    </Panel>
  );
}

type SalaryDraft = {
  key: string;
  employeeName: string;
  department: string;
  gross: number;
  social: number;
  housingFund: number;
  iit: number;
};

const salaryDraftOf = (item?: AccountingSalaryItem): SalaryDraft => ({
  key: item ? String(item.id) : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
  employeeName: item?.employeeName || "",
  department: item?.department || "",
  gross: Number(item?.gross || 0),
  social: Number(item?.social || 0),
  housingFund: Number(item?.housingFund || 0),
  iit: Number(item?.iit || 0),
});

export function SalaryPanel({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const { message } = App.useApp();
  const [period, setPeriod] = useState(accountingPeriod());
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<SalaryDraft[]>([salaryDraftOf()]);
  const sheetsQuery = useAccountingSalarySheets(accountSetId, 1, 24);
  const sheetQuery = useAccountingSalarySheet(accountSetId, period);
  const saveMutation = useOperationMutation(accountingApi.saveSalarySheet, ["accounting"]);
  const voucherMutation = useOperationMutation(accountingApi.generateSalaryVoucher, ["accounting"]);
  const sheet = sheetQuery.data;

  const openEditor = () => {
    const items = sheet?.items?.length ? sheet.items.map((item) => salaryDraftOf(item)) : [salaryDraftOf()];
    setDraft(items);
    setOpen(true);
  };

  const update = (key: string, patch: Partial<SalaryDraft>) => {
    setDraft((current) => current.map((item) => (item.key === key ? { ...item, ...patch } : item)));
  };

  const run = async (task: () => Promise<unknown>, text: string) => {
    try {
      await task();
      message.success(text);
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (value) => message.error(value));
    }
  };

  const netOf = (item: SalaryDraft) =>
    Number(item.gross || 0) - Number(item.social || 0) - Number(item.housingFund || 0) - Number(item.iit || 0);

  return (
    <Panel
      title="工资表"
      titleBadge="简化个税口径；社保/公积金按手工金额，不存身份证号"
      extra={
        <Space>
          <Select style={{ width: 130 }} value={period} onChange={setPeriod} options={periodOptions()} />
          {canWrite ? (
            <>
              <Button onClick={openEditor}>{sheet ? "编辑本期" : "录入工资"}</Button>
              <Button
                type="primary"
                disabled={!sheet || Boolean(sheet.voucherId)}
                loading={voucherMutation.isPending}
                onClick={() =>
                  run(
                    () => voucherMutation.mutateAsync({ body: { accountSetId, period } }),
                    "工资凭证已生成",
                  )
                }
              >
                生成工资凭证
              </Button>
            </>
          ) : null}
        </Space>
      }
    >
      {sheet ? (
        <>
          <StatGrid>
            <StatCard label="应发合计" value={<span className="mono">{amountText(sheet.totalGross)}</span>} />
            <StatCard label="社保公积金" value={<span className="mono">{amountText(sheet.totalSocial)}</span>} />
            <StatCard label="个税" value={<span className="mono">{amountText(sheet.totalIit)}</span>} />
            <StatCard label="实发合计" value={<span className="mono">{amountText(sheet.totalNet)}</span>} />
            <StatCard label="凭证" value={sheet.voucherId ? <Tag color="green">已生成</Tag> : <Tag color="orange">未生成</Tag>} />
          </StatGrid>
          <div className="table-wrap" style={{ marginTop: 10 }}>
            <Table<AccountingSalaryItem>
              rowKey="id"
              size="small"
              dataSource={sheet.items}
              pagination={false}
              scroll={{ x: "max-content" }}
              locale={{ emptyText: <EmptyState text="本期工资表为空" /> }}
              columns={[
                { title: "员工", dataIndex: "employeeName" },
                { title: "部门", dataIndex: "department" },
                { title: "应发", dataIndex: "gross", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                { title: "社保", dataIndex: "social", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                { title: "公积金", dataIndex: "housingFund", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                { title: "个税", dataIndex: "iit", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
                { title: "实发", dataIndex: "net", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              ]}
            />
          </div>
        </>
      ) : (
        <EmptyState text={`${period} 暂无工资表${canWrite ? "，点击「录入工资」开始" : ""}`} />
      )}

      <div style={{ marginTop: 16 }}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>历史工资表</div>
        <div className="table-wrap">
          <Table
            rowKey="id"
            size="small"
            loading={sheetsQuery.isPending}
            dataSource={sheetsQuery.data?.list ?? []}
            pagination={false}
            locale={{ emptyText: <EmptyState text="暂无历史工资表" /> }}
            columns={[
              { title: "期间", dataIndex: "period", width: 110 },
              { title: "人数", dataIndex: "itemCount", width: 80 },
              { title: "应发", dataIndex: "totalGross", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              { title: "实发", dataIndex: "totalNet", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
              { title: "状态", dataIndex: "status", width: 90, render: (value: string) => <Tag>{STATUS_LABELS[value] || value}</Tag> },
              { title: "操作", width: 90, render: (_, row) => <Button size="small" onClick={() => setPeriod(row.period)}>查看</Button> },
            ]}
          />
        </div>
      </div>

      <Modal
        open={open}
        title={`录入工资表 · ${period}`}
        width={1040}
        okText="保存工资表"
        confirmLoading={saveMutation.isPending}
        onCancel={() => setOpen(false)}
        onOk={async () => {
          await run(async () => {
            await saveMutation.mutateAsync({
              body: {
                accountSetId,
                period,
                items: draft
                  .filter((item) => item.employeeName.trim())
                  .map((item) => ({
                    employeeName: item.employeeName,
                    department: item.department,
                    gross: Number(item.gross) || 0,
                    social: Number(item.social) || 0,
                    housingFund: Number(item.housingFund) || 0,
                    iit: Number(item.iit) || 0,
                    net: netOf(item),
                  })),
              },
            });
          }, "工资表已保存");
          setOpen(false);
        }}
      >
        <div className="table-wrap">
          <table className="data-table" style={{ width: "100%", minWidth: 900 }}>
            <thead>
              <tr>
                <th>员工</th><th>部门</th><th>应发</th><th>社保</th><th>公积金</th><th>个税</th><th>实发</th><th />
              </tr>
            </thead>
            <tbody>
              {draft.map((item) => (
                <tr key={item.key}>
                  <td><Input value={item.employeeName} onChange={(event) => update(item.key, { employeeName: event.target.value })} /></td>
                  <td><Input value={item.department} onChange={(event) => update(item.key, { department: event.target.value })} /></td>
                  <td><InputNumber min={0} precision={2} value={item.gross} onChange={(value) => update(item.key, { gross: Number(value || 0) })} /></td>
                  <td><InputNumber min={0} precision={2} value={item.social} onChange={(value) => update(item.key, { social: Number(value || 0) })} /></td>
                  <td><InputNumber min={0} precision={2} value={item.housingFund} onChange={(value) => update(item.key, { housingFund: Number(value || 0) })} /></td>
                  <td><InputNumber min={0} precision={2} value={item.iit} onChange={(value) => update(item.key, { iit: Number(value || 0) })} /></td>
                  <td><span className="mono">{amountText(netOf(item))}</span></td>
                  <td>
                    <Button size="small" danger disabled={draft.length <= 1} onClick={() => setDraft((current) => current.filter((row) => row.key !== item.key))}>删</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ marginTop: 10 }}>
          <Button onClick={() => setDraft((current) => [...current, salaryDraftOf()])}>＋ 增加员工</Button>
        </div>
      </Modal>
    </Panel>
  );
}

export function BudgetPanel({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const { message } = App.useApp();
  const [year, setYear] = useState(new Date().getFullYear());
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AccountingBudget | null>(null);
  const [form] = Form.useForm();
  const budgetsQuery = useAccountingBudgets(accountSetId, year);
  const varianceQuery = useAccountingBudgetVariance(accountSetId, year);
  const subjectsQuery = useAccountingSubjects(accountSetId);
  const saveMutation = useOperationMutation(accountingApi.saveBudget, ["accounting"]);
  const removeMutation = useOperationMutation(accountingApi.removeBudget, ["accounting"]);
  const subjects = subjectsQuery.data ?? [];

  const openForm = (row?: AccountingBudget) => {
    setEditing(row || null);
    form.resetFields();
    form.setFieldsValue(
      row
        ? {
            periodType: row.periodType,
            period: row.period,
            subjectCode: row.subjectCode,
            department: row.department,
            amount: Number(row.amount),
            note: row.note,
          }
        : { periodType: "MONTH", period: accountingPeriod(), amount: 0 },
    );
    setOpen(true);
  };

  const run = async (task: () => Promise<unknown>, text: string) => {
    try {
      await task();
      message.success(text);
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (value) => message.error(value));
    }
  };

  return (
    <Panel
      title="预算"
      titleBadge="预算编制与执行对比；实际发生额取自已过账凭证"
      extra={
        <Space>
          <Select
            style={{ width: 110 }}
            value={year}
            onChange={setYear}
            options={Array.from({ length: 5 }, (_, index) => {
              const value = new Date().getFullYear() - 1 + index;
              return { value, label: `${value} 年` };
            })}
          />
          {canWrite ? <Button type="primary" onClick={() => openForm()}>＋ 新增预算</Button> : null}
        </Space>
      }
    >
      <div className="table-wrap">
        <Table<AccountingBudget>
          rowKey="id"
          size="small"
          loading={budgetsQuery.isPending}
          dataSource={budgetsQuery.data ?? []}
          pagination={false}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: <EmptyState text="尚未编制预算" /> }}
          columns={[
            { title: "期间", dataIndex: "period", width: 110 },
            { title: "类型", dataIndex: "periodType", width: 80, render: (value: string) => (value === "YEAR" ? "年度" : "月度") },
            { title: "科目", dataIndex: "subjectCode", width: 110, render: (value: string) => <span className="mono">{value}</span> },
            { title: "名称", dataIndex: "subjectName" },
            { title: "部门", dataIndex: "department", width: 100 },
            { title: "预算金额", dataIndex: "amount", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            ...(canWrite
              ? [
                  {
                    title: "操作",
                    width: 140,
                    render: (_: unknown, row: AccountingBudget) => (
                      <Space size={6}>
                        <Button size="small" onClick={() => openForm(row)}>编辑</Button>
                        <Popconfirm title="删除该预算？" onConfirm={() => run(() => removeMutation.mutateAsync({ body: { accountSetId, id: row.id } }), "预算已删除")}>
                          <Button size="small" danger>删除</Button>
                        </Popconfirm>
                      </Space>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </div>

      <div style={{ fontWeight: 600, margin: "16px 0 8px" }}>预算执行</div>
      <div className="table-wrap">
        <Table<AccountingBudgetVariance>
          rowKey="id"
          size="small"
          loading={varianceQuery.isPending}
          dataSource={varianceQuery.data ?? []}
          pagination={false}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: <EmptyState text="暂无预算执行数据" /> }}
          columns={[
            { title: "期间", dataIndex: "period", width: 110 },
            { title: "科目", dataIndex: "subjectCode", width: 110, render: (value: string) => <span className="mono">{value}</span> },
            { title: "名称", dataIndex: "subjectName" },
            { title: "部门", dataIndex: "department", width: 100 },
            { title: "预算", dataIndex: "budget", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "实际", dataIndex: "actual", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "差异", dataIndex: "variance", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            {
              title: "执行率",
              dataIndex: "rate",
              align: "right",
              render: (value: string) => {
                const rate = Number(value);
                return <Tag color={rate > 100 ? "red" : rate > 80 ? "orange" : "green"}>{rate.toFixed(2)}%</Tag>;
              },
            },
          ]}
        />
      </div>

      <Modal
        open={open}
        title={editing ? "编辑预算" : "新增预算"}
        okText="保存"
        onCancel={() => setOpen(false)}
        onOk={async () => {
          const values = await form.validateFields();
          await run(async () => {
            await saveMutation.mutateAsync({
              body: {
                id: editing?.id,
                accountSetId,
                year,
                periodType: values.periodType,
                period: values.period,
                subjectCode: values.subjectCode,
                department: values.department || "",
                amount: Number(values.amount) || 0,
                note: values.note || "",
              },
            });
          }, "预算已保存");
          setOpen(false);
        }}
      >
        <Form form={form} layout="vertical">
          <div className="form-2col">
            <Form.Item name="periodType" label="预算类型" rules={[{ required: true }]}>
              <Select options={[{ value: "MONTH", label: "月度" }, { value: "YEAR", label: "年度" }]} />
            </Form.Item>
            <Form.Item name="period" label="期间" rules={[{ required: true }]}>
              <Input placeholder="月度 YYYY-MM / 年度 YYYY" />
            </Form.Item>
          </div>
          <Form.Item name="subjectCode" label="预算科目" rules={[{ required: true, message: "请选择科目" }]}>
            <Select
              showSearch
              optionFilterProp="label"
              options={subjects.map((item) => ({ value: item.code, label: `${item.code} ${item.name}` }))}
            />
          </Form.Item>
          <div className="form-2col">
            <Form.Item name="department" label="部门"><Input /></Form.Item>
            <Form.Item name="amount" label="预算金额" rules={[{ required: true }]}>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} />
            </Form.Item>
          </div>
          <Form.Item name="note" label="备注"><Input /></Form.Item>
        </Form>
      </Modal>
    </Panel>
  );
}