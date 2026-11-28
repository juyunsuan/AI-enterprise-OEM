"use client";

import { Button, Input, InputNumber, Select, Space, Table, Tag, message } from "antd";
import { useEffect, useState } from "react";
import { serviceMarketApi } from "@/api/service-market";
import {
  SERVICE_MARKET_WITHDRAWAL_STATUS_LABELS,
  type ServiceMarketIncome,
  type ServiceMarketWithdrawal,
} from "@enterprise/contracts";

/** 服务商城收益与提现：收益以积分入账，流水在积分中心「流水」里直接可见。 */
export function ServiceMarketEarningsPanel() {
  const [income, setIncome] = useState<ServiceMarketIncome | null>(null);
  const [withdrawals, setWithdrawals] = useState<ServiceMarketWithdrawal[]>([]);
  const [form, setForm] = useState({ points: 0, currency: "CNY" as "CNY" | "USD" });
  const [account, setAccount] = useState({
    method: "BANK",
    holder: "",
    accountNo: "",
    bankName: "",
  });

  const load = () => {
    serviceMarketApi.income().then(setIncome).catch(() => setIncome(null));
    serviceMarketApi
      .withdrawals({ query: { page: 1, pageSize: 50 } })
      .then((page) => setWithdrawals(page?.list ?? []))
      .catch(() => setWithdrawals([]));
  };

  useEffect(load, []);

  const saveAccount = async () => {
    try {
      await serviceMarketApi.saveSettlementAccount({ body: account });
      message.success("收款账户已保存");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    }
  };

  const apply = async () => {
    try {
      await serviceMarketApi.withdrawApply({ body: form });
      message.success("提现申请已提交");
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "提现失败");
    }
  };

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="text-12 muted">
        服务商城收益直接以积分入账，流水在「流水」页签可见（场景：服务商城收益）。提现只认收益积分，充值积分不可提现。
      </div>
      <div style={{ display: "flex", gap: 22, flexWrap: "wrap" }}>
        <div>可提现：{income?.availablePoints ?? 0} 积分</div>
        <div>冻结：{income?.frozenPoints ?? 0} 积分</div>
        <div>负余额：{income?.negativePoints ?? 0} 积分</div>
        <div>累计收益：{income?.totalIncomePoints ?? 0} 积分</div>
      </div>
      <div className="text-12 muted">收款账户（线下转账，人民币/美元）</div>
      <Space wrap>
        <Input
          style={{ width: 150 }}
          placeholder="户名"
          value={account.holder}
          onChange={(event) => setAccount({ ...account, holder: event.target.value })}
        />
        <Input
          style={{ width: 200 }}
          placeholder="收款账号"
          value={account.accountNo}
          onChange={(event) => setAccount({ ...account, accountNo: event.target.value })}
        />
        <Input
          style={{ width: 180 }}
          placeholder="开户行"
          value={account.bankName}
          onChange={(event) => setAccount({ ...account, bankName: event.target.value })}
        />
        <Button onClick={saveAccount}>保存账户</Button>
      </Space>
      <Space wrap>
        <InputNumber
          min={0}
          addonAfter="积分"
          value={form.points}
          onChange={(value) => setForm({ ...form, points: Number(value || 0) })}
        />
        <Select
          style={{ width: 110 }}
          value={form.currency}
          onChange={(value) => setForm({ ...form, currency: value })}
          options={[
            { value: "CNY", label: "人民币" },
            { value: "USD", label: "美元" },
          ]}
        />
        <Button type="primary" onClick={apply}>
          申请提现
        </Button>
      </Space>
      <Table
        rowKey="id"
        size="small"
        pagination={false}
        dataSource={withdrawals}
        columns={[
          { title: "单号", dataIndex: "withdrawalNo" },
          { title: "申请积分", dataIndex: "applyPoints" },
          { title: "手续费", dataIndex: "feePoints" },
          { title: "到账", render: (_, row) => `${row.netPoints} / ${row.currency}` },
          {
            title: "状态",
            dataIndex: "status",
            render: (value) => (
              <Tag>{SERVICE_MARKET_WITHDRAWAL_STATUS_LABELS[value] || value}</Tag>
            ),
          },
        ]}
      />
    </div>
  );
}