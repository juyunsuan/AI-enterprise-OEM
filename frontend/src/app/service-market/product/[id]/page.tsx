"use client";

import { ArrowLeftOutlined } from "@ant-design/icons";
import { Button, Select, Tag, message } from "antd";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { serviceMarketApi } from "@/api/service-market";
import { EmptyState, PageHero, Panel } from "@/components/ui/panel";
import {
  SERVICE_MARKET_PRICE_GUIDE_LABELS,
  type ServiceMarketProduct,
} from "@enterprise/contracts";

export default function ServiceMarketProductPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [product, setProduct] = useState<ServiceMarketProduct | null>(null);
  const [specId, setSpecId] = useState<number | null>(null);
  const [, setLoading] = useState(false);
  const [buying, setBuying] = useState(false);

  useEffect(() => {
    const id = Number(params?.id);
    if (!id) return;
    setLoading(true);
    serviceMarketApi
      .productDetail({ query: { id } })
      .then((row) => {
        if (!row) return;
        setProduct(row);
        setSpecId(row.specs.find((spec) => spec.enabled)?.id || null);
      })
      .catch(() => setProduct(null))
      .finally(() => setLoading(false));
  }, [params?.id]);

  const spec = useMemo(
    () => product?.specs.find((item) => item.id === specId) || null,
    [product, specId],
  );

  const buy = async () => {
    if (!product || !spec) return;
    setBuying(true);
    try {
      await serviceMarketApi.orderCreate({
        body: { productId: product.id, specId: spec.id, quantity: 1 },
      });
      message.success("下单成功，积分已扣减");
      router.push("/service-market/orders");
    } catch (error) {
      message.error(error instanceof Error ? error.message : "下单失败");
    } finally {
      setBuying(false);
    }
  };

  return (
    <>
      <PageHero
        title="商品详情"
        desc="积分下单；服务类由服务商履约，数字商品支付后开放查看/下载权限。"
        extra={
          <Link href="/service-market">
            <Button icon={<ArrowLeftOutlined />}>返回服务商城</Button>
          </Link>
        }
      />
      {product ? (
        <Panel title={product.title}>
          <div style={{ display: "grid", gap: 14 }}>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Tag>{product.type === "DIGITAL" ? "数字商品" : "服务商品"}</Tag>
              <Tag color="blue">
                {SERVICE_MARKET_PRICE_GUIDE_LABELS[product.priceGuideMode] ||
                  "自主定价"}
              </Tag>
              {product.type === "DIGITAL" ? (
                <Tag color="purple">
                  {product.digitalScope === "FOLDER" ? "文件夹权限" : "单文件"}
                </Tag>
              ) : null}
              <Tag>{product.storeName || "服务商"}</Tag>
            </div>
            <div className="text-12 muted" style={{ whiteSpace: "pre-wrap" }}>
              {product.description || "暂无详情"}
            </div>
            <div>
              <div style={{ fontWeight: 600, marginBottom: 8 }}>选择规格</div>
              <Select
                style={{ width: 320 }}
                value={specId || undefined}
                onChange={(value) => setSpecId(value)}
                options={product.specs
                  .filter((item) => item.enabled)
                  .map((item) => ({
                    value: item.id,
                    label: `${item.name} · ${item.pricePoints} 积分${
                      item.guideMode === "REFERENCE" && item.referencePoints
                        ? `（参考价 ${item.referencePoints}）`
                        : ""
                    }`,
                  }))}
              />
            </div>
            <div style={{ fontSize: 24, fontWeight: 700 }}>
              {spec ? `${spec.pricePoints} 积分` : "请选择规格"}
            </div>
            <div className="text-12 muted">
              下单即按积分结算；数字商品 7 天内可申请退款，服务商拒绝后平台可介入判定。
            </div>
            <Button
              type="primary"
              size="large"
              loading={buying}
              disabled={!spec}
              onClick={buy}
            >
              立即购买
            </Button>
          </div>
        </Panel>
      ) : (
        <Panel title="商品详情">
          <EmptyState text="商品不存在或已下架" />
        </Panel>
      )}
    </>
  );
}
