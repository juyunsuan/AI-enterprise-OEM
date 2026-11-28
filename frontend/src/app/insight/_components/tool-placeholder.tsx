"use client";

import { EmptyState, Panel } from "@/components/ui/panel";

export default function ToolPlaceholder({
  title,
  desc,
}: {
  title: string;
  desc: string;
}) {
  return (
    <Panel title={title}>
      <EmptyState text={desc} />
    </Panel>
  );
}
