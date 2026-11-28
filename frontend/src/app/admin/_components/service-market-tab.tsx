"use client";

import { Button, Input, InputNumber, Space, Table, message } from "antd";
import { useEffect, useState } from "react";
import { serviceMarketApi } from "@/api/service-market";
import { Panel, TabStrip } from "@/components/ui/panel";
import {
  SERVICE_MARKET_AFTER_SALE_STATUS_LABELS,
  SERVICE_MARKET_ORDER_STATUS_LABELS,
  SERVICE_MARKET_PRODUCT_STATUS_LABELS,
  SERVICE_MARKET_WITHDRAWAL_STATUS_LABELS,
  type ServiceMarketCategory,
  type ServiceMarketAfterSale,
  type ServiceMarketDeposit,
  type ServiceMarketOrder,
  type ServiceMarketProduct,
  type ServiceMarketSettings,
  type ServiceMarketStore,
  type ServiceMarketWithdrawal,
} from "@enterprise/contracts";

const TABS = [
  { key: "categories", label: "类目与费率" },
  { key: "stores", label: "店铺审核" },
  { key: "products", label: "商品审核" },
  { key: "orders", label: "订单" },
  { key: "afterSales", label: "纠纷判定" },
  { key: "withdrawals", label: "提现审核" },
  { key: "deposits", label: "保证金" },
  { key: "settings", label: "参数" },
];

export function ServiceMarketAdminTab() {
  const [tab, setTab] = useState("categories");
  const [, setLoading] = useState(false);
  const [categories, setCategories] = useState<ServiceMarketCategory[]>([]);
  const [stores, setStores] = useState<ServiceMarketStore[]>([]);
  const [products, setProducts] = useState<ServiceMarketProduct[]>([]);
  const [orders, setOrders] = useState<ServiceMarketOrder[]>([]);
  const [afterSales, setAfterSales] = useState<ServiceMarketAfterSale[]>([]);
  const [withdrawals, setWithdrawals] = useState<ServiceMarketWithdrawal[]>([]);
  const [deposits, setDeposits] = useState<ServiceMarketDeposit[]>([]);
  const [settings, setSettings] = useState<ServiceMarketSettings | null>(null);
  const [categoryForm, setCategoryForm] = useState({
    categoryId: "",
    commissionRateBps: 0,
    depositPoints: 0,
    enabled: true,
  });
  const [guideForm, setGuideForm] = useState({ specId: 0, standardPoints: 0 });

  const load = () => {
    setLoading(true);
    const task =
      tab === "categories"
        ? serviceMarketApi.adminCategories({ query: {} }).then((rows) => setCategories(rows ?? []))
        : tab === "stores"
          ? serviceMarketApi.adminStores({ query: { page: 1, pageSize: 100 } }).then((page) => setStores(page?.list ?? []))
          : tab === "products"
            ? serviceMarketApi.adminProducts({ query: { page: 1, pageSize: 100 } }).then((page) => setProducts(page?.list ?? []))
            : tab === "orders"
              ? serviceMarketApi.adminOrders({ query: { page: 1, pageSize: 100 } }).then((page) => setOrders(page?.list ?? []))
              : tab === "afterSales"
                ? serviceMarketApi.adminAfterSales({ query: { page: 1, pageSize: 100 } }).then((page) => setAfterSales(page?.list ?? []))
                : tab === "withdrawals"
                  ? serviceMarketApi.adminWithdrawals({ query: { page: 1, pageSize: 100 } }).then((page) => setWithdrawals(page?.list ?? []))
                  : tab === "deposits"
                    ? serviceMarketApi.adminDeposits({ query: { page: 1, pageSize: 100 } }).then((page) => setDeposits(page?.list ?? []))
                    : serviceMarketApi.adminSettings().then((row) => setSettings(row ?? null));
    Promise.resolve(task).catch(() => undefined).finally(() => setLoading(false));
  };

  useEffect(load, [tab]);

  const saveCategory = async () => {
    try {
      await serviceMarketApi.adminCategorySave({
        body: {
          categoryId: categoryForm.categoryId,
          domain: categories.find((row) => row.categoryId === categoryForm.categoryId)?.domain || "",
          commissionRateBps: categoryForm.commissionRateBps,
          depositPoints: categoryForm.depositPoints,
          enabled: categoryForm.enabled,
        },
      });
      message.success("类目配置已保存");
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    }
  };

  const saveSettings = async () => {
    if (!settings) return;
    try {
      const row = await serviceMarketApi.adminSaveSettings({ body: settings });
      setSettings(row);
      message.success("参数已保存");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    }
  };

  return (
    <Panel
      title="服务商城"
      extra={
        <TabStrip
          items={TABS}
          value={tab}
          onChange={setTab}
        />
      }
    >
      {tab === "categories" ? (
        <>
          <Space wrap style={{ marginBottom: 12 }}>
            <select
              value={categoryForm.categoryId}
              onChange={(event) => setCategoryForm({ ...categoryForm, categoryId: event.target.value })}
              style={{ padding: "6px 8px", minWidth: 240 }}
            >
              <option value="">选择二级类目</option>
              {categories.map((row) => (
                <option key={row.categoryId} value={row.categoryId}>
                  {row.parentName} / {row.name}
                </option>
              ))}
            </select>
            <InputNumber
              addonBefore="佣金 bps"
              min={0}
              max={10000}
              value={categoryForm.commissionRateBps}
              onChange={(value) => setCategoryForm({ ...categoryForm, commissionRateBps: Number(value || 0) })}
            />
            <InputNumber
              addonBefore="保证金"
              min={0}
              addonAfter="积分"
              value={categoryForm.depositPoints}
              onChange={(value) => setCategoryForm({ ...categoryForm, depositPoints: Number(value || 0) })}
            />
            <Button type="primary" onClick={saveCategory}>保存</Button>
          </Space>
          <Table
            rowKey="categoryId"
            size="small"
            pagination={false}
            dataSource={categories}
            columns={[
              { title: "板块", dataIndex: "parentName" },
              { title: "类目", dataIndex: "name" },
              { title: "佣金 bps", dataIndex: "commissionRateBps" },
              { title: "保证金", dataIndex: "depositPoints" },
              { title: "启用", dataIndex: "enabled", render: (value) => (value ? "是" : "否") },
            ]}
          />
        </>
      ) : null}
      {tab === "stores" ? (
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={stores}
          columns={[
            { title: "店铺", dataIndex: "name" },
            { title: "服务商", dataIndex: "providerUserId" },
            { title: "状态", dataIndex: "status" },
            {
              title: "操作",
              render: (_, row) => (
                <Space>
                  <Button
                    size="small"
                    onClick={async () => {
                      await serviceMarketApi.adminStoreAudit({
                        body: { providerUserId: row.providerUserId, status: "ACTIVE" },
                      });
                      load();
                    }}
                  >
                    通过
                  </Button>
                  <Button
                    size="small"
                    danger
                    onClick={async () => {
                      await serviceMarketApi.adminStoreAudit({
                        body: { providerUserId: row.providerUserId, status: "SUSPENDED" },
                      });
                      load();
                    }}
                  >
                    停用
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      ) : null}
      {tab === "products" ? (
        <>
          <Space wrap style={{ marginBottom: 12 }}>
            <InputNumber
              addonBefore="规格 ID"
              min={1}
              value={guideForm.specId || undefined}
              onChange={(value) => setGuideForm({ ...guideForm, specId: Number(value || 0) })}
            />
            <InputNumber
              addonBefore="平台标准价"
              min={0}
              addonAfter="积分"
              value={guideForm.standardPoints}
              onChange={(value) =>
                setGuideForm({ ...guideForm, standardPoints: Number(value || 0) })
              }
            />
            <Button
              onClick={async () => {
                await serviceMarketApi.adminPriceGuide({
                  body: {
                    specId: guideForm.specId,
                    guideMode: "FIXED",
                    standardPoints: guideForm.standardPoints,
                  },
                });
                message.success("标准价已设置");
                load();
              }}
            >
              设为平台标准价
            </Button>
          </Space>
          <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={products}
          columns={[
            { title: "商品", dataIndex: "title" },
            { title: "服务商", dataIndex: "providerUserId" },
            { title: "类型", dataIndex: "type" },
            {
              title: "状态",
              dataIndex: "status",
              render: (value) => SERVICE_MARKET_PRODUCT_STATUS_LABELS[value] || value,
            },
            {
              title: "操作",
              render: (_, row) => (
                <Space>
                  <Button
                    size="small"
                    onClick={async () => {
                      await serviceMarketApi.adminProductAudit({ body: { id: row.id, status: "ONLINE" } });
                      load();
                    }}
                  >
                    上架
                  </Button>
                  <Button
                    size="small"
                    danger
                    onClick={async () => {
                      await serviceMarketApi.adminProductAudit({ body: { id: row.id, status: "REJECTED" } });
                      load();
                    }}
                  >
                    驳回
                  </Button>
                </Space>
              ),
            },
          ]}
        />
        </>
      ) : null}
      {tab === "orders" ? (
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={orders}
          columns={[
            { title: "订单号", dataIndex: "orderNo" },
            { title: "买家", dataIndex: "buyerUserId" },
            { title: "积分", dataIndex: "totalPoints" },
            {
              title: "状态",
              dataIndex: "status",
              render: (value) => SERVICE_MARKET_ORDER_STATUS_LABELS[value] || value,
            },
          ]}
        />
      ) : null}
      {tab === "afterSales" ? (
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={afterSales}
          columns={[
            { title: "售后单", dataIndex: "afterSaleNo" },
            { title: "订单", dataIndex: "orderId" },
            { title: "申请积分", dataIndex: "applyPoints" },
            {
              title: "状态",
              dataIndex: "status",
              render: (value) => SERVICE_MARKET_AFTER_SALE_STATUS_LABELS[value] || value,
            },
            {
              title: "操作",
              render: (_, row) => (
                <Space>
                  <Button
                    size="small"
                    onClick={async () => {
                      await serviceMarketApi.adminAfterSaleResolve({
                        body: { id: row.id, decision: "REFUND", refundPoints: row.applyPoints },
                      });
                      load();
                    }}
                  >
                    判定退款
                  </Button>
                  <Button
                    size="small"
                    danger
                    onClick={async () => {
                      await serviceMarketApi.adminAfterSaleResolve({
                        body: { id: row.id, decision: "REJECT", refundPoints: 0 },
                      });
                      load();
                    }}
                  >
                    驳回
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      ) : null}
      {tab === "withdrawals" ? (
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={withdrawals}
          columns={[
            { title: "单号", dataIndex: "withdrawalNo" },
            { title: "服务商", dataIndex: "providerUserId" },
            { title: "申请", dataIndex: "applyPoints" },
            { title: "到账", render: (_, row) => `${row.netPoints} / ${row.currency}` },
            {
              title: "状态",
              dataIndex: "status",
              render: (value) => SERVICE_MARKET_WITHDRAWAL_STATUS_LABELS[value] || value,
            },
            {
              title: "操作",
              render: (_, row) => (
                <Space>
                  <Button
                    size="small"
                    onClick={async () => {
                      await serviceMarketApi.adminWithdrawAudit({
                        body: { id: row.id, decision: "PAID", note: "线下转账已打款" },
                      });
                      load();
                    }}
                  >
                    标记已打款
                  </Button>
                  <Button
                    size="small"
                    danger
                    onClick={async () => {
                      await serviceMarketApi.adminWithdrawAudit({
                        body: { id: row.id, decision: "REJECT", note: "审核驳回" },
                      });
                      load();
                    }}
                  >
                    驳回
                  </Button>
                </Space>
              ),
            },
          ]}
        />
      ) : null}
      {tab === "deposits" ? (
        <Table
          rowKey="id"
          size="small"
          pagination={false}
          dataSource={deposits}
          columns={[
            { title: "服务商", dataIndex: "providerUserId" },
            { title: "类目", dataIndex: "categoryName" },
            { title: "应缴", dataIndex: "requiredPoints" },
            { title: "实缴", dataIndex: "paidPoints" },
            { title: "状态", dataIndex: "status" },
            {
              title: "操作",
              render: (_, row) => (
                <Button
                  size="small"
                  onClick={async () => {
                    await serviceMarketApi.adminDepositRefund({ body: { id: row.id } });
                    load();
                  }}
                >
                  退还
                </Button>
              ),
            },
          ]}
        />
      ) : null}
      {tab === "settings" && settings ? (
        <div style={{ display: "grid", gap: 10, maxWidth: 720 }}>
          {(
            [
              ["defaultCommissionRateBps", "默认佣金 bps"],
              ["withdrawFeeRateBps", "提现费率 bps"],
              ["withdrawFeeFixedPoints", "提现固定手续费"],
              ["withdrawMinPoints", "最低提现积分"],
              ["withdrawMaxPoints", "单笔最高提现"],
              ["autoConfirmDays", "自动确认天数"],
              ["acceptTimeoutHours", "接单时限（小时）"],
              ["refundWindowDays", "数字商品退款天数"],
            ] as const
          ).map(([key, label]) => (
            <div key={key} style={{ display: "flex", gap: 10, alignItems: "center" }}>
              <span style={{ width: 160 }}>{label}</span>
              <InputNumber
                min={0}
                value={Number(settings[key] || 0)}
                onChange={(value) =>
                  setSettings({ ...settings, [key]: Number(value || 0) } as ServiceMarketSettings)
                }
              />
            </div>
          ))}
          <Input
            placeholder="platformServiceDeskSiteId"
            value={settings.platformServiceDeskSiteId}
            onChange={(event) =>
              setSettings({ ...settings, platformServiceDeskSiteId: event.target.value })
            }
          />
          <Button type="primary" onClick={saveSettings}>保存参数</Button>
        </div>
      ) : null}
    </Panel>
  );
}
