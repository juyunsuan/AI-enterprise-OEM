"use client";

import { Button, InputNumber, Modal, Select, Table } from "antd";
import Link from "next/link";
import { useState } from "react";
import { Panel } from "@/components/ui/panel";
import { calcIndividualTax } from "./accounting-common";

type ToolKey =
  | "iit"
  | "depreciation"
  | "vat"
  | "stamp"
  | "social"
  | "subjects"
  | "templates"
  | "old-ledger"
  | "check";

const COMMON_SUBJECTS = [
  ["1001", "库存现金", "资产"],
  ["1002", "银行存款", "资产"],
  ["1122", "应收账款", "资产"],
  ["2202", "应付账款", "负债"],
  ["2211", "应付职工薪酬", "负债"],
  ["2221", "应交税费", "负债"],
  ["4001", "实收资本", "所有者权益"],
  ["4103", "本年利润", "所有者权益"],
  ["6001", "主营业务收入", "损益"],
  ["6401", "主营业务成本", "损益"],
  ["6602", "管理费用", "损益"],
  ["6603", "财务费用", "损益"],
  ["6801", "所得税费用", "损益"],
];

const VOUCHER_TEMPLATES = [
  ["报销办公费", "借 管理费用 / 贷 库存现金或银行存款"],
  ["收到货款", "借 银行存款 / 贷 应收账款"],
  ["支付货款", "借 应付账款 / 贷 银行存款"],
  ["计提工资", "借 管理费用 / 贷 应付职工薪酬"],
  ["计提折旧", "借 管理费用 / 贷 累计折旧"],
  ["结转成本", "借 主营业务成本 / 贷 库存商品"],
];

export function FinanceToolkit() {
  const [tool, setTool] = useState<ToolKey | null>(null);
  const [income, setIncome] = useState(10000);
  const [deductions, setDeductions] = useState(0);
  const [original, setOriginal] = useState(10000);
  const [salvage, setSalvage] = useState(5);
  const [months, setMonths] = useState(60);
  const [amount, setAmount] = useState(10000);
  const [rate, setRate] = useState(13);
  const [inclusive, setInclusive] = useState(false);
  const [contractAmount, setContractAmount] = useState(100000);
  const [stampRate, setStampRate] = useState(0.03);
  const [base, setBase] = useState(10000);
  const [housingRate, setHousingRate] = useState(7);
  const [pensionRate, setPensionRate] = useState(8);
  const [medicalRate, setMedicalRate] = useState(2);
  const [unemploymentRate, setUnemploymentRate] = useState(0.5);

  const taxable = Math.max(0, income - 5000 - deductions);
  const iit = calcIndividualTax(taxable);
  const depreciable = original * (1 - salvage / 100);
  const monthlyDepreciation = months > 0 ? depreciable / months : 0;
  const vatTax = inclusive ? amount - amount / (1 + rate / 100) : amount * (rate / 100);
  const vatTotal = inclusive ? amount : amount + vatTax;
  const stampTax = contractAmount * (stampRate / 100);
  const socialTotal = base * ((pensionRate + medicalRate + unemploymentRate + housingRate) / 100);

  const title: Record<ToolKey, string> = {
    iit: "个税计算器",
    depreciation: "折旧计算器",
    vat: "增值税计算器",
    stamp: "印花税计算器",
    social: "社保公积金计算器",
    subjects: "常用会计科目速查",
    templates: "凭证模板库",
    "old-ledger": "旧账导入",
    check: "财务健康检查",
  };

  const cards: { key: ToolKey; name: string; hint: string }[] = [
    { key: "iit", name: "个税计算器", hint: "月度工资预扣，5000 起征 + 七级税率" },
    { key: "depreciation", name: "折旧计算器", hint: "直线法月折旧额" },
    { key: "vat", name: "增值税计算器", hint: "含税/不含税金额换算" },
    { key: "stamp", name: "印花税计算器", hint: "按合同金额快速估算" },
    { key: "social", name: "社保公积金计算器", hint: "个人缴纳部分估算" },
    { key: "subjects", name: "科目速查", hint: "常用科目编码与类别" },
    { key: "templates", name: "凭证模板库", hint: "常见业务的分录模板" },
    { key: "old-ledger", name: "旧账导入", hint: "到账套工作台导入凭证" },
    { key: "check", name: "财务健康检查", hint: "记账与结账清单" },
  ];

  return (
    <>
      <Panel
        title="财务工具"
        titleBadge="计算器与模板速查；记账、报表与档案在「账套管理」打开账套后使用"
      >
        <div className="tool-group">
          {cards.map((card) => (
            <button key={card.key} type="button" className="tool-card" onClick={() => setTool(card.key)}>
              <span className="tool-name">{card.name}</span>
              <span className="tool-hint">{card.hint}</span>
            </button>
          ))}
        </div>
      </Panel>

      <Modal
        open={Boolean(tool)}
        title={tool ? title[tool] : ""}
        width={620}
        footer={<Button onClick={() => setTool(null)}>关闭</Button>}
        onCancel={() => setTool(null)}
      >
        {tool === "iit" ? (
          <div className="form-2col">
            <div>
              <div className="text-12 muted">税前月收入</div>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} value={income} onChange={(value) => setIncome(Number(value || 0))} />
            </div>
            <div>
              <div className="text-12 muted">社保公积金等扣除</div>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} value={deductions} onChange={(value) => setDeductions(Number(value || 0))} />
            </div>
            <div className="text-13" style={{ gridColumn: "1 / -1" }}>
              应纳税所得额 <strong className="mono">{taxable.toFixed(2)}</strong> · 预扣个税{" "}
              <strong className="mono">{iit.toFixed(2)}</strong>
            </div>
          </div>
        ) : null}
        {tool === "depreciation" ? (
          <div className="form-2col">
            <div>
              <div className="text-12 muted">资产原值</div>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} value={original} onChange={(value) => setOriginal(Number(value || 0))} />
            </div>
            <div>
              <div className="text-12 muted">残值率（%）</div>
              <InputNumber min={0} max={100} precision={2} style={{ width: "100%" }} value={salvage} onChange={(value) => setSalvage(Number(value || 0))} />
            </div>
            <div>
              <div className="text-12 muted">使用月数</div>
              <InputNumber min={1} style={{ width: "100%" }} value={months} onChange={(value) => setMonths(Number(value || 1))} />
            </div>
            <div className="text-13" style={{ alignSelf: "end" }}>
              月折旧额 <strong className="mono">{monthlyDepreciation.toFixed(2)}</strong>
            </div>
          </div>
        ) : null}
        {tool === "vat" ? (
          <div className="form-2col">
            <div>
              <div className="text-12 muted">金额</div>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} value={amount} onChange={(value) => setAmount(Number(value || 0))} />
            </div>
            <div>
              <div className="text-12 muted">税率（%）</div>
              <Select
                style={{ width: "100%" }}
                value={rate}
                onChange={setRate}
                options={[0, 1, 3, 5, 6, 9, 13].map((value) => ({ value, label: `${value}%` }))}
              />
            </div>
            <div>
              <div className="text-12 muted">金额口径</div>
              <Select
                style={{ width: "100%" }}
                value={inclusive}
                onChange={setInclusive}
                options={[{ value: false, label: "不含税" }, { value: true, label: "含税" }]}
              />
            </div>
            <div className="text-13" style={{ alignSelf: "end" }}>
              税额 <strong className="mono">{vatTax.toFixed(2)}</strong> · 价税合计{" "}
              <strong className="mono">{vatTotal.toFixed(2)}</strong>
            </div>
          </div>
        ) : null}
        {tool === "stamp" ? (
          <div className="form-2col">
            <div>
              <div className="text-12 muted">合同金额</div>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} value={contractAmount} onChange={(value) => setContractAmount(Number(value || 0))} />
            </div>
            <div>
              <div className="text-12 muted">税率（%）</div>
              <InputNumber min={0} precision={4} style={{ width: "100%" }} value={stampRate} onChange={(value) => setStampRate(Number(value || 0))} />
            </div>
            <div className="text-13" style={{ gridColumn: "1 / -1" }}>
              印花税估算 <strong className="mono">{stampTax.toFixed(2)}</strong>
            </div>
          </div>
        ) : null}
        {tool === "social" ? (
          <div className="form-2col">
            <div>
              <div className="text-12 muted">缴费基数</div>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} value={base} onChange={(value) => setBase(Number(value || 0))} />
            </div>
            <div>
              <div className="text-12 muted">养老（%）</div>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} value={pensionRate} onChange={(value) => setPensionRate(Number(value || 0))} />
            </div>
            <div>
              <div className="text-12 muted">医疗（%）</div>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} value={medicalRate} onChange={(value) => setMedicalRate(Number(value || 0))} />
            </div>
            <div>
              <div className="text-12 muted">失业（%）</div>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} value={unemploymentRate} onChange={(value) => setUnemploymentRate(Number(value || 0))} />
            </div>
            <div>
              <div className="text-12 muted">公积金（%）</div>
              <InputNumber min={0} precision={2} style={{ width: "100%" }} value={housingRate} onChange={(value) => setHousingRate(Number(value || 0))} />
            </div>
            <div className="text-13" style={{ alignSelf: "end" }}>
              个人合计 <strong className="mono">{socialTotal.toFixed(2)}</strong>
            </div>
          </div>
        ) : null}
        {tool === "subjects" ? (
          <Table
            rowKey="key"
            size="small"
            pagination={false}
            dataSource={COMMON_SUBJECTS.map(([code, name, category], index) => ({ key: index, code, name, category }))}
            columns={[
              { title: "编码", dataIndex: "code", width: 100, render: (value: string) => <span className="mono">{value}</span> },
              { title: "名称", dataIndex: "name" },
              { title: "类别", dataIndex: "category", width: 110 },
            ]}
          />
        ) : null}
        {tool === "templates" ? (
          <Table
            rowKey="key"
            size="small"
            pagination={false}
            dataSource={VOUCHER_TEMPLATES.map(([name, entry], index) => ({ key: index, name, entry }))}
            columns={[
              { title: "业务", dataIndex: "name", width: 140 },
              { title: "分录模板", dataIndex: "entry" },
            ]}
          />
        ) : null}
        {tool === "old-ledger" ? (
          <div className="text-13">
            <p>旧账导入在账套工作台的「凭证 → 导入」完成：按「凭证组,日期,凭证字,摘要,科目编码,借方,贷方」CSV 格式粘贴或整理后导入，导入即过账。</p>
            <p>期初余额在「科目与期初 → 期初余额」录入，借贷平衡后确认锁定。</p>
            <Link href="/tax?view=sets">前往账套管理 →</Link>
          </div>
        ) : null}
        {tool === "check" ? (
          <ul className="text-13" style={{ paddingLeft: 18, lineHeight: 2 }}>
            <li>科目已初始化，辅助核算项已维护。</li>
            <li>期初借贷平衡并已确认锁定。</li>
            <li>本期凭证已全部过账，借贷平衡。</li>
            <li>现金/银行日记账与总账余额核对一致。</li>
            <li>期末损益已结转并结账。</li>
            <li>销项/进项发票台账与申报数据口径一致（报税仍走企享云）。</li>
          </ul>
        ) : null}
      </Modal>
    </>
  );
}