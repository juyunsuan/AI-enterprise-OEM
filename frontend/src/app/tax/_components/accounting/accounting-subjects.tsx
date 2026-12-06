"use client";

import { App, Button, Form, Input, InputNumber, Modal, Select, Space, Table, Tag } from "antd";
import type { TableProps } from "antd";
import { useEffect, useMemo, useState } from "react";
import { accountingApi } from "@/api/accounting";
import { useOperationMutation } from "@/query/business";
import { presentMutationError } from "@/query/errors";
import {
  useAccountingAuxItems,
  useAccountingOpenings,
  useAccountingProfile,
  useAccountingSubjects,
} from "@/query/accounting";
import { EmptyState, Notice, Panel, PillTabs } from "@/components/ui/panel";
import {
  AUX_LABELS,
  AUX_TYPES,
  CATEGORY_LABELS,
  DIRECTION_LABELS,
  amountText,
  accountingPeriod,
  type AccountingAuxItem,
  type AccountingSubject,
} from "./accounting-common";

export function SubjectsPanel({
  accountSetId,
  canWrite,
}: {
  accountSetId: number;
  canWrite: boolean;
}) {
  const { message } = App.useApp();
  const [kind, setKind] = useState("subjects");
  const [period, setPeriod] = useState(accountingPeriod());
  const profileQuery = useAccountingProfile(accountSetId);
  const subjectsQuery = useAccountingSubjects(accountSetId);
  const auxQuery = useAccountingAuxItems(accountSetId);
  const openingsQuery = useAccountingOpenings(accountSetId, period);
  const profile = profileQuery.data;
  const subjects = useMemo(() => subjectsQuery.data ?? [], [subjectsQuery.data]);
  const auxItems = useMemo(() => auxQuery.data ?? [], [auxQuery.data]);
  const openings = useMemo(() => openingsQuery.data ?? [], [openingsQuery.data]);
  const [subjectOpen, setSubjectOpen] = useState(false);
  const [editingSubject, setEditingSubject] = useState<AccountingSubject | null>(null);
  const [auxOpen, setAuxOpen] = useState(false);
  const [editingAux, setEditingAux] = useState<AccountingAuxItem | null>(null);
  const [subjectForm] = Form.useForm();
  const [auxForm] = Form.useForm();
  const [openingDraft, setOpeningDraft] = useState<Record<string, { debit: number; credit: number }>>({});

  const initMutation = useOperationMutation(
    (body: { accountSetId: number }) => accountingApi.initSubjects({ body }),
    ["accounting"],
  );
  const saveSubjectMutation = useOperationMutation(accountingApi.saveSubject, ["accounting"]);
  const removeSubjectMutation = useOperationMutation(accountingApi.removeSubject, ["accounting"]);
  const saveAuxMutation = useOperationMutation(accountingApi.saveAuxItem, ["accounting"]);
  const removeAuxMutation = useOperationMutation(accountingApi.removeAuxItem, ["accounting"]);
  const saveOpeningsMutation = useOperationMutation(accountingApi.saveOpenings, ["accounting"]);
  const confirmOpeningsMutation = useOperationMutation(accountingApi.confirmOpenings, ["accounting"]);

  useEffect(() => {
    if (profile?.startPeriod) setPeriod((current) => current || profile.startPeriod);
  }, [profile?.startPeriod]);

  useEffect(() => {
    const next: Record<string, { debit: number; credit: number }> = {};
    for (const subject of subjects) {
      if (!subject.isLeaf) continue;
      const row = openings.find((item) => item.subjectCode === subject.code);
      next[subject.code] = {
        debit: Number(row?.debit || 0),
        credit: Number(row?.credit || 0),
      };
    }
    setOpeningDraft(next);
  }, [subjects, openings]);

  const totalDebit = Object.values(openingDraft).reduce((sum, item) => sum + (Number(item.debit) || 0), 0);
  const totalCredit = Object.values(openingDraft).reduce((sum, item) => sum + (Number(item.credit) || 0), 0);
  const balanced = Math.abs(totalDebit - totalCredit) < 0.005;
  const openingLocked = Boolean(profile?.openingConfirmed);

  const openSubject = (row?: AccountingSubject) => {
    setEditingSubject(row || null);
    subjectForm.resetFields();
    subjectForm.setFieldsValue(
      row
        ? {
            code: row.code,
            name: row.name,
            category: row.category,
            direction: row.direction,
            parentCode: row.parentCode,
            auxTypes: row.auxTypes,
            enabled: row.enabled,
          }
        : { category: "ASSET", direction: "DEBIT", auxTypes: [], enabled: true },
    );
    setSubjectOpen(true);
  };

  const openAux = (row?: AccountingAuxItem) => {
    setEditingAux(row || null);
    auxForm.resetFields();
    auxForm.setFieldsValue(row ? { type: row.type, code: row.code, name: row.name, enabled: row.enabled } : { type: "DEPARTMENT", enabled: true });
    setAuxOpen(true);
  };

  const run = async (task: () => Promise<unknown>, text: string) => {
    try {
      await task();
      message.success(text);
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (value) => message.error(value));
    }
  };

  const subjectColumns: TableProps<AccountingSubject>["columns"] = [
    { title: "科目编码", dataIndex: "code", width: 120, render: (value: string) => <span className="mono">{value}</span> },
    { title: "科目名称", dataIndex: "name" },
    {
      title: "类别",
      dataIndex: "category",
      width: 110,
      render: (value: string) => <Tag>{CATEGORY_LABELS[value] || value}</Tag>,
    },
    {
      title: "方向",
      dataIndex: "direction",
      width: 70,
      render: (value: string) => DIRECTION_LABELS[value] || value,
    },
    {
      title: "辅助核算",
      dataIndex: "auxTypes",
      render: (value: string[]) =>
        value?.length ? value.map((item) => <Tag key={item}>{AUX_LABELS[item] || item}</Tag>) : <span className="muted">—</span>,
    },
    {
      title: "状态",
      dataIndex: "enabled",
      width: 80,
      render: (value: boolean) => (value ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
    },
    ...(canWrite
      ? [
          {
            title: "操作",
            width: 130,
            render: (_: unknown, row: AccountingSubject) => (
              <Space size={6}>
                <Button size="small" onClick={() => openSubject(row)}>编辑</Button>
                <Button
                  size="small"
                  danger
                  onClick={() =>
                    run(
                      () => removeSubjectMutation.mutateAsync({ body: { accountSetId, id: row.id } }),
                      "科目已删除",
                    )
                  }
                >
                  删除
                </Button>
              </Space>
            ),
          },
        ]
      : []),
  ];

  const auxColumns: TableProps<AccountingAuxItem>["columns"] = [
    { title: "类型", dataIndex: "type", width: 120, render: (value: string) => AUX_LABELS[value] || value },
    { title: "编码", dataIndex: "code", width: 120, render: (value: string) => <span className="mono">{value}</span> },
    { title: "名称", dataIndex: "name" },
    {
      title: "状态",
      dataIndex: "enabled",
      width: 80,
      render: (value: boolean) => (value ? <Tag color="green">启用</Tag> : <Tag>停用</Tag>),
    },
    ...(canWrite
      ? [
          {
            title: "操作",
            width: 130,
            render: (_: unknown, row: AccountingAuxItem) => (
              <Space size={6}>
                <Button size="small" onClick={() => openAux(row)}>编辑</Button>
                <Button
                  size="small"
                  danger
                  onClick={() =>
                    run(
                      () => removeAuxMutation.mutateAsync({ body: { accountSetId, id: row.id } }),
                      "辅助核算项已删除",
                    )
                  }
                >
                  删除
                </Button>
              </Space>
            ),
          },
        ]
      : []),
  ];

  const leafSubjects = subjects.filter((item) => item.isLeaf);
  const openingColumns: TableProps<AccountingSubject>["columns"] = [
    { title: "科目编码", dataIndex: "code", width: 110, render: (value: string) => <span className="mono">{value}</span> },
    { title: "科目名称", dataIndex: "name" },
    {
      title: "借方期初",
      width: 150,
      render: (_: unknown, row: AccountingSubject) => (
        <InputNumber
          min={0}
          precision={2}
          disabled={!canWrite || openingLocked}
          value={openingDraft[row.code]?.debit ?? 0}
          onChange={(value) =>
            setOpeningDraft((current) => ({
              ...current,
              [row.code]: { debit: Number(value || 0), credit: Number(current[row.code]?.credit || 0) },
            }))
          }
          style={{ width: "100%" }}
        />
      ),
    },
    {
      title: "贷方期初",
      width: 150,
      render: (_: unknown, row: AccountingSubject) => (
        <InputNumber
          min={0}
          precision={2}
          disabled={!canWrite || openingLocked}
          value={openingDraft[row.code]?.credit ?? 0}
          onChange={(value) =>
            setOpeningDraft((current) => ({
              ...current,
              [row.code]: { debit: Number(current[row.code]?.debit || 0), credit: Number(value || 0) },
            }))
          }
          style={{ width: "100%" }}
        />
      ),
    },
  ];

  return (
    <Panel
      title="科目与期初"
      titleBadge={`账套 ${accountSetId} · ${subjects.length} 个科目`}
      extra={
        canWrite && !subjects.length ? (
          <Button
            type="primary"
            loading={initMutation.isPending}
            onClick={() =>
              run(async () => {
                await initMutation.mutateAsync({ accountSetId });
                message.success("已按小企业会计准则初始化科目与辅助核算");
              }, "科目初始化完成")
            }
          >
            初始化科目
          </Button>
        ) : null
      }
    >
      {subjectsQuery.isError ? <Notice variant="error">{subjectsQuery.error.message}</Notice> : null}
      {!subjects.length ? (
        <Notice variant="warn">
          {canWrite
            ? "账套尚未初始化科目：点击右上角「初始化科目」写入小企业会计准则常用科目与七类辅助核算。"
            : "账套尚未初始化科目：等待签约服务商初始化后即可查看。"}
        </Notice>
      ) : (
        <PillTabs
          value={kind}
          onChange={setKind}
          items={[
            { key: "subjects", label: `会计科目（${subjects.length}）` },
            { key: "aux", label: `辅助核算（${auxItems.length}）` },
            { key: "opening", label: "期初余额" },
          ]}
        />
      )}

      {subjects.length && kind === "subjects" ? (
        <>
          {canWrite ? (
            <div style={{ marginBottom: 10 }}>
              <Button onClick={() => openSubject()}>＋ 新增科目</Button>
            </div>
          ) : null}
          <div className="table-wrap">
            <Table<AccountingSubject>
              rowKey="id"
              size="small"
              dataSource={subjects}
              pagination={false}
              columns={subjectColumns}
              scroll={{ x: "max-content" }}
              locale={{ emptyText: <EmptyState text="暂无科目" /> }}
            />
          </div>
        </>
      ) : null}

      {subjects.length && kind === "aux" ? (
        <>
          {canWrite ? (
            <div style={{ marginBottom: 10 }}>
              <Button onClick={() => openAux()}>＋ 新增辅助核算项</Button>
            </div>
          ) : null}
          <div className="table-wrap">
            <Table<AccountingAuxItem>
              rowKey="id"
              size="small"
              dataSource={auxItems}
              pagination={false}
              columns={auxColumns}
              locale={{ emptyText: <EmptyState text="暂无辅助核算项" /> }}
            />
          </div>
        </>
      ) : null}

      {subjects.length && kind === "opening" ? (
        <>
          <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginBottom: 10 }}>
            <span className="text-12 muted">期初期间</span>
            <Input
              style={{ width: 130 }}
              value={period}
              onChange={(event) => setPeriod(event.target.value)}
              placeholder="YYYY-MM"
            />
            <span className="text-12 muted">
              借方合计 <strong className="mono">{amountText(totalDebit)}</strong> · 贷方合计{" "}
              <strong className="mono">{amountText(totalCredit)}</strong> ·{" "}
              {balanced ? <Tag color="green">借贷平衡</Tag> : <Tag color="red">借贷不平</Tag>}
            </span>
            {openingLocked ? <Tag color="blue">期初已确认</Tag> : null}
            {canWrite && !openingLocked ? (
              <Space>
                <Button
                  type="primary"
                  loading={saveOpeningsMutation.isPending}
                  disabled={!balanced}
                  onClick={() =>
                    run(async () => {
                      await saveOpeningsMutation.mutateAsync({
                        body: {
                          accountSetId,
                          period,
                          rows: Object.entries(openingDraft)
                            .filter(([, item]) => item.debit > 0 || item.credit > 0)
                            .map(([subjectCode, item]) => ({
                              subjectCode,
                              debit: Number(item.debit) || 0,
                              credit: Number(item.credit) || 0,
                            })),
                        },
                      });
                    }, "期初余额已保存")
                  }
                >
                  保存期初
                </Button>
                <Button
                  loading={confirmOpeningsMutation.isPending}
                  disabled={!balanced}
                  onClick={() =>
                    run(
                      () => confirmOpeningsMutation.mutateAsync({ body: { accountSetId, period } }),
                      "期初已确认并锁定",
                    )
                  }
                >
                  确认并锁定
                </Button>
              </Space>
            ) : null}
          </div>
          <div className="table-wrap">
            <Table<AccountingSubject>
              rowKey="id"
              size="small"
              dataSource={leafSubjects}
              pagination={false}
              columns={openingColumns}
              scroll={{ x: "max-content" }}
              locale={{ emptyText: <EmptyState text="暂无末级科目" /> }}
            />
          </div>
          <p className="text-12 muted" style={{ marginTop: 8 }}>
            期初按科目汇总录入；辅助核算维度在凭证分录中体现。确认后期间锁定，后续调整需先反确认（本期暂不提供）。
          </p>
        </>
      ) : null}

      <Modal
        open={subjectOpen}
        title={editingSubject ? "编辑会计科目" : "新增会计科目"}
        okText="保存"
        onCancel={() => setSubjectOpen(false)}
        onOk={async () => {
          const values = await subjectForm.validateFields();
          await run(async () => {
            await saveSubjectMutation.mutateAsync({
              body: {
                id: editingSubject?.id,
                accountSetId,
                code: values.code,
                name: values.name,
                category: values.category,
                direction: values.direction,
                parentCode: values.parentCode || "",
                auxTypes: values.auxTypes || [],
                enabled: values.enabled !== false,
              },
            });
          }, "科目已保存");
          setSubjectOpen(false);
        }}
      >
        <Form form={subjectForm} layout="vertical">
          <Form.Item name="code" label="科目编码" rules={[{ required: true, message: "请填写科目编码" }]}>
            <Input placeholder="如 6602" />
          </Form.Item>
          <Form.Item name="name" label="科目名称" rules={[{ required: true, message: "请填写科目名称" }]}>
            <Input placeholder="如 管理费用" />
          </Form.Item>
          <div className="form-2col">
            <Form.Item name="category" label="科目类别" rules={[{ required: true }]}>
              <Select options={Object.entries(CATEGORY_LABELS).map(([value, label]) => ({ value, label }))} />
            </Form.Item>
            <Form.Item name="direction" label="余额方向" rules={[{ required: true }]}>
              <Select options={Object.entries(DIRECTION_LABELS).map(([value, label]) => ({ value, label }))} />
            </Form.Item>
          </div>
          <Form.Item name="parentCode" label="上级科目编码（可选）">
            <Input placeholder="留空为一级科目" />
          </Form.Item>
          <Form.Item name="auxTypes" label="辅助核算要求">
            <Select
              mode="multiple"
              options={AUX_TYPES.map((value) => ({ value, label: AUX_LABELS[value] }))}
              placeholder="不要求辅助核算可留空"
            />
          </Form.Item>
          <Form.Item name="enabled" label="启用">
            <Select options={[{ value: true, label: "启用" }, { value: false, label: "停用" }]} />
          </Form.Item>
        </Form>
      </Modal>

      <Modal
        open={auxOpen}
        title={editingAux ? "编辑辅助核算项" : "新增辅助核算项"}
        okText="保存"
        onCancel={() => setAuxOpen(false)}
        onOk={async () => {
          const values = await auxForm.validateFields();
          await run(async () => {
            await saveAuxMutation.mutateAsync({
              body: {
                id: editingAux?.id,
                accountSetId,
                type: values.type,
                code: values.code,
                name: values.name,
                enabled: values.enabled !== false,
              },
            });
          }, "辅助核算项已保存");
          setAuxOpen(false);
        }}
      >
        <Form form={auxForm} layout="vertical">
          <Form.Item name="type" label="类型" rules={[{ required: true }]}>
            <Select options={AUX_TYPES.map((value) => ({ value, label: AUX_LABELS[value] }))} />
          </Form.Item>
          <div className="form-2col">
            <Form.Item name="code" label="编码" rules={[{ required: true, message: "请填写编码" }]}>
              <Input placeholder="如 01" />
            </Form.Item>
            <Form.Item name="name" label="名称" rules={[{ required: true, message: "请填写名称" }]}>
              <Input placeholder="如 研发部" />
            </Form.Item>
          </div>
          <Form.Item name="enabled" label="启用">
            <Select options={[{ value: true, label: "启用" }, { value: false, label: "停用" }]} />
          </Form.Item>
        </Form>
      </Modal>
    </Panel>
  );
}