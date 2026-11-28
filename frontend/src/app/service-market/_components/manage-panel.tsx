"use client";

import { Button, Input, InputNumber, Modal, Select, Space, Table, Tag, message } from "antd";
import { useEffect, useMemo, useState } from "react";
import { serviceMarketApi } from "@/api/service-market";
import { Panel, TabStrip, type HeroTab } from "@/components/ui/panel";
import {
  SERVICE_MARKET_DOMAINS,
  SERVICE_MARKET_ORDER_STATUS_LABELS,
  SERVICE_MARKET_PRICE_GUIDE_LABELS,
  SERVICE_MARKET_PRODUCT_STATUS_LABELS,
  type ServiceMarketCategory,
  type ServiceMarketDeposit,
  type ServiceMarketOrder,
  type ServiceMarketProduct,
  type ServiceMarketStore,
} from "@enterprise/contracts";

type ProductForm = {
  title: string;
  domain: (typeof SERVICE_MARKET_DOMAINS)[number];
  categoryId: string;
  specMode: "GENERIC" | "SPECIAL";
  priceGuideMode: "NONE" | "REFERENCE" | "FIXED";
  specName: string;
  pricePoints: number;
  assetId: string;
  folderId: number;
};

const TABS: HeroTab[] = [
  { key: "store", label: "店铺" },
  { key: "products", label: "商品" },
  { key: "orders", label: "订单" },
];

export function ServiceMarketManagePanel() {
  const [tab, setTab] = useState("store");
  const [store, setStore] = useState<ServiceMarketStore | null>(null);
  const [categories, setCategories] = useState<ServiceMarketCategory[]>([]);
  const [deposits, setDeposits] = useState<ServiceMarketDeposit[]>([]);
  const [products, setProducts] = useState<ServiceMarketProduct[]>([]);
  const [orders, setOrders] = useState<ServiceMarketOrder[]>([]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [storeForm, setStoreForm] = useState({
    name: "",
    intro: "",
    siteId: "",
    agentId: "",
  });
  const [productForm, setProductForm] = useState<ProductForm>({
    title: "",
    domain: "TAX",
    categoryId: "",
    specMode: "GENERIC",
    priceGuideMode: "NONE",
    specName: "标准服务",
    pricePoints: 0,
    assetId: "",
    folderId: 0,
  });

  const load = () => {
    void Promise.all([
      serviceMarketApi.storeMine().catch(() => null),
      serviceMarketApi.categories({ query: {} }).catch(() => []),
      serviceMarketApi.providerProducts({ query: { page: 1, pageSize: 100 } }).catch(() => ({ list: [] })),
      serviceMarketApi.providerOrders({ query: { page: 1, pageSize: 100 } }).catch(() => ({ list: [] })),
      serviceMarketApi.deposits().catch(() => []),
    ]).then(([mine, cats, productPage, orderPage, depositRows]) => {
      setStore(mine);
      setCategories(
        (cats ?? []).filter((row) => row.enabled && row.domain !== "DIGITAL"),
      );
      setProducts(productPage?.list ?? []);
      setOrders(orderPage?.list ?? []);
      setDeposits(depositRows ?? []);
      setSelectedCategories(
        (depositRows ?? [])
          .filter((row) => row.status === "ACTIVE")
          .map((row) => row.categoryId),
      );
      if (mine) {
        setStoreForm({
          name: mine.name,
          intro: mine.intro,
          siteId: mine.serviceDeskSiteId,
          agentId: mine.serviceDeskAiAgentId,
        });
      }
    });
  };

  useEffect(load, []);

  const leaves = useMemo(
    () => categories.filter((row) => row.domain === productForm.domain),
    [categories, productForm.domain],
  );
  const depositTotal = useMemo(
    () =>
      selectedCategories.reduce(
        (sum, id) =>
          sum + (categories.find((row) => row.categoryId === id)?.depositPoints || 0),
        0,
      ),
    [selectedCategories, categories],
  );

  const saveStore = async () => {
    try {
      const row = await serviceMarketApi.storeSave({
        body: {
          name: storeForm.name || "我的服务商城",
          intro: storeForm.intro,
          serviceDeskSiteId: storeForm.siteId,
          serviceDeskAiAgentId: storeForm.agentId,
          categoryIds: selectedCategories,
        },
      });
      setStore(row);
      message.success("店铺已保存，保证金已按所选类目扣除");
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    }
  };

  const closeStore = () => {
    Modal.confirm({
      title: "退店并退回保证金？",
      content: "退店后商品全部下架；未完成订单/售后处理完后才能退店，保证金退回积分账户。",
      okText: "退店",
      okButtonProps: { danger: true },
      onOk: async () => {
        await serviceMarketApi.storeClose({ body: {} });
        message.success("已退店，保证金已退回");
        load();
      },
    });
  };

  const saveProduct = async () => {
    try {
      await serviceMarketApi.productSave({
        body: {
          domain: productForm.domain,
          categoryId: productForm.categoryId,
          title: productForm.title,
          type: "SERVICE",
          digitalScope: "",
          specMode: productForm.specMode,
          priceGuideMode: productForm.priceGuideMode,
          publish: productForm.priceGuideMode !== "FIXED",
          specs: [
            {
              name: productForm.specName,
              pricePoints: productForm.pricePoints,
              assetId: productForm.assetId,
              folderId: productForm.folderId || null,
            },
          ],
        },
      });
      message.success("商品已保存并上架");
      setProductForm((prev) => ({ ...prev, title: "" }));
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "保存失败");
    }
  };

  const deliver = async (row: ServiceMarketOrder) => {
    try {
      await serviceMarketApi.orderDeliver({
        body: { id: row.id, note: "服务商已交付，请确认。" },
      });
      message.success("已标记交付");
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "交付失败");
    }
  };

  return (
    <Panel
      title="商家中心"
      extra={<TabStrip items={TABS} value={tab} onChange={setTab} />}
    >
      {tab === "store" ? (
        <div style={{ display: "grid", gap: 10, maxWidth: 720 }}>
          <Input
            placeholder="店铺名称"
            value={storeForm.name}
            onChange={(event) => setStoreForm({ ...storeForm, name: event.target.value })}
          />
          <Input.TextArea
            rows={3}
            placeholder="店铺简介"
            value={storeForm.intro}
            onChange={(event) => setStoreForm({ ...storeForm, intro: event.target.value })}
          />
          <Select
            mode="multiple"
            placeholder="选择经营类目（开店提交即按类目扣押金）"
            value={selectedCategories}
            onChange={setSelectedCategories}
            options={categories.map((row) => ({
              value: row.categoryId,
              label: `${row.parentName ? `${row.parentName} / ` : ""}${row.name}（保证金 ${row.depositPoints} 积分）`,
            }))}
          />
          <div className="text-12 muted">
            本次应缴保证金：{depositTotal} 积分；退店且无未完成订单时退回。已缴：
            {deposits.reduce((sum, row) => sum + row.paidPoints - row.deductedPoints, 0)} 积分。
          </div>
          <Input
            placeholder="AI 客服站点 ID（开店时设置一次，可选）"
            value={storeForm.siteId}
            onChange={(event) => setStoreForm({ ...storeForm, siteId: event.target.value })}
          />
          <Input
            placeholder="AI 员工 ID（可选）"
            value={storeForm.agentId}
            onChange={(event) => setStoreForm({ ...storeForm, agentId: event.target.value })}
          />
          <Space>
            <Button type="primary" onClick={saveStore}>
              {store ? "保存店铺" : "开店并扣保证金"}
            </Button>
            {store ? <Tag>{store.status}</Tag> : <Tag>未开店</Tag>}
            {store && store.status !== "CLOSED" ? (
              <Button danger onClick={closeStore}>
                退店并退保证金
              </Button>
            ) : null}
          </Space>
        </div>
      ) : null}
      {tab === "products" ? (
        <>
          <div style={{ display: "grid", gap: 10, maxWidth: 760, marginBottom: 18 }}>
            <Input
              placeholder="商品标题"
              value={productForm.title}
              onChange={(event) => setProductForm({ ...productForm, title: event.target.value })}
            />
            <Space wrap>
              <Select
                style={{ width: 160 }}
                value={productForm.domain}
                onChange={(value) =>
                  setProductForm({
                    ...productForm,
                    domain: value as ProductForm["domain"],
                    categoryId: "",
                  })
                }
                options={SERVICE_MARKET_DOMAINS.filter((value) => value !== "DIGITAL").map(
                  (value) => ({ value, label: value }),
                )}
              />
              <Select
                style={{ width: 280 }}
                placeholder="选择二级类目"
                value={productForm.categoryId || undefined}
                onChange={(value) => setProductForm({ ...productForm, categoryId: value })}
                options={leaves.map((row) => ({
                  value: row.categoryId,
                  label: `${row.parentName ? `${row.parentName} / ` : ""}${row.name}`,
                }))}
              />
              <Select
                style={{ width: 130 }}
                value={productForm.specMode}
                onChange={(value) =>
                  setProductForm({ ...productForm, specMode: value as ProductForm["specMode"] })
                }
                options={[
                  { value: "GENERIC", label: "通用规格" },
                  { value: "SPECIAL", label: "特殊规格" },
                ]}
              />
              <Select
                style={{ width: 150 }}
                value={productForm.priceGuideMode}
                onChange={(value) =>
                  setProductForm({
                    ...productForm,
                    priceGuideMode: value as ProductForm["priceGuideMode"],
                  })
                }
                options={Object.entries(SERVICE_MARKET_PRICE_GUIDE_LABELS).map(
                  ([value, label]) => ({ value, label }),
                )}
              />
            </Space>
            <Space wrap>
              <Input
                style={{ width: 160 }}
                placeholder="规格名"
                value={productForm.specName}
                onChange={(event) => setProductForm({ ...productForm, specName: event.target.value })}
              />
              <InputNumber
                min={0}
                addonAfter="积分"
                value={productForm.pricePoints}
                onChange={(value) => setProductForm({ ...productForm, pricePoints: Number(value || 0) })}
              />
              <Button type="primary" onClick={saveProduct}>
                保存并上架
              </Button>
            </Space>
          </div>
          <Table
            rowKey="id"
            size="small"
            pagination={false}
            dataSource={products}
            columns={[
              { title: "商品", dataIndex: "title" },
              { title: "类型", dataIndex: "type" },
              {
                title: "最低价",
                render: (_, row) => (row.minPoints == null ? "—" : `${row.minPoints} 积分`),
              },
              {
                title: "状态",
                dataIndex: "status",
                render: (value) => SERVICE_MARKET_PRODUCT_STATUS_LABELS[value] || value,
              },
              {
                title: "操作",
                render: (_, row) => (
                  <Button
                    size="small"
                    onClick={async () => {
                      await serviceMarketApi.productStatus({
                        body: {
                          id: row.id,
                          status: row.status === "ONLINE" ? "OFFLINE" : "ONLINE",
                        },
                      });
                      load();
                    }}
                  >
                    {row.status === "ONLINE" ? "下架" : "上架"}
                  </Button>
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
            { title: "积分", dataIndex: "totalPoints" },
            {
              title: "状态",
              dataIndex: "status",
              render: (value) => SERVICE_MARKET_ORDER_STATUS_LABELS[value] || value,
            },
            {
              title: "操作",
              render: (_, row) => (
                <Space>
                  {row.status === "PAID" ? (
                    <Button
                      size="small"
                      onClick={async () => {
                        await serviceMarketApi.orderAccept({ body: { id: row.id } });
                        load();
                      }}
                    >
                      接单
                    </Button>
                  ) : null}
                  {["PAID", "ACCEPTED", "DELIVERING"].includes(row.status) ? (
                    <Button size="small" type="primary" onClick={() => deliver(row)}>
                      交付
                    </Button>
                  ) : null}
                </Space>
              ),
            },
          ]}
        />
      ) : null}
    </Panel>
  );
}