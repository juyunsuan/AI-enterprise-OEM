"use client";

import { App, Button, DatePicker, Input, InputNumber, Modal, Select, Space, Tag } from "antd";
import dayjs from "dayjs";
import { useEffect, useMemo, useState } from "react";
import { accountingApi } from "@/api/accounting";
import { useOperationMutation } from "@/query/business";
import { presentMutationError } from "@/query/errors";
import { Notice } from "@/components/ui/panel";
import {
  AUX_LABELS,
  amountText,
  todayString,
  type AccountingAuxItem,
  type AccountingSubject,
  type AccountingVoucher,
} from "./accounting-common";

type DraftEntry = {
  key: string;
  summary: string;
  subjectCode: string;
  debit: number;
  credit: number;
  aux: Record<string, string>;
  cashflowItem: string;
};

const CASHFLOW_OPTIONS = [
  { value: "", label: "不指定（按科目归集）" },
  { value: "OPERATING", label: "经营活动" },
  { value: "INVESTING", label: "投资活动" },
  { value: "FINANCING", label: "筹资活动" },
  { value: "OTHER", label: "其他" },
];

const blankEntry = (): DraftEntry => ({
  key: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
  summary: "",
  subjectCode: "",
  debit: 0,
  credit: 0,
  aux: {},
  cashflowItem: "",
});

export function VoucherEditor({
  open,
  accountSetId,
  subjects,
  auxItems,
  initial,
  onClose,
  onSaved,
}: {
  open: boolean;
  accountSetId: number;
  subjects: AccountingSubject[];
  auxItems: AccountingAuxItem[];
  initial?: AccountingVoucher | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { message } = App.useApp();
  const [date, setDate] = useState(todayString());
  const [word, setWord] = useState("记");
  const [summary, setSummary] = useState("");
  const [attachmentCount, setAttachmentCount] = useState(0);
  const [entries, setEntries] = useState<DraftEntry[]>([blankEntry(), blankEntry()]);
  const readOnly = initial?.status === "POSTED";

  const leafSubjects = useMemo(() => subjects.filter((item) => item.isLeaf && item.enabled), [subjects]);
  const subjectMap = useMemo(() => new Map(subjects.map((item) => [item.code, item])), [subjects]);

  useEffect(() => {
    if (!open) return;
    if (initial) {
      setDate(initial.voucherDate);
      setWord(initial.voucherWord);
      setSummary(initial.summary);
      setAttachmentCount(initial.attachmentCount);
      setEntries(
        initial.entries.map((entry) => ({
          key: `${entry.id}`,
          summary: entry.summary,
          subjectCode: entry.subjectCode,
          debit: Number(entry.debit) || 0,
          credit: Number(entry.credit) || 0,
          aux: { ...entry.aux },
          cashflowItem: entry.cashflowItem,
        })),
      );
    } else {
      setDate(todayString());
      setWord("记");
      setSummary("");
      setAttachmentCount(0);
      setEntries([blankEntry(), blankEntry()]);
    }
  }, [open, initial]);

  const saveMutation = useOperationMutation(accountingApi.saveVoucher, ["accounting"]);
  const totalDebit = entries.reduce((sum, entry) => sum + (Number(entry.debit) || 0), 0);
  const totalCredit = entries.reduce((sum, entry) => sum + (Number(entry.credit) || 0), 0);
  const balanced = Math.abs(totalDebit - totalCredit) < 0.005;

  const updateEntry = (key: string, patch: Partial<DraftEntry>) => {
    setEntries((current) => current.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)));
  };

  const save = async (status: "DRAFT" | "POSTED") => {
    try {
      await saveMutation.mutateAsync({
        body: {
          id: initial?.id,
          accountSetId,
          voucherWord: word,
          voucherDate: date,
          summary,
          attachmentCount,
          status,
          entries: entries
            .filter((entry) => entry.subjectCode && ((Number(entry.debit) || 0) > 0 || (Number(entry.credit) || 0) > 0))
            .map((entry) => ({
              summary: entry.summary,
              subjectCode: entry.subjectCode,
              debit: Number(entry.debit) || 0,
              credit: Number(entry.credit) || 0,
              aux: entry.aux,
              cashflowItem: entry.cashflowItem,
            })),
        },
      });
      message.success(status === "POSTED" ? "凭证已保存并过账" : "凭证草稿已保存");
      onSaved();
      onClose();
    } catch (error) {
      if (error instanceof Error) presentMutationError(error, (text) => message.error(text));
    }
  };

  return (
    <Modal
      open={open}
      width={1120}
      title={initial ? `凭证 ${initial.voucherWord}${initial.voucherNo}` : "新增记账凭证"}
      onCancel={onClose}
      footer={
        readOnly ? (
          <Button onClick={onClose}>关闭</Button>
        ) : (
          <Space>
            <span className="text-12 muted">
              借方 <strong className="mono">{amountText(totalDebit)}</strong> · 贷方{" "}
              <strong className="mono">{amountText(totalCredit)}</strong>{" "}
              {balanced ? <Tag color="green">平衡</Tag> : <Tag color="red">不平</Tag>}
            </span>
            <Button onClick={() => save("DRAFT")} loading={saveMutation.isPending}>保存草稿</Button>
            <Button type="primary" disabled={!balanced} onClick={() => save("POSTED")} loading={saveMutation.isPending}>
              保存并过账
            </Button>
          </Space>
        )
      }
    >
      {readOnly ? <Notice variant="info">该凭证已过账，仅供查看；如需修改请先反过账。</Notice> : null}
      <div className="form-2col" style={{ marginBottom: 10 }}>
        <div>
          <div className="text-12 muted">凭证日期</div>
          <DatePicker
            style={{ width: "100%" }}
            value={date ? dayjs(date) : null}
            disabled={readOnly}
            onChange={(value) => setDate(value ? value.format("YYYY-MM-DD") : todayString())}
          />
        </div>
        <div>
          <div className="text-12 muted">凭证字</div>
          <Select
            style={{ width: "100%" }}
            value={word}
            disabled={readOnly}
            onChange={setWord}
            options={["记", "收", "付", "转"].map((value) => ({ value, label: value }))}
          />
        </div>
        <div>
          <div className="text-12 muted">附单据数</div>
          <InputNumber
            style={{ width: "100%" }}
            min={0}
            value={attachmentCount}
            disabled={readOnly}
            onChange={(value) => setAttachmentCount(Number(value || 0))}
          />
        </div>
        <div>
          <div className="text-12 muted">凭证摘要</div>
          <Input value={summary} disabled={readOnly} onChange={(event) => setSummary(event.target.value)} placeholder="如：报销办公费" />
        </div>
      </div>

      <div className="table-wrap">
        <table className="data-table" style={{ width: "100%", minWidth: 980 }}>
          <thead>
            <tr>
              <th style={{ width: 300 }}>科目</th>
              <th style={{ width: 180 }}>摘要</th>
              <th style={{ width: 120 }}>借方</th>
              <th style={{ width: 120 }}>贷方</th>
              <th>辅助核算</th>
              <th style={{ width: 140 }}>现金流量项目</th>
              <th style={{ width: 60 }} />
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => {
              const subject = subjectMap.get(entry.subjectCode);
              const auxTypes = subject?.auxTypes || [];
              return (
                <tr key={entry.key}>
                  <td>
                    <Select
                      showSearch
                      style={{ width: "100%" }}
                      value={entry.subjectCode || undefined}
                      disabled={readOnly}
                      placeholder="选择末级科目"
                      optionFilterProp="label"
                      options={leafSubjects.map((item) => ({ value: item.code, label: `${item.code} ${item.name}` }))}
                      onChange={(value) => updateEntry(entry.key, { subjectCode: value, aux: {} })}
                    />
                  </td>
                  <td>
                    <Input
                      value={entry.summary}
                      disabled={readOnly}
                      onChange={(event) => updateEntry(entry.key, { summary: event.target.value })}
                      placeholder="分录摘要"
                    />
                  </td>
                  <td>
                    <InputNumber
                      style={{ width: "100%" }}
                      min={0}
                      precision={2}
                      value={entry.debit}
                      disabled={readOnly}
                      onChange={(value) => updateEntry(entry.key, { debit: Number(value || 0), credit: 0 })}
                    />
                  </td>
                  <td>
                    <InputNumber
                      style={{ width: "100%" }}
                      min={0}
                      precision={2}
                      value={entry.credit}
                      disabled={readOnly}
                      onChange={(value) => updateEntry(entry.key, { credit: Number(value || 0), debit: 0 })}
                    />
                  </td>
                  <td>
                    <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                      {auxTypes.length === 0 ? (
                        <span className="text-12 muted">—</span>
                      ) : (
                        auxTypes.map((type) => {
                          const options = auxItems
                            .filter((item) => item.type === type && item.enabled)
                            .map((item) => ({ value: item.code, label: `${item.code} ${item.name}` }));
                          return (
                            <div key={type} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                              <span className="text-12 muted" style={{ width: 58 }}>{AUX_LABELS[type] || type}</span>
                              <Select
                                size="small"
                                style={{ flex: 1 }}
                                value={entry.aux[type] || undefined}
                                disabled={readOnly}
                                placeholder="选择"
                                options={options}
                                onChange={(value) =>
                                  updateEntry(entry.key, { aux: { ...entry.aux, [type]: value } })
                                }
                                showSearch
                                optionFilterProp="label"
                              />
                            </div>
                          );
                        })
                      )}
                    </div>
                  </td>
                  <td>
                    <Select
                      size="small"
                      style={{ width: "100%" }}
                      value={entry.cashflowItem}
                      disabled={readOnly}
                      options={CASHFLOW_OPTIONS}
                      onChange={(value) => updateEntry(entry.key, { cashflowItem: value })}
                    />
                  </td>
                  <td>
                    {readOnly ? null : (
                      <Button
                        size="small"
                        danger
                        disabled={entries.length <= 2}
                        onClick={() => setEntries((current) => current.filter((item) => item.key !== entry.key))}
                      >
                        删
                      </Button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {readOnly ? null : (
        <div style={{ marginTop: 10 }}>
          <Button onClick={() => setEntries((current) => [...current, blankEntry()])}>＋ 增加分录</Button>
        </div>
      )}
    </Modal>
  );
}