import { redirect } from "next/navigation";

/** 订单已并入服务商城页签，旧地址保留跳转。 */
export default function ServiceMarketOrdersRedirect() {
  redirect("/service-market?tab=orders");
}