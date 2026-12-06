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
  Upload,
} from "antd";
import dayjs from "dayjs";
import { useState } from "react";
import { accountingApi } from "@/api/accounting";
import { useOperationMutation } from "@/query/business";
import { presentMutationError } from "@/query/errors";
import {
  accountingPeriod,
  useAccountingArchives,
  useAccountingAuditLogs,
  useAccountingInvoiceSummary,
} from "@/query/accounting";
import { EmptyState, Notice, Panel, StatCard, StatGrid } from "@/components/ui/panel";
import {
  ARCHIVE_LABELS,
  amountText,
  periodOptions,
  readFileAsBase64,
  todayString,
  type AccountingArchive,
  type AccountingInvoiceEntry,
} from "./accounting-common";

export function ArchivesPanel({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const { message } = App.useApp();
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [form] = Form.useForm();
  const query = useAccountingArchives(accountSetId, {
    page,
    pageSize: 20,
    category: category || undefined,
  });
  const uploadMutation = useOperationMutation(accountingApi.uploadArchive, ["accounting"]);
  const removeMutation = useOperationMutation(accountingApi.removeArchive, ["accounting"]);

  const run = async (task: () => Promise<unknown>, text: string) => {
    try {
      await task();
      message.success(text);
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (value) => message.error(value));
    }
  };

  const submit = async () => {
    if (!file) {
      message.error("请选择要归档的文件");
      return;
    }
    const values = await form.validateFields();
    await run(async () => {
      const base64 = await readFileAsBase64(file);
      await uploadMutation.mutateAsync({
        body: {
          accountSetId,
          category: values.category,
          title: values.title,
          period: values.period || "",
          fileName: file.name,
          mime: file.type,
          base64,
        },
      });
    }, "档案已上传");
    setOpen(false);
    setFile(null);
    form.resetFields();
  };

  return (
    <Panel
      title="电子档案"
      titleBadge="凭证、报表、申报、资产、工资、合同分类归档；文件走站内存储"
      extra={
        canWrite ? <Button type="primary" onClick={() => setOpen(true)}>＋ 上传档案</Button> : null
      }
    >
      {query.isError ? <Notice variant="error">{query.error.message}</Notice> : null}
      <div style={{ display: "flex", gap: 10, marginBottom: 10 }}>
        <Select
          style={{ width: 160 }}
          value={category}
          onChange={(value) => { setCategory(value); setPage(1); }}
          options={[
            { value: "", label: "全部分类" },
            ...Object.entries(ARCHIVE_LABELS).map(([value, label]) => ({ value, label })),
          ]}
        />
      </div>
      <div className="table-wrap">
        <Table<AccountingArchive>
          rowKey="id"
          size="small"
          loading={query.isPending}
          dataSource={query.data?.list ?? []}
          pagination={{
            current: page,
            pageSize: 20,
            total: query.data?.total ?? 0,
            showSizeChanger: false,
            onChange: setPage,
          }}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: <EmptyState text="暂无电子档案" /> }}
          columns={[
            { title: "分类", dataIndex: "category", width: 90, render: (value: string) => <Tag>{ARCHIVE_LABELS[value] || value}</Tag> },
            { title: "标题", dataIndex: "title" },
            { title: "期间", dataIndex: "period", width: 100 },
            { title: "文件名", dataIndex: "fileName", width: 200 },
            {
              title: "大小",
              dataIndex: "sizeBytes",
              width: 100,
              render: (value: number) => (value ? `${(value / 1024).toFixed(1)} KB` : "—"),
            },
            { title: "上传时间", dataIndex: "createdAt", width: 170, render: (value: string) => <span className="text-12">{value.slice(0, 19).replace("T", " ")}</span> },
            {
              title: "操作",
              width: 150,
              render: (_, row) => (
                <Space size={6}>
                  <Button size="small" href={row.fileUrl} target="_blank">下载</Button>
                  {canWrite ? (
                    <Popconfirm title="删除该档案？" onConfirm={() => run(() => removeMutation.mutateAsync({ body: { accountSetId, id: row.id } }), "档案已删除")}>
                      <Button size="small" danger>删除</Button>
                    </Popconfirm>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      </div>

      <Modal
        open={open}
        title="上传电子档案"
        okText="上传"
        confirmLoading={uploadMutation.isPending}
        onCancel={() => setOpen(false)}
        onOk={submit}
      >
        <Form form={form} layout="vertical" initialValues={{ category: "OTHER", period: accountingPeriod() }}>
          <div className="form-2col">
            <Form.Item name="category" label="分类" rules={[{ required: true }]}>
              <Select options={Object.entries(ARCHIVE_LABELS).map(([value, label]) => ({ value, label }))} />
            </Form.Item>
            <Form.Item name="period" label="所属期间"><Input placeholder="YYYY-MM（可选）" /></Form.Item>
          </div>
          <Form.Item name="title" label="档案标题" rules={[{ required: true, message: "请填写标题" }]}>
            <Input />
          </Form.Item>
          <Form.Item label="文件" required>
            <Upload
              maxCount={1}
              beforeUpload={(next) => { setFile(next); return false; }}
              onRemove={() => setFile(null)}
              fileList={file ? [{ uid: "1", name: file.name, status: "done" }] : []}
            >
              <Button>选择文件</Button>
            </Upload>
            <div className="text-12 muted">单个文件不超过 20MB；文件字节写入站内存储并登记数字资产台账。</div>
          </Form.Item>
        </Form>
      </Modal>
    </Panel>
  );
}

export function InvoicePanel({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const { message } = App.useApp();
  const [period, setPeriod] = useState(accountingPeriod());
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<AccountingInvoiceEntry | null>(null);
  const [form] = Form.useForm();
  const query = useAccountingInvoiceSummary(accountSetId, period);
  const saveMutation = useOperationMutation(accountingApi.saveInvoiceEntry, ["accounting"]);
  const removeMutation = useOperationMutation(accountingApi.removeInvoiceEntry, ["accounting"]);

  const openForm = (row?: AccountingInvoiceEntry) => {
    setEditing(row || null);
    form.resetFields();
    form.setFieldsValue(
      row
        ? {
            invoiceNo: row.invoiceNo,
            invoiceType: row.invoiceType,
            invoiceDate: row.invoiceDate ? dayjs(row.invoiceDate) : dayjs(),
            counterparty: row.counterparty,
            taxNo: row.taxNo,
            amount: Number(row.amount),
            tax: Number(row.tax),
            note: row.note,
          }
        : { invoiceDate: dayjs(), amount: 0, tax: 0 },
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

  const sales = query.data?.sales;
  const purchase = query.data?.purchase;

  return (
    <Panel
      title="发票台账"
      titleBadge="销项读现有开票申请（企享云）；进项/费用票手工登记；报税仍走企享云申报"
      extra={
        canWrite ? <Button type="primary" onClick={() => openForm()}>＋ 登记进项/费用票</Button> : null
      }
    >
      <div style={{ display: "flex", gap: 10, marginBottom: 10 }}>
        <Select style={{ width: 130 }} value={period} onChange={setPeriod} options={periodOptions()} />
      </div>
      {query.isError ? <Notice variant="error">{query.error.message}</Notice> : null}
      <StatGrid>
        <StatCard label="销项发票（份）" value={sales?.count ?? 0} hint={`价税合计 ${amountText(sales?.total)}`} />
        <StatCard label="销项税额" value={<span className="mono">{amountText(sales?.tax)}</span>} />
        <StatCard label="进项/费用票（份）" value={purchase?.count ?? 0} hint={`价税合计 ${amountText(purchase?.total)}`} />
        <StatCard label="进项税额" value={<span className="mono">{amountText(purchase?.tax)}</span>} />
      </StatGrid>

      {query.data?.risks?.length ? (
        <Notice variant="warn">
          {query.data.risks.map((risk) => `${risk.title}：${risk.detail}`).join("；")}
        </Notice>
      ) : null}

      <div style={{ fontWeight: 600, margin: "14px 0 8px" }}>销项发票</div>
      <div className="table-wrap">
        <Table
          rowKey="id"
          size="small"
          dataSource={query.data?.salesRows ?? []}
          pagination={false}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: <EmptyState text="本期暂无已开具销项发票" /> }}
          columns={[
            { title: "申请单号", dataIndex: "reqNo", width: 160, render: (value: string) => <span className="mono text-12">{value}</span> },
            { title: "发票类型", dataIndex: "invoiceType", width: 100 },
            { title: "购买方", dataIndex: "buyerName" },
            { title: "金额", dataIndex: "amount", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "税额", dataIndex: "tax", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "价税合计", dataIndex: "total", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
          ]}
        />
      </div>

      <div style={{ fontWeight: 600, margin: "14px 0 8px" }}>进项/费用票</div>
      <div className="table-wrap">
        <Table<AccountingInvoiceEntry>
          rowKey="id"
          size="small"
          dataSource={query.data?.entries ?? []}
          pagination={false}
          scroll={{ x: "max-content" }}
          locale={{ emptyText: <EmptyState text="暂无进项/费用票" /> }}
          columns={[
            { title: "日期", dataIndex: "invoiceDate", width: 110, render: (value: string) => <span className="mono text-12">{value}</span> },
            { title: "票号", dataIndex: "invoiceNo", width: 150, render: (value: string) => <span className="mono text-12">{value || "—"}</span> },
            { title: "对方", dataIndex: "counterparty" },
            { title: "金额", dataIndex: "amount", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "税额", dataIndex: "tax", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            { title: "价税合计", dataIndex: "total", align: "right", render: (value: string) => <span className="mono">{amountText(value)}</span> },
            ...(canWrite
              ? [
                  {
                    title: "操作",
                    width: 140,
                    render: (_: unknown, row: AccountingInvoiceEntry) => (
                      <Space size={6}>
                        <Button size="small" onClick={() => openForm(row)}>编辑</Button>
                        <Popconfirm title="删除该发票记录？" onConfirm={() => run(() => removeMutation.mutateAsync({ body: { accountSetId, id: row.id } }), "发票记录已删除")}>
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
        title={editing ? "编辑进项/费用票" : "登记进项/费用票"}
        okText="保存"
        onCancel={() => setOpen(false)}
        onOk={async () => {
          const values = await form.validateFields();
          await run(async () => {
            await saveMutation.mutateAsync({
              body: {
                id: editing?.id,
                accountSetId,
                direction: "IN",
                invoiceNo: values.invoiceNo || "",
                invoiceType: values.invoiceType || "",
                invoiceDate: values.invoiceDate ? dayjs(values.invoiceDate).format("YYYY-MM-DD") : todayString(),
                counterparty: values.counterparty || "",
                taxNo: values.taxNo || "",
                amount: Number(values.amount) || 0,
                tax: Number(values.tax) || 0,
                total: Number(values.amount || 0) + Number(values.tax || 0),
                note: values.note || "",
              },
            });
          }, "发票台账已保存");
          setOpen(false);
        }}
      >
        <Form form={form} layout="vertical">
          <div className="form-2col">
            <Form.Item name="invoiceNo" label="发票号码"><Input /></Form.Item>
            <Form.Item name="invoiceType" label="发票类型"><Input placeholder="如 增值税专用发票" /></Form.Item>
          </div>
          <div className="form-2col">
            <Form.Item name="invoiceDate" label="开票日期"><DatePicker style={{ width: "100%" }} /></Form.Item>
            <Form.Item name="taxNo" label="对方税号"><Input /></Form.Item>
          </div>
          <Form.Item name="counterparty" label="对方单位"><Input /></Form.Item>
          <div className="form-2col">
            <Form.Item name="amount" label="金额" rules={[{ required: true }]}>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} />
            </Form.Item>
            <Form.Item name="tax" label="税额">
              <InputNumber min={0} precision={2} style={{ width: "100%" }} />
            </Form.Item>
          </div>
          <Form.Item name="note" label="备注"><Input /></Form.Item>
        </Form>
      </Modal>
    </Panel>
  );
}

export function AuditPanel({ accountSetId }: { accountSetId: number }) {
  const [page, setPage] = useState(1);
  const query = useAccountingAuditLogs(accountSetId, page, 30);
  return (
    <Panel title="账务审计" titleBadge="凭证、结账、资产、工资、预算、档案与发票台账的写操作留痕">
      <div className="table-wrap">
        <Table
          rowKey="id"
          size="small"
          loading={query.isPending}
          dataSource={query.data?.list ?? []}
          pagination={{
            current: page,
            pageSize: 30,
            total: query.data?.total ?? 0,
            showSizeChanger: false,
            onChange: setPage,
          }}
          locale={{ emptyText: <EmptyState text="暂无账务操作记录" /> }}
          columns={[
            { title: "时间", dataIndex: "createdAt", width: 170, render: (value: string) => <span className="text-12">{value.slice(0, 19).replace("T", " ")}</span> },
            { title: "操作", dataIndex: "action", width: 160 },
            { title: "对象", width: 160, render: (_, row) => `${row.targetType || "—"} ${row.targetId || ""}` },
            { title: "操作人", dataIndex: "userId", width: 160, render: (value: string) => <span className="mono text-12">{value}</span> },
            { title: "说明", dataIndex: "detail" },
          ]}
        />
      </div>
    </Panel>
  );
}