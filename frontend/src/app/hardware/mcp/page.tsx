import { redirect } from "next/navigation";

export default function HardwareMcpPage() {
  redirect("/hardware?tab=mcp");
}
