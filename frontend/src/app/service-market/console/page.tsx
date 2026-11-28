import { redirect } from "next/navigation";

/** 商家中心已并入服务商城页签，旧地址保留跳转。 */
export default function ServiceMarketConsoleRedirect() {
  redirect("/service-market?tab=manage");
}