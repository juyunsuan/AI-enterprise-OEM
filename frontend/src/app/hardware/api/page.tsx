import { redirect } from "next/navigation";

export default function HardwareApiPage() {
  redirect("/hardware?tab=api");
}
