"use client";

import {
  BarChartOutlined,
  BookOutlined,
  BulbOutlined,
  CloudUploadOutlined,
  DeleteOutlined,
  EditOutlined,
  PlayCircleOutlined,
  PlusOutlined,
  SendOutlined,
} from "@ant-design/icons";
import { App, Button, Form, Input, Modal, Select, Table, Tag } from "antd";
import { useState } from "react";
import { usePasswordConfirm } from "@/components/confirm-with-password";
import { uploadDigitalAsset } from "@/api/content";
import { EmptyState, Notice, StatCard, StatGrid } from "@/components/ui/panel";
import { useGeoActions } from "@/query/geo-actions";
import {
  useGeoChannelAccounts,
  useGeoDashboard,
  useGeoDeliveryTasks,
  useGeoDetectStatus,
  useGeoKnowledgeBases,
  useGeoProducts,
  useGeoQuestionLibraries,
  useGeoQuestions,
} from "@/query/geo";

type Json = Record<string, unknown>;

type DistilledQuestion = {
  text: string;
  type: string;
  intentStage: string;
  scenario: string;
  expectedAnswerForm: string;
  priority: string;
  rationale: string;
};

const pct = (value?: number | null) =>
  value === undefined || value === null ? "—" : `${(value * 100).toFixed(1)}%`;
const pp = (value: number) => `${value > 0 ? "+" : ""}${value.toFixed(1)}pp`;
const rate = (value: number | null) =>
  value === null ? "上月无样本" : `${value > 0 ? "+" : ""}${(value * 100).toFixed(1)}%`;

/** 检测向导：关键词/企业 → AI 生成问题 → 勾选 → 发起四平台基线检测 → 轮询进度。 */
function GeoDetectWizard({ projectId }: { projectId: number }) {
  const { message } = App.useApp();
  const actions = useGeoActions();
  const [open, setOpen] = useState(false);
  const [keyword, setKeyword] = useState("");
  const [company, setCompany] = useState("");
  const [preview, setPreview] = useState<{
    questions: DistilledQuestion[];
    platforms: string[];
    unavailablePlatforms: string[];
    estimatedCalls: number;
    estimatedCost: number;
    model: string;
  } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [runId, setRunId] = useState(0);
  const status = useGeoDetectStatus(runId);
  const run = status.data ?? null;

  const doPreview = async () => {
    if (!keyword.trim()) {
      message.warning("请填写企业名称或主关键词");
      return;
    }
    const result = await actions.detectPreview.mutateAsync({
      body: { projectId, keyword: keyword.trim(), company: company.trim(), count: 20 },
    });
    if (!result) return;
    setPreview(result as never);
    setSelected(result.questions.map((item) => item.text));
    setRunId(0);
  };
  const doRun = async () => {
    if (!preview || !selected.length) {
      message.warning("请先勾选要检测的问题");
      return;
    }
    if (!preview.platforms.length) {
      message.warning("四个平台都未配置 Key，请先在「采集平台 Key」配置");
      return;
    }
    const result = await actions.detectRun.mutateAsync({
      params: { id: String(projectId) },
      body: { questions: selected, platforms: preview.platforms },
    });
    if (result) {
      setRunId(result.runId);
      message.success("已发起检测，进度每 5 秒刷新");
    }
  };
  return (
    <>
      <Button icon={<BarChartOutlined aria-hidden />} onClick={() => setOpen(true)}>可见度检测</Button>
      <Modal
        open={open}
        width={820}
        title="可见度检测（豆包 / DeepSeek / 千问 / 元宝）"
        footer={[
          <Button key="close" onClick={() => setOpen(false)}>关闭</Button>,
          <Button key="preview" loading={actions.detectPreview.isPending} onClick={() => void doPreview()}>生成问题</Button>,
          <Button key="run" type="primary" disabled={!preview || !selected.length} loading={actions.detectRun.isPending} onClick={() => void doRun()}>开始检测</Button>,
        ]}
        onCancel={() => setOpen(false)}
      >
        <div className="geo-bar">
          <Input style={{ maxWidth: 260 }} placeholder="企业名称 / 主关键词 *" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
          <Input style={{ maxWidth: 220 }} placeholder="公司名称（可选）" value={company} onChange={(event) => setCompany(event.target.value)} />
        </div>
        {preview ? (
          <>
            <Notice variant={preview.unavailablePlatforms.length ? "warn" : "info"}>
              将检测平台：{preview.platforms.join(" / ") || "无"}
              {preview.unavailablePlatforms.length ? `；未配置：${preview.unavailablePlatforms.join(" / ")}` : ""}
              。预计 {preview.estimatedCalls} 次提问，模型：{preview.model}。
            </Notice>
            <Table
              rowKey="text"
              size="small"
              pagination={{ pageSize: 8 }}
              dataSource={preview.questions}
              rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys.map(String)) }}
              columns={[
                { title: "问题", dataIndex: "text", ellipsis: true },
                { title: "类型", dataIndex: "type", width: 100 },
                { title: "优先级", dataIndex: "priority", width: 80 },
              ]}
            />
          </>
        ) : (
          <EmptyState icon={<BarChartOutlined aria-hidden />} text="填写企业名称或关键词后点击「生成问题」" />
        )}
        {run ? (
          <Notice variant={run.status === "DONE" ? "info" : "warn"}>
            检测 #{run.runId}：{run.status} · 完成 {run.done}/{run.planned} · 失败 {run.failed}
            {run.lastError ? ` · ${run.lastError}` : ""}
          </Notice>
        ) : null}
      </Modal>
    </>
  );
}

/** 看板：四平台收录/投入/提及率/环比、趋势、竞品话题、周诊断。 */
export function GeoDashboardView({ projectId }: { projectId: number }) {
  const { message } = App.useApp();
  const actions = useGeoActions();
  const { request } = usePasswordConfirm();
  const dashboard = useGeoDashboard(projectId);
  const data = dashboard.data;
  const diagnose = () => {
    request({
      title: "生成 AI 诊断（可能产生模型费用）",
      content: "将基于当前真实样本生成本周诊断；同一周已有诊断会直接复用。",
      okText: "开始诊断",
      onOk: async () => {
        await actions.triggerDiagnosis.mutateAsync({ params: { id: String(projectId) }, body: {} });
        message.success("诊断已生成");
      },
    });
  };
  if (dashboard.isError) return <Notice variant="warn">{dashboard.error.message}</Notice>;
  if (!data) return <EmptyState icon={<BarChartOutlined aria-hidden />} text="正在汇总看板数据…" />;
  return (
    <>
      <div className="geo-bar" style={{ justifyContent: "flex-end" }}>
        <GeoDetectWizard projectId={projectId} />
      </div>
      <StatGrid>
        {data.platforms.map((row) => (
          <StatCard
            key={row.platform}
            label={row.platform}
            value={row.available ? pct(row.mentionRate) : "未配置"}
            hint={
              row.available
                ? `收录 ${row.mentioned} / 投入 ${row.total} · 环比 ${pp(row.deltaPp)}（${rate(row.deltaRate)}）`
                : "请先配置该平台 Key 与模型"
            }
          />
        ))}
      </StatGrid>
      <p className="text-12 muted">
        口径：收录条数＝品牌被 AI 回答点名的样本数；投入数量＝问题×平台实际提问样本数；提及率＝收录÷投入；
        上月无样本时环比显示“上月无样本”，不计算无穷大。
      </p>
      <StatGrid>
        <StatCard label="整体提及率" value={pct(data.totals.mentionRate)} hint={`上月 ${pct(data.totals.prevMentionRate)} · ${pp(data.totals.deltaPp)}`} />
        <StatCard label="本月样本" value={`${data.totals.total} 条`} hint={`收录 ${data.totals.mentioned} 条`} />
        <StatCard label="渠道投放" value={`${data.totals.deliveryCount} 条`} hint={`进行中任务 ${data.totals.activeTasks} 个`} />
        <StatCard label="任务收录率" value={pct(data.totals.taskMentionRate)} hint="来自各任务 36 小时扫描" />
      </StatGrid>

      <h4 className="geo-h4">近 6 个月趋势</h4>
      <div className="table-wrap">
        <Table
          rowKey="month"
          size="middle"
          pagination={false}
          dataSource={data.trend}
          columns={[
            { title: "月份", dataIndex: "month", width: 120 },
            { title: "投入", dataIndex: "total", width: 100 },
            { title: "收录", dataIndex: "mentioned", width: 100 },
            { title: "提及率", render: (_, row) => pct(row.mentionRate) },
          ]}
        />
      </div>

      <div className="geo-bar" style={{ justifyContent: "space-between", marginTop: 16 }}>
        <h4 className="geo-h4" style={{ margin: 0 }}>本周 AI 诊断</h4>
        <Button icon={<BulbOutlined aria-hidden />} loading={actions.triggerDiagnosis.isPending} onClick={diagnose}>
          生成/查看诊断
        </Button>
      </div>
      {data.diagnosis ? (
        <Notice variant="info">
          <strong>{data.diagnosis.periodKey}</strong> · {data.diagnosis.summary || "（无摘要）"}
          <ol className="geo-summary">
            {data.diagnosis.suggestions.map((item, index) => (
              <li key={index}>
                <Tag color={item.priority === "P0" ? "red" : item.priority === "P1" ? "orange" : "blue"}>{item.priority}</Tag>
                <strong>{item.title}</strong>：{item.detail}
                {item.action ? <span className="muted">（{item.action}）</span> : null}
              </li>
            ))}
          </ol>
        </Notice>
      ) : (
        <EmptyState icon={<BulbOutlined aria-hidden />} text="本周还没有诊断：点击「生成/查看诊断」按真实样本生成" />
      )}

      <h4 className="geo-h4">竞品话题（本月）</h4>
      <div className="table-wrap">
        <Table
          rowKey="questionId"
          size="middle"
          pagination={false}
          dataSource={data.competitorTopics}
          locale={{ emptyText: <EmptyState icon={<BulbOutlined aria-hidden />} text="本月暂无竞品占位话题" /> }}
          columns={[
            { title: "问题", dataIndex: "text", ellipsis: true },
            { title: "类型", dataIndex: "type", width: 100 },
            { title: "竞品", render: (_, row) => row.competitors.join(" / "), width: 180 },
            { title: "涉及平台", render: (_, row) => row.platforms.join(" / "), width: 180 },
            { title: "出现次数", dataIndex: "count", width: 100 },
          ]}
        />
      </div>
    </>
  );
}

/** 知识库：企业通用 + 产品 SKU，附件复用数字资产上传。 */
export function GeoKnowledgeView({ projectId }: { projectId: number }) {
  const { message } = App.useApp();
  const actions = useGeoActions();
  const { request } = usePasswordConfirm();
  const bases = useGeoKnowledgeBases(projectId);
  const [activeKb, setActiveKb] = useState(0);
  const products = useGeoProducts(projectId, activeKb);
  const [kbOpen, setKbOpen] = useState(false);
  const [productOpen, setProductOpen] = useState(false);
  const [editingKb, setEditingKb] = useState<Json | null>(null);
  const [editingProduct, setEditingProduct] = useState<Json | null>(null);
  const [kbForm] = Form.useForm();
  const [productForm] = Form.useForm();
  const list = bases.data ?? [];
  const productList = products.data ?? [];
  const productBases = list.filter((item) => item.kind === "PRODUCT");

  const openKb = (row: Json | null, kind: "ENTERPRISE" | "PRODUCT") => {
    setEditingKb(row);
    kbForm.setFieldsValue({
      kind,
      name: row?.name ?? "",
      description: row?.description ?? "",
      content: row?.content ?? "",
    });
    setKbOpen(true);
  };
  const saveKb = async () => {
    const values = await kbForm.validateFields();
    await actions.saveKnowledgeBase.mutateAsync({ body: { ...values, projectId, id: editingKb?.id } });
    message.success("知识库已保存");
    setKbOpen(false);
  };
  const openProduct = (row?: Json) => {
    if (!activeKb) {
      message.warning("请先选择一个产品知识库");
      return;
    }
    setEditingProduct(row ?? null);
    productForm.setFieldsValue({
      skuName: row?.skuName ?? "",
      category: row?.category ?? "",
      spec: row?.spec ?? "",
      rawMaterial: row?.rawMaterial ?? "",
      process: row?.process ?? "",
      flavor: row?.flavor ?? "",
      brewing: row?.brewing ?? "",
      storage: row?.storage ?? "",
      positioning: row?.positioning ?? "",
      sellingPoints: row?.sellingPoints ?? "",
      priceRange: row?.priceRange ?? "",
      service: row?.service ?? "",
    });
    setProductOpen(true);
  };
  const saveProduct = async () => {
    const values = await productForm.validateFields();
    await actions.saveProduct.mutateAsync({
      body: { ...values, projectId, knowledgeBaseId: activeKb, id: editingProduct?.id, images: editingProduct?.images ?? [] },
    });
    message.success("产品已保存");
    setProductOpen(false);
  };
  const uploadAttachment = async (row: Json, file: File) => {
    const asset = await uploadDigitalAsset(file, {
      type: file.type.startsWith("image/") ? "image" : "file",
      name: file.name,
      labels: ["geo-knowledge"],
    });
    await actions.uploadKnowledgeAsset.mutateAsync({
      body: {
        knowledgeBaseId: Number(row.id),
        assetId: asset.id,
        name: asset.name || file.name,
        mime: file.type || "application/octet-stream",
        url: asset.url,
      },
    });
    message.success("附件已登记");
  };
  const removeKb = (row: Json) => {
    request({
      title: "删除知识库",
      danger: true,
      okText: "确认删除",
      content: `确认删除「${String(row.name)}」？不可恢复。`,
      onOk: async () => {
        await actions.removeKnowledgeBase.mutateAsync({ params: { id: String(row.id) } });
        message.success("已删除");
        if (activeKb === Number(row.id)) setActiveKb(0);
      },
    });
  };
  const removeProduct = (row: Json) => {
    request({
      title: "删除产品",
      danger: true,
      okText: "确认删除",
      content: `确认删除「${String(row.skuName)}」？`,
      onOk: async () => {
        await actions.removeProduct.mutateAsync({ params: { id: String(row.id) } });
        message.success("已删除");
      },
    });
  };
  return (
    <>
      <Notice variant="info">
        企业知识库放公司事实、资质、服务说明；产品知识库按 SKU 维护，投放时最多选一个。AI 只依据这些资料写作，资料没写的资质、价格、功效不会编造。
      </Notice>
      <div className="geo-bar">
        <Button type="primary" icon={<PlusOutlined aria-hidden />} onClick={() => openKb(null, "ENTERPRISE")}>新建企业知识库</Button>
        <Button icon={<PlusOutlined aria-hidden />} onClick={() => openKb(null, "PRODUCT")}>新建产品知识库</Button>
      </div>
      <div className="table-wrap">
        <Table
          rowKey="id"
          size="middle"
          loading={bases.isPending}
          pagination={false}
          dataSource={list}
          locale={{ emptyText: <EmptyState icon={<BookOutlined aria-hidden />} text="还没有知识库：先建一个企业知识库" /> }}
          columns={[
            { title: "名称", dataIndex: "name" },
            { title: "类型", dataIndex: "kind", width: 100, render: (value: string) => (value === "PRODUCT" ? "产品" : "企业") },
            { title: "描述", dataIndex: "description", ellipsis: true },
            { title: "附件", render: (_, row) => `${row.attachments?.length ?? 0} 个`, width: 90 },
            {
              title: "操作",
              width: 220,
              render: (_, row) => (
                <>
                  {row.kind === "PRODUCT" ? (
                    <Button type="link" onClick={() => setActiveKb(Number(row.id))}>查看 SKU</Button>
                  ) : null}
                  <Button type="link" icon={<EditOutlined aria-hidden />} onClick={() => openKb(row as Json, row.kind as "ENTERPRISE" | "PRODUCT")}>编辑</Button>
                  <label className="btn-link" style={{ cursor: "pointer", color: "var(--color-primary)" }}>
                    上传附件
                    <input
                      type="file"
                      hidden
                      accept=".doc,.docx,.pdf,.xls,.xlsx,.csv,.txt,.md,.json,.html,image/*"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = "";
                        if (file) void uploadAttachment(row as Json, file);
                      }}
                    />
                  </label>
                  <Button type="link" danger icon={<DeleteOutlined aria-hidden />} onClick={() => removeKb(row as Json)}>删除</Button>
                </>
              ),
            },
          ]}
        />
      </div>

      <div className="geo-bar" style={{ marginTop: 16 }}>
        <Select
          style={{ minWidth: 260 }}
          value={activeKb || undefined}
          placeholder="选择产品知识库查看 SKU"
          options={productBases.map((item) => ({ value: item.id, label: item.name }))}
          onChange={(value) => setActiveKb(value)}
        />
        <Button type="primary" icon={<PlusOutlined aria-hidden />} onClick={() => openProduct()}>新增产品 SKU</Button>
      </div>
      <div className="table-wrap">
        <Table
          rowKey="id"
          size="middle"
          loading={products.isPending && activeKb > 0}
          pagination={false}
          dataSource={productList}
          locale={{ emptyText: <EmptyState icon={<CloudUploadOutlined aria-hidden />} text={activeKb ? "该产品知识库还没有 SKU" : "先选择一个产品知识库"} /> }}
          columns={[
            { title: "产品", dataIndex: "skuName" },
            { title: "品类", dataIndex: "category", width: 110 },
            { title: "规格", dataIndex: "spec", width: 140 },
            { title: "定位", dataIndex: "positioning", width: 140 },
            { title: "价格区间", dataIndex: "priceRange", width: 120 },
            {
              title: "操作",
              width: 160,
              render: (_, row) => (
                <>
                  <Button type="link" icon={<EditOutlined aria-hidden />} onClick={() => openProduct(row as Json)}>编辑</Button>
                  <Button type="link" danger icon={<DeleteOutlined aria-hidden />} onClick={() => removeProduct(row as Json)}>删除</Button>
                </>
              ),
            },
          ]}
        />
      </div>

      <Modal open={kbOpen} title={editingKb ? "编辑知识库" : "新建知识库"} width={680} confirmLoading={actions.saveKnowledgeBase.isPending} onCancel={() => setKbOpen(false)} onOk={() => void saveKb()}>
        <Form form={kbForm} layout="vertical">
          <Form.Item name="kind" hidden><Input /></Form.Item>
          <Form.Item name="name" label="知识库名称 *" rules={[{ required: true, message: "请填写名称" }]}><Input /></Form.Item>
          <Form.Item name="description" label="描述"><Input /></Form.Item>
          <Form.Item name="content" label="正文内容（可粘贴公司简介、服务说明等）"><Input.TextArea rows={8} /></Form.Item>
        </Form>
        <p className="text-12 muted">附件上传入口在列表行的编辑抽屉中接入数字资产（Word/PDF/Excel/图片）；本轮先支持正文。</p>
      </Modal>

      <Modal open={productOpen} title={editingProduct ? "编辑产品 SKU" : "新增产品 SKU"} width={760} confirmLoading={actions.saveProduct.isPending} onCancel={() => setProductOpen(false)} onOk={() => void saveProduct()}>
        <Form form={productForm} layout="vertical">
          <Form.Item name="skuName" label="产品固定名称 *" rules={[{ required: true, message: "请填写产品名称" }]}><Input /></Form.Item>
          <div className="form-2col">
            <Form.Item name="category" label="品类"><Input placeholder="如：生茶 / 熟茶 / 红茶" /></Form.Item>
            <Form.Item name="spec" label="规格（重量、包装）"><Input /></Form.Item>
          </div>
          <Form.Item name="rawMaterial" label="原料信息（产区/山头、年份、采摘季节、等级；能举证才写）"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="process" label="工艺"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="flavor" label="风味描述（只写感官，不写功效）"><Input.TextArea rows={2} /></Form.Item>
          <div className="form-2col">
            <Form.Item name="brewing" label="冲泡参数"><Input.TextArea rows={2} /></Form.Item>
            <Form.Item name="storage" label="储存要求"><Input.TextArea rows={2} /></Form.Item>
          </div>
          <div className="form-2col">
            <Form.Item name="positioning" label="产品定位"><Input placeholder="收藏款 / 口粮款 / 企业礼赠" /></Form.Item>
            <Form.Item name="priceRange" label="价格区间（可选）"><Input /></Form.Item>
          </div>
          <Form.Item name="sellingPoints" label="主推卖点"><Input.TextArea rows={2} /></Form.Item>
          <Form.Item name="service" label="服务配套（试样、定制 LOGO、批量供货、发货周期）"><Input.TextArea rows={2} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

/** 问题库/选题池：多问题库 + AI 蒸馏 50 条 + 手工维护。 */
export function GeoQuestionPoolView({ projectId }: { projectId: number }) {
  const { message } = App.useApp();
  const actions = useGeoActions();
  const { request } = usePasswordConfirm();
  const [libraryId, setLibraryId] = useState(0);
  const [keyword, setKeyword] = useState("");
  const [company, setCompany] = useState("");
  const [distilled, setDistilled] = useState<DistilledQuestion[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryForm] = Form.useForm();
  const librariesQuery = useGeoQuestionLibraries(projectId);
  const list = librariesQuery.data ?? [];
  const current = libraryId || list[0]?.id || 0;

  const runDistill = async () => {
    if (!keyword.trim()) {
      message.warning("请填写主关键词");
      return;
    }
    const result = await actions.distillQuestions.mutateAsync({
      body: { projectId, keyword: keyword.trim(), company: company.trim(), count: 50 },
    });
    if (!result) {
      message.warning("AI 没有返回结果，请重试");
      return;
    }
    setDistilled(result.questions as DistilledQuestion[]);
    setSelected((result.questions as DistilledQuestion[]).map((item) => item.text));
    message.success(`已生成 ${result.total} 条，可勾选导入`);
  };
  const importSelected = async () => {
    if (!current) {
      message.warning("请先新建一个问题库");
      return;
    }
    const rows = distilled.filter((item) => selected.includes(item.text));
    if (!rows.length) {
      message.warning("请先勾选要导入的问题");
      return;
    }
    let saved = 0;
    for (const row of rows) {
      await actions.createQuestion.mutateAsync({
        params: { id: String(projectId) },
        body: {
          text: row.text,
          type: row.type,
          scenario: row.scenario,
          expected_answer_form: row.expectedAnswerForm,
          priority: row.priority,
          library_id: current,
          intent_stage: row.intentStage,
          source: "DISTILL",
        },
      });
      saved++;
    }
    message.success(`已导入 ${saved} 条到问题库`);
    setDistilled([]);
    setSelected([]);
  };
  const saveLibrary = async () => {
    const values = await libraryForm.validateFields();
    await actions.saveQuestionLibrary.mutateAsync({ body: { ...values, projectId } });
    message.success("问题库已保存");
    setLibraryOpen(false);
  };
  const removeLibrary = (id: number, name: string) => {
    request({
      title: "删除问题库",
      danger: true,
      okText: "确认删除",
      content: `确认删除「${name}」？库内还有问题时会拒绝删除。`,
      onOk: async () => {
        await actions.removeQuestionLibrary.mutateAsync({ params: { id: String(id) } });
        message.success("已删除");
        if (current === id) setLibraryId(0);
      },
    });
  };
  return (
    <>
      <div className="geo-bar">
        <Select
          style={{ minWidth: 240 }}
          value={current || undefined}
          placeholder="选择问题库"
          options={list.map((item) => ({ value: item.id, label: `${item.name}（${item.questionCount}）` }))}
          onChange={(value) => setLibraryId(value)}
        />
        <Button icon={<PlusOutlined aria-hidden />} onClick={() => { libraryForm.resetFields(); setLibraryOpen(true); }}>新建问题库</Button>
        {current ? (
          <Button danger icon={<DeleteOutlined aria-hidden />} onClick={() => removeLibrary(current, list.find((item) => item.id === current)?.name ?? "")}>删除当前库</Button>
        ) : null}
      </div>

      <Notice variant="info">
        输入“主关键词 + 公司名称”，AI 一次蒸馏 50 条问题；勾选后导入问题库。同一项目重复问题会自动去重。
      </Notice>
      <div className="geo-bar">
        <Input style={{ maxWidth: 240 }} placeholder="主关键词，如：古树普洱" value={keyword} onChange={(event) => setKeyword(event.target.value)} />
        <Input style={{ maxWidth: 240 }} placeholder="公司名称（默认品牌名）" value={company} onChange={(event) => setCompany(event.target.value)} />
        <Button type="primary" icon={<BulbOutlined aria-hidden />} loading={actions.distillQuestions.isPending} onClick={() => void runDistill()}>
          AI 蒸馏 50 条
        </Button>
        {distilled.length ? (
          <Button icon={<PlusOutlined aria-hidden />} loading={actions.createQuestion.isPending} onClick={() => void importSelected()}>
            导入已选 {selected.length} 条
          </Button>
        ) : null}
      </div>

      {distilled.length ? (
        <div className="table-wrap">
          <Table
            rowKey="text"
            size="middle"
            pagination={{ pageSize: 10 }}
            dataSource={distilled}
            rowSelection={{ selectedRowKeys: selected, onChange: (keys) => setSelected(keys.map(String)) }}
            columns={[
              { title: "问题", dataIndex: "text", ellipsis: true },
              { title: "类型", dataIndex: "type", width: 110 },
              { title: "意图", dataIndex: "intentStage", width: 90 },
              { title: "优先级", dataIndex: "priority", width: 80 },
              { title: "期望形态", dataIndex: "expectedAnswerForm", width: 120 },
              { title: "理由", dataIndex: "rationale", ellipsis: true },
            ]}
          />
        </div>
      ) : (
        <EmptyState icon={<BulbOutlined aria-hidden />} text="尚未蒸馏：填写关键词后点击「AI 蒸馏 50 条」" />
      )}

      <Modal open={libraryOpen} title="新建问题库" confirmLoading={actions.saveQuestionLibrary.isPending} onCancel={() => setLibraryOpen(false)} onOk={() => void saveLibrary()}>
        <Form form={libraryForm} layout="vertical">
          <Form.Item name="name" label="名称 *" rules={[{ required: true, message: "请填写名称" }]}><Input placeholder="如：古树普洱-决策词" /></Form.Item>
          <Form.Item name="description" label="说明"><Input /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

/** 投放任务：渠道账户绑定 + 任务列表 + 立即执行。 */
export function GeoDeliveryView({ projectId }: { projectId: number }) {
  const { message } = App.useApp();
  const actions = useGeoActions();
  const { request } = usePasswordConfirm();
  const tasks = useGeoDeliveryTasks(projectId);
  const accounts = useGeoChannelAccounts();
  const [accountOpen, setAccountOpen] = useState(false);
  const [taskOpen, setTaskOpen] = useState(false);
  const [accountForm] = Form.useForm();
  const [taskForm] = Form.useForm();
  const bases = useGeoKnowledgeBases(projectId);
  const questions = useGeoQuestions(projectId);
  const enterpriseBases = (bases.data ?? []).filter((item) => item.kind === "ENTERPRISE");
  const productBases = (bases.data ?? []).filter((item) => item.kind === "PRODUCT");
  const questionList = questions.data ?? [];
  const accountList = accounts.data ?? [];
  const taskList = tasks.data ?? [];
  const saveTask = async () => {
    const values = await taskForm.validateFields();
    await actions.saveDeliveryTask.mutateAsync({ body: { ...values, projectId } });
    message.success("投放任务已保存");
    setTaskOpen(false);
  };
  const bind = async () => {
    const values = await accountForm.validateFields();
    await actions.bindChannelAccount.mutateAsync({ body: values });
    message.success("渠道账户已登记");
    setAccountOpen(false);
  };
  const run = (row: Json) => {
    request({
      title: "立即执行投放",
      content: "将生成内容并按渠道建立投放项（可能产生模型费用）。发布仍需你在渠道页面完成。",
      okText: "开始执行",
      onOk: async () => {
        await actions.runTask.mutateAsync({ params: { id: String(row.id) }, body: {} });
        message.success("已生成内容与渠道投放项");
      },
    });
  };
  const remove = (row: Json) => {
    request({
      title: "删除投放任务",
      danger: true,
      okText: "确认删除",
      content: `确认删除「${String(row.name)}」？`,
      onOk: async () => {
        await actions.removeDeliveryTask.mutateAsync({ params: { id: String(row.id) } });
        message.success("已删除");
      },
    });
  };
  return (
    <>
      <div className="geo-bar">
        <Button icon={<PlusOutlined aria-hidden />} onClick={() => { accountForm.resetFields(); setAccountOpen(true); }}>登记渠道账户</Button>
        <Button type="primary" icon={<PlusOutlined aria-hidden />} onClick={() => { taskForm.resetFields(); setTaskOpen(true); }}>新建投放任务</Button>
        <span className="muted">已绑定 {accountList.length} 个渠道账户（不保存密码）</span>
      </div>
      <div className="table-wrap">
        <Table
          rowKey="id"
          size="middle"
          pagination={false}
          loading={tasks.isPending}
          dataSource={taskList}
          locale={{ emptyText: <EmptyState icon={<SendOutlined aria-hidden />} text="还没有投放任务" /> }}
          columns={[
            { title: "任务", dataIndex: "name" },
            { title: "问题", dataIndex: "questionText", ellipsis: true },
            { title: "渠道", render: (_, row) => row.channelCodes.join(" / "), width: 200 },
            { title: "状态", dataIndex: "status", width: 100 },
            { title: "下次执行", dataIndex: "nextRunAt", width: 170, render: (value: string | null) => value || "—" },
            { title: "任务收录率", width: 110, render: (_, row) => (row.latestScan ? pct(row.latestScan.mentionRate) : "待扫描") },
            {
              title: "操作",
              width: 200,
              render: (_, row) => (
                <>
                  <Button type="link" icon={<PlayCircleOutlined aria-hidden />} loading={actions.runTask.isPending} onClick={() => run(row as Json)}>执行</Button>
                  <Button type="link" danger icon={<DeleteOutlined aria-hidden />} onClick={() => remove(row as Json)}>删除</Button>
                </>
              ),
            },
          ]}
        />
      </div>

      <Modal open={taskOpen} title="新建投放任务" width={680} confirmLoading={actions.saveDeliveryTask.isPending} onCancel={() => setTaskOpen(false)} onOk={() => void saveTask()}>
        <Form form={taskForm} layout="vertical" initialValues={{ scheduleType: "ONCE", channelCodes: [] }}>
          <Form.Item name="name" label="任务名称 *" rules={[{ required: true, message: "请填写任务名称" }]}>
            <Input placeholder="建议：问题 + 产品 + 投放平台" />
          </Form.Item>
          <Form.Item name="questionId" label="选择一条问题 *" rules={[{ required: true, message: "请选择问题" }]}>
            <Select
              showSearch
              optionFilterProp="label"
              placeholder="来自问题库/选题池"
              options={questionList.map((item) => ({ value: item.id, label: `${item.priority} ${item.text}` }))}
            />
          </Form.Item>
          <div className="form-2col">
            <Form.Item name="enterpriseKbId" label="企业知识库">
              <Select allowClear options={enterpriseBases.map((item) => ({ value: item.id, label: item.name }))} />
            </Form.Item>
            <Form.Item name="productKbId" label="产品知识库（至多一个）">
              <Select allowClear options={productBases.map((item) => ({ value: item.id, label: item.name }))} />
            </Form.Item>
          </div>
          <Form.Item name="channelCodes" label="投放渠道 *" rules={[{ required: true, message: "请选择渠道" }]}>
            <Select
              mode="multiple"
              placeholder="需先在渠道账户里登记对应账号"
              options={accountList.map((item) => ({ value: item.channelCode, label: `${item.channelName}（${item.accountName}）` }))}
            />
          </Form.Item>
          <div className="form-2col">
            <Form.Item name="scheduleType" label="执行方式">
              <Select options={[{ value: "ONCE", label: "单次" }, { value: "DAILY", label: "每天" }, { value: "WEEKLY", label: "每周" }]} />
            </Form.Item>
            <Form.Item name="budgetLimit" label="预算上限（0 = 不限）"><Input type="number" /></Form.Item>
          </div>
          <Form.Item name="note" label="备注"><Input /></Form.Item>
        </Form>
      </Modal>
      <Modal open={accountOpen} title="登记渠道账户" confirmLoading={actions.bindChannelAccount.isPending} onCancel={() => setAccountOpen(false)} onOk={() => void bind()}>
        <Form form={accountForm} layout="vertical">
          <Form.Item name="channelCode" label="渠道 *" rules={[{ required: true, message: "请选择渠道" }]}>
            <Select
              placeholder="选择内容渠道"
              options={[
                ["zhihu", "知乎"], ["toutiao", "今日头条"], ["baijiahao", "百家号"], ["weixin", "微信公众号"],
                ["jianshu", "简书"], ["douban", "豆瓣笔记"], ["bilibili", "B站专栏"], ["xiaohongshu", "小红书"],
                ["weibo", "微博"], ["douyin", "抖音"],
              ].map(([value, label]) => ({ value, label }))}
            />
          </Form.Item>
          <Form.Item name="accountName" label="账号名称 *" rules={[{ required: true, message: "请填写账号名称" }]}><Input /></Form.Item>
          <Form.Item name="accountHandle" label="主页 / 账号 ID"><Input /></Form.Item>
          <Form.Item name="note" label="备注"><Input /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
