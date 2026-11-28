"use client";

import {
  ASSET_CLASSES,
  ASSET_CLASS_LABELS,
  ASSET_INSTRUMENT_STATUSES,
  ASSET_MARKETS,
  ASSET_MARKET_LABELS,
} from "@enterprise/contracts";
import type {
  AssetClass,
  AssetInstrumentStatus,
  AssetMarket,
} from "@enterprise/contracts";
import {
  Alert,
  App,
  Button,
  Collapse,
  DatePicker,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Steps,
  Table,
  Tag,
  Upload,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import dayjs from "dayjs";
import { useCallback, useEffect, useMemo, useState } from "react";
import { EmptyState, Panel } from "@/components/ui/panel";
import {
  insightAssetApi,
  type AssetImportBatchRow,
  type AssetInstrumentRow,
} from "@/api/insight-asset";

type ImportKind = "quotes" | "valuations" | "news" | "credit-loans";
type JsonRecord = Record<string, unknown>;
type ParsedAssetFile = NonNullable<
  Awaited<ReturnType<typeof insightAssetApi.parseFile>>
>;
type ParsedAssetRow = ParsedAssetFile["rows"][number];
type PreviewAssetRow = ParsedAssetRow & { __previewRowKey: string };
type ImportLoansBody = NonNullable<
  NonNullable<Parameters<typeof insightAssetApi.importLoans>[0]>["body"]
>;
type QuotesImportBody = NonNullable<
  NonNullable<Parameters<typeof insightAssetApi.importQuotes>[0]>["body"]
>;
type ValuationsImportBody = NonNullable<
  NonNullable<Parameters<typeof insightAssetApi.importValuations>[0]>["body"]
>;
type NewsImportBody = NonNullable<
  NonNullable<Parameters<typeof insightAssetApi.importNews>[0]>["body"]
>;
type InstrumentFormValues = {
  symbol: string;
  name: string;
  market: AssetMarket;
  assetClass: AssetClass;
  currency: string;
  industry: string;
  tags: string[];
  status: AssetInstrumentStatus;
};

const MAX_FILE_SIZE = 15_000_000;
const MAX_PREVIEW_ROWS = 5000;
const IMPORT_ROW_LIMITS: Record<ImportKind, number> = {
  quotes: 5000,
  valuations: 5000,
  news: 1000,
  "credit-loans": 50_000,
};
const ANALYSIS_ROUTES: Record<ImportKind, string> = {
  quotes: "/insight/asset-research",
  valuations: "/insight/rwa",
  news: "/insight/asset-research",
  "credit-loans": "/insight/credit",
};
const PARSE_MODE_META: Record<
  ParsedAssetFile["parseMode"],
  { label: string; color: string }
> = {
  ai: { label: "AI 识别", color: "purple" },
  rules: { label: "规则解析", color: "blue" },
  mixed: { label: "AI + 规则", color: "cyan" },
};
const KIND_META: Record<
  ImportKind,
  {
    label: string;
    hint: string;
    sample: string;
    headers: string[];
    templateRow: string[];
  }
> = {
  quotes: {
    label: "日行情",
    hint: "每行至少包含 symbol、tradeDate、close，日期格式为 YYYY-MM-DD。",
    sample: JSON.stringify(
      {
        rows: [
          { symbol: "CN:600519", tradeDate: "2026-11-26", close: 1500.2 },
        ],
      },
      null,
      2,
    ),
    headers: [
      "symbol",
      "tradeDate",
      "open",
      "high",
      "low",
      "close",
      "adjClose",
      "volume",
      "amount",
    ],
    templateRow: [
      "CN:600519",
      "2026-11-26",
      "1490",
      "1510",
      "1485",
      "1500.2",
      "1500.2",
      "10000",
      "15000000",
    ],
  },
  valuations: {
    label: "多源估值",
    hint: "每行至少包含 symbol、source、value，可补充币种和估值日期。",
    sample: JSON.stringify(
      {
        rows: [
          {
            symbol: "CN:600519",
            source: "manual",
            kind: "estimate",
            value: 1500,
            currency: "CNY",
          },
        ],
      },
      null,
      2,
    ),
    headers: [
      "symbol",
      "source",
      "kind",
      "value",
      "currency",
      "confidence",
      "valuedAt",
      "writtenAt",
      "cycle",
    ],
    templateRow: [
      "CN:600519",
      "manual",
      "estimate",
      "1500",
      "CNY",
      "0.8",
      "2026-11-26",
      "2026-11-26",
      "2026",
    ],
  },
  news: {
    label: "新闻 / 公告",
    hint: "每行至少包含 title、publishedAt，建议填写 symbol 和 sourceUrl。",
    sample: JSON.stringify(
      {
        rows: [
          {
            symbol: "CN:600519",
            title: "示例公告标题",
            publishedAt: "2026-11-26T09:00:00+08:00",
            content: "示例正文",
          },
        ],
      },
      null,
      2,
    ),
    headers: [
      "symbol",
      "title",
      "sourceUrl",
      "publishedAt",
      "content",
      "sentiment",
    ],
    templateRow: [
      "CN:600519",
      "示例公告标题",
      "https://example.com/announcement",
      "2026-11-26T09:00:00+08:00",
      "示例正文",
      "neutral",
    ],
  },
  "credit-loans": {
    label: "信贷台账",
    hint: "每行至少包含 loanId、balance，可补充交易对手、行业和风险分层。",
    sample: JSON.stringify(
      {
        name: "2026-11 贷款快照",
        asOfDate: "2026-11-30",
        rows: [
          {
            loanId: "L-0001",
            counterparty: "示例客户",
            industry: "制造业",
            balance: 1000000,
            dpd: 0,
            stage: "Stage 1",
            classification: "正常",
          },
        ],
      },
      null,
      2,
    ),
    headers: [
      "loanId",
      "counterparty",
      "industry",
      "region",
      "product",
      "currency",
      "balance",
      "originalAmount",
      "interestRate",
      "startDate",
      "maturityDate",
      "dpd",
      "stage",
      "classification",
      "collateralValue",
      "collateralType",
      "ltv",
      "forbearance",
      "restructured",
      "status",
    ],
    templateRow: [
      "L-0001",
      "示例客户",
      "制造业",
      "华东",
      "流动资金贷款",
      "CNY",
      "1000000",
      "1200000",
      "0.045",
      "2026-01-01",
      "2027-01-01",
      "0",
      "Stage 1",
      "正常",
      "1500000",
      "房产抵押",
      "0.67",
      "false",
      "false",
      "active",
    ],
  },
};
const EMPTY_INSTRUMENT: InstrumentFormValues = {
  symbol: "",
  name: "",
  market: "CN",
  assetClass: "equity",
  currency: "CNY",
  industry: "",
  tags: [],
  status: "active",
};
const IMPORT_REQUIRED_FIELDS: Record<
  ImportKind,
  { text: string[]; number: string[] }
> = {
  quotes: { text: ["symbol", "tradeDate"], number: ["close"] },
  valuations: { text: ["symbol", "source"], number: ["value"] },
  news: { text: ["title", "publishedAt"], number: [] },
  "credit-loans": { text: ["loanId"], number: ["balance"] },
};

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function fileBaseName(fileName: string) {
  return fileName.replace(/\.[^.]+$/, "") || fileName;
}

function readFileAsBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(typeof reader.result === "string" ? reader.result.split(",")[1] ?? "" : "");
    reader.onerror = () => reject(reader.error ?? new Error("文件读取失败"));
    reader.onabort = () => reject(new Error("文件读取已取消"));
    reader.readAsDataURL(file);
  });
}

function displayCell(value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function csvCell(value: string) {
  return /[",\r\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

function importRowError(kind: ImportKind, row: JsonRecord) {
  const required = IMPORT_REQUIRED_FIELDS[kind];
  for (const field of required.text) {
    const value = row[field];
    if (typeof value !== "string" || !value.trim()) {
      return `${field} 不能为空且必须为文本`;
    }
  }
  for (const field of required.number) {
    const value = row[field];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      return `${field} 必须为有效数字`;
    }
  }
  return null;
}

export default function AssetDataConsole({
  kinds = ["quotes", "valuations", "news"],
  showInstruments = true,
}: {
  kinds?: ImportKind[];
  showInstruments?: boolean;
}) {
  const { message } = App.useApp();
  const [instrumentForm] = Form.useForm<InstrumentFormValues>();
  const [kind, setKind] = useState<ImportKind>(kinds[0] ?? "quotes");
  const [payload, setPayload] = useState(KIND_META[kinds[0] ?? "quotes"].sample);
  const [parsed, setParsed] = useState<ParsedAssetFile | null>(null);
  const [loanSnapshot, setLoanSnapshot] = useState({ name: "", asOfDate: today() });
  const [lastImport, setLastImport] = useState<{
    kind: ImportKind;
    summary: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [imports, setImports] = useState<AssetImportBatchRow[]>([]);
  const [instruments, setInstruments] = useState<AssetInstrumentRow[]>([]);
  const [instrumentOpen, setInstrumentOpen] = useState(false);
  const [editingInstrumentId, setEditingInstrumentId] = useState<number | null>(null);
  const [instrumentDraft, setInstrumentDraft] =
    useState<InstrumentFormValues>(EMPTY_INSTRUMENT);

  const load = useCallback(async () => {
    try {
      const [batches, rows] = await Promise.all([
        insightAssetApi.imports({ query: { limit: "30" } }),
        showInstruments
          ? insightAssetApi.instruments({ query: {} })
          : Promise.resolve([] as AssetInstrumentRow[]),
      ]);
      setImports(batches ?? []);
      setInstruments(rows ?? []);
    } catch (error) {
      message.error((error as Error)?.message || "资产数据加载失败");
    }
  }, [message, showInstruments]);

  useEffect(() => {
    void load();
  }, [load]);

  const errorIssues = useMemo(
    () => parsed?.issues.filter((issue) => issue.severity === "error") ?? [],
    [parsed],
  );
  const parsedRowsAreValidOnly =
    !parsed || parsed.summary.valid === parsed.rows.length;
  const invalidRowIndexes = useMemo(() => {
    const indexes = new Set<number>();
    if (!parsed || parsedRowsAreValidOnly) return indexes;
    const invalidFileRows = new Set(errorIssues.map((issue) => issue.row));
    parsed.rows.forEach((_row, index) => {
      if (invalidFileRows.has(index + 2)) indexes.add(index);
    });
    return indexes;
  }, [errorIssues, parsed, parsedRowsAreValidOnly]);

  const validRows = useMemo(
    () =>
      parsed?.rows.filter((_row, index) => !invalidRowIndexes.has(index)) ?? [],
    [invalidRowIndexes, parsed],
  );
  const invalidRowsIdentified =
    !parsed ||
    parsedRowsAreValidOnly ||
    invalidRowIndexes.size === parsed.summary.invalid;
  const creditReady =
    kind !== "credit-loans" ||
    (loanSnapshot.name.trim().length > 0 && loanSnapshot.asOfDate.length > 0);
  const canImport =
    Boolean(parsed) &&
    validRows.length > 0 &&
    invalidRowsIdentified &&
    creditReady;
  const previewRows = useMemo(() => parsed?.rows.slice(0, MAX_PREVIEW_ROWS) ?? [], [parsed]);
  const previewTableRows = useMemo<PreviewAssetRow[]>(
    () =>
      previewRows.map((row, index) => ({
        ...row,
        __previewRowKey: String(index),
      })),
    [previewRows],
  );
  const previewColumns = useMemo<ColumnsType<PreviewAssetRow>>(() => {
    const fields = Array.from(
      new Set(previewRows.flatMap((row) => Object.keys(row))),
    );
    return [
      {
        title: "校验状态",
        key: "validationStatus",
        fixed: "left",
        width: 100,
        render: (_value, row, index) =>
          invalidRowIndexes.has(index) ? (
            <Tag color="red">无效</Tag>
          ) : (
            <Tag color="green">有效</Tag>
          ),
      },
      {
        title: parsedRowsAreValidOnly ? "预览序号" : "文件行",
        key: "sourceRow",
        fixed: "left",
        width: 90,
        render: (_value, _row, index) => index + (parsedRowsAreValidOnly ? 1 : 2),
      },
      ...fields.map((field) => ({
        title: field,
        dataIndex: field,
        key: field,
        width: Math.min(280, Math.max(140, field.length * 14 + 72)),
        ellipsis: true,
        render: (value: unknown) => displayCell(value),
      })),
    ];
  }, [invalidRowIndexes, parsedRowsAreValidOnly, previewRows]);
  const mappingRows = useMemo(
    () =>
      Object.entries(parsed?.mapping ?? {}).map(([source, target]) => ({
        source,
        target,
      })),
    [parsed],
  );
  const mappingColumns = useMemo<ColumnsType<{ source: string; target: string }>>(
    () => [
      { title: "文件字段", dataIndex: "source", width: 240, ellipsis: true },
      { title: "导入字段", dataIndex: "target", width: 240, ellipsis: true },
    ],
    [],
  );
  const issueColumns = useMemo<ColumnsType<ParsedAssetFile["issues"][number]>>(
    () => [
      {
        title: "级别",
        dataIndex: "severity",
        width: 90,
        render: (value: "error" | "warning") => (
          <Tag color={value === "error" ? "red" : "orange"}>
            {value === "error" ? "错误" : "警告"}
          </Tag>
        ),
      },
      {
        title: "文件行",
        dataIndex: "row",
        width: 100,
        render: (value: number) => (value > 0 ? value : 1),
      },
      { title: "字段", dataIndex: "field", width: 160, ellipsis: true },
      { title: "说明", dataIndex: "message", ellipsis: true },
    ],
    [],
  );

  const switchKind = (next: ImportKind) => {
    setKind(next);
    setPayload(KIND_META[next].sample);
    setParsed(null);
    setLastImport(null);
    setLoanSnapshot({ name: "", asOfDate: today() });
  };

  const parseAssetFile = async (file: File) => {
    setBusy(true);
    setParsed(null);
    setLastImport(null);
    try {
      const contentBase64 = await readFileAsBase64(file);
      const result = await insightAssetApi.parseFile({
        body: { kind, fileName: file.name, contentBase64 },
      });
      if (!result) throw new Error("文件解析未返回结果");
      const snapshot = { name: fileBaseName(file.name), asOfDate: today() };
      setParsed(result);
      setLoanSnapshot(snapshot);
      setPayload(
        JSON.stringify(
          kind === "credit-loans"
            ? { ...snapshot, rows: result.rows }
            : { rows: result.rows },
          null,
          2,
        ),
      );
      message.success(
        `已解析 ${result.summary.total} 行，其中 ${result.summary.valid} 行有效，请检查预览后导入`,
      );
    } catch (error) {
      message.error((error as Error)?.message || "文件解析失败");
    } finally {
      setBusy(false);
    }
  };

  const submitImport = async (
    rows: ParsedAssetRow[],
    snapshot?: { name: string; asOfDate: string; sourceFileName?: string },
  ) => {
    if (rows.length === 0) throw new Error("没有可导入的数据行");
    const rowLimit = IMPORT_ROW_LIMITS[kind];
    if (rows.length > rowLimit) {
      throw new Error(`单次最多导入 ${rowLimit} 行，请拆分文件后重试`);
    }
    for (let index = 0; index < rows.length; index += 1) {
      const problem = importRowError(kind, rows[index]);
      if (problem) {
        throw new Error(`第 ${index + 1} 条待导入数据：${problem}`);
      }
    }
    let result: { batch: AssetImportBatchRow };
    if (kind === "credit-loans") {
      const name = snapshot?.name.trim() ?? "";
      const asOfDate = snapshot?.asOfDate ?? "";
      if (!name || !asOfDate) {
        throw new Error("请填写快照名称和截止日期");
      }
      result = (await insightAssetApi.importLoans({
        body: {
          name,
          asOfDate,
          sourceFileName: snapshot?.sourceFileName,
          rows: rows as ImportLoansBody["rows"],
        },
      })) as { batch: AssetImportBatchRow };
    } else if (kind === "quotes") {
      result = (await insightAssetApi.importQuotes({
        body: { rows: rows as QuotesImportBody["rows"] },
      })) as { batch: AssetImportBatchRow };
    } else if (kind === "valuations") {
      result = (await insightAssetApi.importValuations({
        body: { rows: rows as ValuationsImportBody["rows"] },
      })) as { batch: AssetImportBatchRow };
    } else {
      result = (await insightAssetApi.importNews({
        body: { rows: rows as NewsImportBody["rows"] },
      })) as { batch: AssetImportBatchRow };
    }
    const batch = result.batch;
    const summary = `新增 ${batch.inserted}，更新 ${batch.updated}，跳过 ${batch.skipped}`;
    setLastImport({ kind, summary });
    setParsed(null);
    setLoanSnapshot({ name: "", asOfDate: today() });
    setPayload(KIND_META[kind].sample);
    message.success(`导入完成：${summary}`);
    await load();
  };

  const submitWizard = async () => {
    if (!parsed || !canImport) return;
    setBusy(true);
    try {
      await submitImport(
        validRows,
        kind === "credit-loans"
          ? { ...loanSnapshot, sourceFileName: parsed.fileName }
          : undefined,
      );
    } catch (error) {
      message.error((error as Error)?.message || "导入失败");
    } finally {
      setBusy(false);
    }
  };

  const submitPayload = async () => {
    setBusy(true);
    setLastImport(null);
    try {
      const value: unknown = JSON.parse(payload);
      if (kind === "credit-loans") {
        if (!isRecord(value)) throw new Error("JSON 必须是包含 rows 的对象");
        const rows = value.rows;
        if (!Array.isArray(rows) || !rows.every(isRecord)) {
          throw new Error("JSON 中的 rows 必须是非空对象数组");
        }
        await submitImport(rows, {
          name: typeof value.name === "string" ? value.name : "",
          asOfDate: typeof value.asOfDate === "string" ? value.asOfDate : "",
          sourceFileName:
            typeof value.sourceFileName === "string"
              ? value.sourceFileName
              : undefined,
        });
      } else {
        const rows = Array.isArray(value)
          ? value
          : isRecord(value)
            ? value.rows
            : undefined;
        if (!Array.isArray(rows) || !rows.every(isRecord)) {
          throw new Error("JSON 必须是数据行数组，或包含 rows 数组的对象");
        }
        await submitImport(rows);
      }
    } catch (error) {
      message.error((error as Error)?.message || "JSON 导入失败");
    } finally {
      setBusy(false);
    }
  };

  const downloadTemplate = () => {
    const meta = KIND_META[kind];
    const csv = `\uFEFF${[meta.headers, meta.templateRow]
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n")}`;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${kind}-template.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const openCreateInstrument = () => {
    setEditingInstrumentId(null);
    setInstrumentDraft({ ...EMPTY_INSTRUMENT, tags: [] });
    setInstrumentOpen(true);
  };

  const editInstrument = useCallback((row: AssetInstrumentRow) => {
    setEditingInstrumentId(row.id);
    setInstrumentDraft({
      symbol: row.symbol,
      name: row.name,
      market: row.market as AssetMarket,
      assetClass: row.assetClass as AssetClass,
      currency: row.currency,
      industry: row.industry,
      tags: [...row.tags],
      status: row.status as AssetInstrumentStatus,
    });
    setInstrumentOpen(true);
  }, []);

  const saveInstrument = async () => {
    let values: InstrumentFormValues;
    try {
      values = await instrumentForm.validateFields();
    } catch {
      return;
    }
    setBusy(true);
    try {
      await insightAssetApi.saveInstrument({
        body: {
          ...values,
          id: editingInstrumentId ?? undefined,
          tags: values.tags ?? [],
        },
      });
      setInstrumentOpen(false);
      message.success("资产已保存");
      await load();
    } catch (error) {
      message.error((error as Error)?.message || "资产保存失败");
    } finally {
      setBusy(false);
    }
  };

  const removeInstrument = useCallback(
    async (id: number) => {
      try {
        await insightAssetApi.removeInstrument({ params: { id: String(id) } });
        message.success("资产已删除");
        await load();
      } catch (error) {
        message.error((error as Error)?.message || "资产删除失败");
      }
    },
    [load, message],
  );

  const importColumns = useMemo<ColumnsType<AssetImportBatchRow>>(
    () => [
      { title: "类型", dataIndex: "kind", width: 120 },
      {
        title: "结果",
        render: (_value, row) =>
          `新增 ${row.inserted} / 更新 ${row.updated} / 跳过 ${row.skipped}`,
      },
      {
        title: "状态",
        dataIndex: "status",
        width: 100,
        render: (value: string) => (
          <Tag
            color={
              value === "success" ? "green" : value === "failed" ? "red" : "orange"
            }
          >
            {value}
          </Tag>
        ),
      },
      {
        title: "时间",
        dataIndex: "createdAt",
        width: 180,
        render: (value: string) => new Date(value).toLocaleString(),
      },
    ],
    [],
  );

  const instrumentColumns = useMemo<ColumnsType<AssetInstrumentRow>>(
    () => [
      { title: "代码", dataIndex: "symbol", width: 140 },
      { title: "名称", dataIndex: "name" },
      { title: "市场", dataIndex: "market", width: 80 },
      { title: "类别", dataIndex: "assetClass", width: 100 },
      { title: "币种", dataIndex: "currency", width: 80 },
      { title: "行业", dataIndex: "industry", width: 140 },
      {
        title: "标签",
        dataIndex: "tags",
        width: 200,
        render: (tags: string[]) => (
          <Space size={[0, 4]} wrap>
            {tags.slice(0, 3).map((tag) => (
              <Tag key={tag}>{tag}</Tag>
            ))}
            {tags.length > 3 ? <Tag>+{tags.length - 3}</Tag> : null}
          </Space>
        ),
      },
      {
        title: "状态",
        dataIndex: "status",
        width: 90,
        render: (value: string) => (
          <Tag color={value === "active" ? "green" : "default"}>
            {value === "active" ? "启用" : "停用"}
          </Tag>
        ),
      },
      {
        title: "操作",
        width: 150,
        render: (_value, row) => (
          <Space>
            <Button size="small" onClick={() => editInstrument(row)}>
              编辑
            </Button>
            <Popconfirm
              title="确认删除该资产？"
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={() => void removeInstrument(row.id)}
            >
              <Button size="small" danger disabled={busy}>
                删除
              </Button>
            </Popconfirm>
          </Space>
        ),
      },
    ],
    [busy, editInstrument, removeInstrument],
  );

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <Panel
        title="资产数据导入"
        titleExtra="支持 Excel（XLSX）/ CSV / TSV，单文件不超过 15MB；解析预览后确认导入。"
      >
        <Space orientation="vertical" size={20} style={{ width: "100%" }}>
          <div style={{ overflowX: "auto" }}>
            <Steps
              size="small"
              current={parsed ? (canImport ? 2 : 1) : 0}
              items={[
                { title: "上传文件" },
                { title: "AI 识别与预览" },
                { title: "确认导入" },
              ]}
            />
          </div>

          {lastImport ? (
            <Alert
              type="success"
              showIcon
              title={`导入完成：${lastImport.summary}`}
              action={
                <Button type="primary" href={ANALYSIS_ROUTES[lastImport.kind]}>
                  去分析
                </Button>
              }
            />
          ) : null}

          <section>
            <h3 style={{ marginTop: 0 }}>1. 选择数据类型和文件</h3>
            <Space wrap size={12}>
              <Select<ImportKind>
                value={kind}
                onChange={switchKind}
                disabled={busy}
                style={{ width: 180 }}
                options={kinds.map((item) => ({
                  value: item,
                  label: KIND_META[item].label,
                }))}
              />
              <Upload
                accept=".csv,.tsv,.xlsx"
                multiple={false}
                showUploadList={false}
                beforeUpload={(file) => {
                  if (busy) return false;
                  if (/\.xls$/i.test(file.name)) {
                    message.error("旧版 XLS 请用 Excel 另存为 XLSX 或 CSV 后上传");
                    return false;
                  }
                  if (!/\.(csv|tsv|xlsx)$/i.test(file.name)) {
                    message.error("仅支持 Excel（XLSX）、CSV 或 TSV 文件");
                    return false;
                  }
                  if (file.size > MAX_FILE_SIZE) {
                    message.error("文件不能超过 15MB");
                    return false;
                  }
                  void parseAssetFile(file);
                  return false;
                }}
              >
                <Button loading={busy}>选择 Excel / CSV / TSV</Button>
              </Upload>
              <Button onClick={downloadTemplate} disabled={busy}>
                下载 CSV 模板
              </Button>
            </Space>
            <div className="muted text-12" style={{ marginTop: 8 }}>
              {KIND_META[kind].hint} 单次最多导入 {IMPORT_ROW_LIMITS[kind]} 行；旧版
              XLS 请另存为 XLSX 或 CSV 后上传。
            </div>
          </section>

          {parsed ? (
            <section>
              <h3 style={{ marginTop: 0 }}>2. AI 识别与预览</h3>
              <Space orientation="vertical" size={12} style={{ width: "100%" }}>
                <Space wrap>
                  <Tag>{KIND_META[kind].label}</Tag>
                  <Tag color={PARSE_MODE_META[parsed.parseMode].color}>
                    {PARSE_MODE_META[parsed.parseMode].label}
                  </Tag>
                  <span className="muted text-12">
                    模型：{parsed.model || "—"}
                  </span>
                  <Tag>总行数 {parsed.summary.total}</Tag>
                  <Tag color="green">有效 {parsed.summary.valid}</Tag>
                  <Tag color={parsed.summary.invalid ? "red" : "default"}>
                    无效 {parsed.summary.invalid}
                  </Tag>
                </Space>
                <div className="muted text-12">文件：{parsed.fileName}</div>

                {errorIssues.length ? (
                  <Alert
                    type="error"
                    showIcon
                    title={`发现 ${parsed.summary.invalid} 行错误，默认仅导入有效行`}
                    description={
                      parsedRowsAreValidOnly
                        ? `解析结果已仅保留 ${parsed.rows.length} 行有效数据；错误数据不会提交，请核对下方明细。`
                        : invalidRowsIdentified
                          ? `已自动排除 ${invalidRowIndexes.size} 行错误数据；警告行仍可导入，请核对下方明细。`
                          : "错误行定位不完整，为避免提交无效数据，请修正文件后重新上传。"
                    }
                  />
                ) : parsed.issues.length ? (
                  <Alert
                    type="warning"
                    showIcon
                    title={`发现 ${parsed.issues.length} 条警告，请核对后导入`}
                  />
                ) : (
                  <Alert type="success" showIcon title="数据校验通过，可以确认导入" />
                )}

                <div>
                  <h4>字段映射</h4>
                  <Table
                    rowKey="source"
                    size="small"
                    dataSource={mappingRows}
                    columns={mappingColumns}
                    pagination={false}
                    scroll={{ x: 480 }}
                    locale={{ emptyText: <EmptyState text="未返回字段映射。" /> }}
                  />
                </div>

                <div>
                  <h4>
                    数据预览
                    {parsed.rows.length > MAX_PREVIEW_ROWS
                      ? `（仅展示前 ${MAX_PREVIEW_ROWS} 行）`
                      : ""}
                  </h4>
                  <Table<PreviewAssetRow>
                    rowKey="__previewRowKey"
                    size="small"
                    dataSource={previewTableRows}
                    columns={previewColumns}
                    onRow={(row) => ({
                      style: invalidRowIndexes.has(Number(row.__previewRowKey))
                        ? { background: "#fff1f0" }
                        : undefined,
                    })}
                    pagination={{
                      pageSize: 20,
                      showSizeChanger: true,
                      pageSizeOptions: [10, 20, 50, 100],
                      showTotal: (total) => `共 ${total} 行`,
                    }}
                    scroll={{
                      x: Math.max(720, previewColumns.reduce((sum, column) => sum + Number(column.width ?? 160), 0)),
                    }}
                    locale={{ emptyText: <EmptyState text="没有可预览的数据。" /> }}
                  />
                </div>

                {parsed.issues.length ? (
                  <div>
                    <h4>解析问题</h4>
                    <Table<ParsedAssetFile["issues"][number]>
                      rowKey={(issue) =>
                        `${issue.row}-${issue.field}-${issue.severity}-${issue.message}`
                      }
                      size="small"
                      dataSource={parsed.issues}
                      columns={issueColumns}
                      pagination={{ pageSize: 10, showSizeChanger: false }}
                      scroll={{ x: 720 }}
                    />
                  </div>
                ) : null}
              </Space>
            </section>
          ) : (
            <Alert
              type="info"
              showIcon
              title="上传文件后将在这里展示识别结果、字段映射和数据预览"
            />
          )}

          <section>
            <h3 style={{ marginTop: 0 }}>3. 确认导入</h3>
            {parsed && kind === "credit-loans" ? (
              <Form layout="vertical" component="div">
                <Space orientation="vertical" size={0} style={{ width: "100%" }}>
                  <Form.Item label="快照名称" required style={{ marginBottom: 16 }}>
                    <Input
                      value={loanSnapshot.name}
                      onChange={(event) =>
                        setLoanSnapshot((current) => ({
                          ...current,
                          name: event.target.value,
                        }))
                      }
                      maxLength={120}
                      placeholder="例如：2026-11 贷款快照"
                    />
                  </Form.Item>
                  <Form.Item label="截止日期" required style={{ marginBottom: 0 }}>
                    <DatePicker
                      style={{ width: "100%" }}
                      allowClear={false}
                      value={
                        loanSnapshot.asOfDate
                          ? dayjs(loanSnapshot.asOfDate)
                          : null
                      }
                      onChange={(value) =>
                        setLoanSnapshot((current) => ({
                          ...current,
                          asOfDate: value?.format("YYYY-MM-DD") ?? "",
                        }))
                      }
                    />
                  </Form.Item>
                </Space>
              </Form>
            ) : null}
            <div className="muted text-12" style={{ margin: "12px 0" }}>
              {parsed
                ? invalidRowsIdentified
                  ? parsedRowsAreValidOnly
                    ? `将导入 ${validRows.length} 行有效数据；${parsed.summary.invalid} 行错误数据已在解析时排除。`
                    : `将导入 ${validRows.length} 行有效数据，已排除 ${invalidRowIndexes.size} 行错误数据。`
                  : "当前无法准确排除全部错误行，请重新上传文件。"
                : "完成文件解析后即可确认导入。"}
            </div>
            <Button
              type="primary"
              loading={busy}
              disabled={!canImport}
              onClick={() => void submitWizard()}
            >
              确认导入 {parsed ? `${validRows.length} 行` : ""}
            </Button>
          </section>

          <Collapse
            items={[
              {
                key: "advanced",
                label: "高级模式：粘贴 JSON",
                children: (
                  <Space orientation="vertical" size={12} style={{ width: "100%" }}>
                    <div className="muted text-12">
                      默认使用上方文件向导；仅高级用户可直接提交 JSON。
                      {KIND_META[kind].hint}
                    </div>
                    <Input.TextArea
                      value={payload}
                      onChange={(event) => setPayload(event.target.value)}
                      autoSize={{ minRows: 8, maxRows: 18 }}
                      spellCheck={false}
                    />
                    <Button
                      disabled={!payload.trim()}
                      loading={busy}
                      onClick={() => void submitPayload()}
                    >
                      校验并导入 JSON
                    </Button>
                  </Space>
                ),
              },
            ]}
          />
        </Space>
      </Panel>

      {showInstruments ? (
        <Panel
          title="资产池"
          titleExtra="导入行情前，标的代码建议先在这里建好。"
          extra={
            <Button type="primary" onClick={openCreateInstrument} disabled={busy}>
              新增资产
            </Button>
          }
        >
          <Table<AssetInstrumentRow>
            rowKey="id"
            size="small"
            dataSource={instruments}
            columns={instrumentColumns}
            pagination={false}
            locale={{ emptyText: <EmptyState text="还没有资产，先导入资产主数据。" /> }}
            scroll={{ x: 1180 }}
          />
        </Panel>
      ) : null}

      <Panel title="导入批次" titleExtra="按账号留存最近 30 次导入。">
        <Table<AssetImportBatchRow>
          rowKey="id"
          size="small"
          dataSource={imports}
          columns={importColumns}
          pagination={false}
          expandable={{
            expandedRowRender: (row) =>
              row.errors.length ? (
                <ul style={{ margin: 0, paddingLeft: 18 }}>
                  {row.errors.slice(0, 100).map((item, index) => (
                    <li key={`${item.row}-${index}`}>
                      第 {item.row} 行：{item.message}
                    </li>
                  ))}
                </ul>
              ) : (
                <span className="muted">无错误明细</span>
              ),
          }}
          locale={{ emptyText: <EmptyState text="还没有导入记录。" /> }}
          scroll={{ x: 720 }}
        />
      </Panel>

      <Modal
        title={editingInstrumentId ? "编辑资产" : "新增资产"}
        open={instrumentOpen}
        onCancel={() => setInstrumentOpen(false)}
        onOk={() => void saveInstrument()}
        width={760}
        confirmLoading={busy}
        destroyOnHidden
      >
        <Form<InstrumentFormValues>
          form={instrumentForm}
          layout="vertical"
          initialValues={instrumentDraft}
          preserve={false}
        >
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 16,
            }}
          >
            <Form.Item
              name="symbol"
              label="资产代码"
              rules={[{ required: true, whitespace: true, message: "请输入资产代码" }]}
            >
              <Input maxLength={64} placeholder="例如：CN:600519" />
            </Form.Item>
            <Form.Item
              name="name"
              label="资产名称"
              rules={[{ required: true, whitespace: true, message: "请输入资产名称" }]}
            >
              <Input maxLength={120} placeholder="例如：贵州茅台" />
            </Form.Item>
            <Form.Item name="market" label="市场" rules={[{ required: true }]}>
              <Select
                options={ASSET_MARKETS.map((value) => ({
                  value,
                  label: ASSET_MARKET_LABELS[value],
                }))}
              />
            </Form.Item>
            <Form.Item name="assetClass" label="资产类别" rules={[{ required: true }]}>
              <Select
                options={ASSET_CLASSES.map((value) => ({
                  value,
                  label: ASSET_CLASS_LABELS[value],
                }))}
              />
            </Form.Item>
            <Form.Item
              name="currency"
              label="币种"
              rules={[{ required: true, whitespace: true, message: "请输入币种" }]}
            >
              <Input maxLength={8} placeholder="例如：CNY" />
            </Form.Item>
            <Form.Item name="industry" label="行业">
              <Input maxLength={80} placeholder="例如：食品饮料" />
            </Form.Item>
          </div>
          <Form.Item name="tags" label="标签">
            <Select
              mode="tags"
              maxCount={20}
              tokenSeparators={[",", "，"]}
              placeholder="输入后回车添加，最多 20 个"
              options={[]}
            />
          </Form.Item>
          <Form.Item name="status" label="状态" rules={[{ required: true }]}>
            <Select
              options={ASSET_INSTRUMENT_STATUSES.map((value) => ({
                value,
                label: value === "active" ? "启用" : "停用",
              }))}
            />
          </Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
