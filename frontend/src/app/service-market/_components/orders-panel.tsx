"use client";

import { Button, Input, InputNumber, Modal, Space, Tag, message } from "antd";
import { useEffect, useState } from "react";
import { serviceMarketApi } from "@/api/service-market";
import { EmptyState, Panel } from "@/components/ui/panel";
import {
  SERVICE_MARKET_ORDER_STATUS_LABELS,
  type ServiceMarketOrder,
} from "@enterprise/contracts";

export function ServiceMarketOrdersPanel() {
  const [orders, setOrders] = useState<ServiceMarketOrder[]>([]);
  const [refund, setRefund] = useState<ServiceMarketOrder | null>(null);
  const [refundPoints, setRefundPoints] = useState(0);
  const [reason, setReason] = useState("");

  const load = () => {
    serviceMarketApi
      .orders({ query: { page: 1, pageSize: 50 } })
      .then((page) => setOrders(page?.list ?? []))
      .catch(() => setOrders([]));
  };

  useEffect(load, []);

  const confirm = async (row: ServiceMarketOrder) => {
    try {
      await serviceMarketApi.orderConfirm({ body: { id: row.id } });
      message.success("已确认完成");
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "操作失败");
    }
  };

  const cancel = async (row: ServiceMarketOrder) => {
    try {
      await serviceMarketApi.orderCancel({ body: { id: row.id, reason: "买家取消" } });
      message.success("已取消并退回积分");
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "取消失败");
    }
  };

  const submitRefund = async () => {
    if (!refund) return;
    try {
      await serviceMarketApi.afterSaleApply({
        body: {
          orderId: refund.id,
          applyPoints: refundPoints,
          reason,
          type: refundPoints >= refund.totalPoints ? "REFUND" : "PARTIAL_REFUND",
        },
      });
      message.success("退款申请已提交");
      setRefund(null);
      load();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "申请失败");
    }
  };

  return (
    <Panel title="我的服务订单">
      {orders.length ? (
        <div style={{ display: "grid", gap: 12 }}>
          {orders.map((order) => (
            <div key={order.id} className="panel" style={{ padding: 14 }}>
              <div style={{ display: "flex", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontWeight: 600 }}>{order.orderNo}</div>
                  <div className="text-12 muted">
                    {order.storeName || order.providerUserId} · {order.totalPoints} 积分
                  </div>
                </div>
                <Tag color="blue">
                  {SERVICE_MARKET_ORDER_STATUS_LABELS[order.status] || order.status}
                </Tag>
              </div>
              <div style={{ display: "grid", gap: 6, marginTop: 10 }}>
                {order.items.map((item) => (
                  <div key={item.id} className="text-12">
                    <span style={{ fontWeight: 600 }}>{item.title}</span>
                    <span className="muted"> · {item.specName} · {item.unitPoints} 积分</span>
                    {item.delivery?.note ? (
                      <div className="muted" style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>
                        {item.delivery.note}
                      </div>
                    ) : null}
                    {item.access ? (
                      <div className="muted" style={{ marginTop: 4 }}>
                        {item.access.scopeType === "FOLDER"
                          ? `文件夹权限已开通（#${item.access.folderId}），可在数字资产「共享给我的文件夹」查看`
                          : "单文件权限已开通，可在数字资产「收到的共享资料」查看"}
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
              <Space style={{ marginTop: 10 }} wrap>
                {["DELIVERED", "ACCEPTED"].includes(order.status) ? (
                  <Button onClick={() => confirm(order)}>确认完成</Button>
                ) : null}
                {order.status === "PAID" ? (
                  <Button danger onClick={() => cancel(order)}>
                    取消并退款
                  </Button>
                ) : null}
                {["DELIVERED", "COMPLETED", "ACCEPTED"].includes(order.status) &&
                order.refundedPoints < order.totalPoints ? (
                  <Button
                    onClick={() => {
                      setRefund(order);
                      setRefundPoints(order.totalPoints - order.refundedPoints);
                      setReason("");
                    }}
                  >
                    申请退款
                  </Button>
                ) : null}
              </Space>
            </div>
          ))}
        </div>
      ) : (
        <EmptyState text="还没有服务商城订单" />
      )}
      <Modal
        open={Boolean(refund)}
        title={`申请退款 · ${refund?.orderNo || ""}`}
        onCancel={() => setRefund(null)}
        onOk={submitRefund}
        okText="提交申请"
      >
        <div style={{ display: "grid", gap: 10 }}>
          <div className="text-12 muted">
            可退上限：{(refund?.totalPoints || 0) - (refund?.refundedPoints || 0)} 积分
          </div>
          <InputNumber
            min={1}
            max={(refund?.totalPoints || 0) - (refund?.refundedPoints || 0)}
            value={refundPoints}
            onChange={(value) => setRefundPoints(Number(value || 0))}
            style={{ width: "100%" }}
            addonAfter="积分"
          />
          <Input.TextArea
            rows={3}
            placeholder="退款原因"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      </Modal>
    </Panel>
  );
}