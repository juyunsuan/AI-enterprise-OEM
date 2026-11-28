import { redirect } from "next/navigation";

export default function HardwareDevicesPage() {
  redirect("/hardware?tab=devices");
}
