"use client";

import { CopyOutlined } from "@ant-design/icons";
import { App, Button, DatePicker, Select, Space, Table, Tag, Tooltip } from "antd";
import type { ColumnsType } from "antd/es/table";
import type { Dayjs } from "dayjs";
import { useCallback, useEffect, useState } from "react";
import type {
  ApOperation,
  ApPlatform,
  ApSettleState,
  ApSource,
  ApUsageLog,
  ApUsageSummary,
} from "@enterprise/contracts";
import { apiPlazaApi } from "@/api/api-plaza";
import {
  EmptyState,
  Notice,
  Panel,
  StatCard,
  StatGrid,
} from "@/components/ui/panel";
import { money, points } from "@/lib/model-plaza-pricing";
import {
  AP_OPERATION_OPTIONS,
  AP_PLATFORM_OPTIONS,
  AP_SETTLE_OPTIONS,
  AP_SOURCE_LABEL,
  AP_SOURCE_OPTIONS,
  settleStateView,
} from "@/lib/api-plaza-format";

const PAGE_SIZE = 20;

/**
 * 我的用量页签：汇总卡 + 明细分页表。
 * 明细逐条给出 isPaging / emptyResult / settleState / requestId，
 * PENDING 与 UNKNOWN 附行内解释（为什么保留扣分、要不要重复扣）。
 */
export function UsageTab() {
  const { message } = App.useApp();
  const [summary, setSummary] = useState<ApUsageSummary | null>(null);
  const [logs, setLogs] = useState<ApUsageLog[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [platform, setPlatform] = useState<"ALL" | ApPlatform>("ALL");
  const [operation, setOperation] = useState<"ALL" | ApOperation>("ALL");
  const [source, setSource] = useState<"ALL" | ApSource>("ALL");
  const [settleState, setSettleState] = useState<"ALL" | ApSettleState>("ALL");
  const [range, setRange] = useState<[Dayjs | null, Dayjs | null] | null>(null);

  const load = useCallback(
    async (nextPage = 1) => {
      setLoading(true);
      try {
        const result = await apiPlazaApi.usage({
          query: {
            page: nextPage,
            pageSize: PAGE_SIZE,
            platform,
            operation,
            source,
            settleState,
            from: range?.[0] ? range[0].format("YYYY-MM-DD") : "",
            to: range?.[1] ? range[1].format("YYYY-MM-DD") : "",
          },
        });
        if (!result) throw new Error("用量返回为空");
        setLogs(result.list);
        setTotal(result.total);
        setPage(result.page);
        setSummary(result.summary);
      } catch (cause) {
        message.error(cause instanceof Error ? cause.message : "用量加载失败");
      } finally {
        setLoading(false);
      }
    },
    [message, operation, platform, range, settleState, source],
  );

  useEffect(() => {
    void load(1);
  }, [load]);

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      message.success("requestId 已复制");
    } catch {
      message.error("复制失败，请手动选择复制");
    }
  };

  const columns: ColumnsType<ApUsageLog> = [
    {
      title: "时间",
      dataIndex: "createdAt",
      width: 165,
      render: (value: string) => new Date(value).toLocaleString(),
    },
    {
      title: "接口",
      dataIndex: "name",
      render: (value: string, row) => (
        <Space orientation="vertical" size={0}>
          <span>{value}</span>
          <span className="text-12 muted mono">{row.path}</span>
        </Space>
      ),
    },
    {
      title: "来源",
      dataIndex: "source",
      width: 95,
      render: (value: ApSource) => AP_SOURCE_LABEL[value],
    },
    {
      title: "结果",
      width: 170,
      render: (_: unknown, row) => (
        <Space size={4} wrap>
          <span>{row.itemCount} 条</span>
          {row.isPaging ? <Tag color="gold">续页（再计一次）</Tag> : null}
          {row.emptyResult ? (
            <Tooltip title="空结果同样按一次调用计费，与上游背靠背对齐">
              <Tag>空结果（计费）</Tag>
            </Tooltip>
          ) : null}
        </Space>
      ),
    },
    {
      title: "结算",
      dataIndex: "settleState",
      width: 200,
      render: (value: ApSettleState) => {
        const view = settleStateView(value);
        return (
          <Space orientation="vertical" size={0}>
            <Tag color={view.color}>{view.label}</Tag>
            {value === "PENDING" || value === "UNKNOWN" ? (
              <span className="text-12 muted">{view.note}</span>
            ) : null}
          </Space>
        );
      },
    },
    {
      title: "扣分 / 售价",
      width: 150,
      render: (_: unknown, row) => (
        <Space orientation="vertical" size={0}>
          <span>{points(row.pointsCost, 4)} 积分</span>
          <span className="text-12 muted">
            售价 {money(row.priceRmb)} / 次
          </span>
        </Space>
      ),
    },
    {
      title: "requestId",
      dataIndex: "requestId",
      width: 190,
      render: (value: string, row) => (
        <Space size={2}>
          <span className="mono text-12">{value || "—"}</span>
          {value ? (
            <Button
              size="small"
              type="link"
              icon={<CopyOutlined aria-hidden />}
              onClick={() => void copy(value)}
            />
          ) : null}
          {row.taskId ? (
            <Tooltip title={`上游任务号 ${row.taskId}（对账回查用）`}>
              <Tag>T</Tag>
            </Tooltip>
          ) : null}
        </Space>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      width: 100,
      render: (value: string, row) =>
        value === "SUCCESS" ? (
          <Tag color="green">成功</Tag>
        ) : (
          <Tooltip title={row.message || "调用失败"}>
            <Tag color="red">失败</Tag>
          </Tooltip>
        ),
    },
  ];

  return (
    <>
      {summary ? (
        <StatGrid>
          <StatCard
            label="调用次数"
            value={summary.calls}
            hint={`成功 ${summary.successCalls} 次 · 折合 ${money(summary.rmbCost)}`}
          />
          <StatCard
            label="续页调用"
            value={summary.pagingCalls}
            hint="游标续页每页单独计费"
          />
          <StatCard
            label="空结果调用"
            value={summary.emptyCalls}
            hint="空结果也算一次调用、照常计费"
          />
          <StatCard
            label="消耗积分"
            value={points(summary.pointsCost, 4)}
            hint={`对应售价 ${money(summary.rmbCost)}`}
          />
          <StatCard
            label="待核销"
            value={summary.pendingCalls}
            hint="上游结算中或待人工核对，保留扣分不重复扣"
          />
        </StatGrid>
      ) : (
        <StatGrid>
          <StatCard label="调用次数" value="—" />
          <StatCard label="续页调用" value="—" />
          <StatCard label="空结果调用" value="—" />
          <StatCard label="消耗积分" value="—" />
          <StatCard label="待核销" value="—" />
        </StatGrid>
      )}

      <Panel
        title="调用明细"
        titleExtra={
          <span className="text-12 muted">
            与积分账本同口径：一次调用一条，空结果与续页都单独成条
          </span>
        }
        extra={
          <Space wrap>
            <Select
              style={{ width: 130 }}
              value={platform}
              onChange={setPlatform}
              options={[
                { value: "ALL", label: "全部平台" },
                ...AP_PLATFORM_OPTIONS,
              ]}
            />
            <Select
              style={{ width: 140 }}
              value={operation}
              onChange={setOperation}
              options={[
                { value: "ALL", label: "全部操作" },
                ...AP_OPERATION_OPTIONS,
              ]}
            />
            <Select
              style={{ width: 120 }}
              value={source}
              onChange={setSource}
              options={[
                { value: "ALL", label: "全部来源" },
                ...AP_SOURCE_OPTIONS,
              ]}
            />
            <Select
              style={{ width: 140 }}
              value={settleState}
              onChange={setSettleState}
              options={[
                { value: "ALL", label: "全部结算态" },
                ...AP_SETTLE_OPTIONS,
              ]}
            />
            <DatePicker.RangePicker
              value={range}
              onChange={(value) => setRange(value)}
              placeholder={["开始日期", "结束日期"]}
            />
          </Space>
        }
      >
        {!loading && !logs.length ? (
          <EmptyState text="还没有调用记录。可在「接口目录」点开接口试用，或用 API Key 直接调用。" />
        ) : null}
        {summary && summary.pendingCalls > 0 ? (
          <Notice variant="warn">
            有 {summary.pendingCalls} 条记录处于待核销 / 待人工核对状态：这些记录的扣分已保留，
            对账完成后要么核销、要么冲回，不会出现第二次扣分。
          </Notice>
        ) : null}
        <Table
          size="small"
          rowKey="id"
          loading={loading}
          dataSource={logs}
          columns={columns}
          scroll={{ x: 1180 }}
          pagination={{
            current: page,
            total,
            pageSize: PAGE_SIZE,
            showSizeChanger: false,
            onChange: (next) => void load(next),
          }}
        />
      </Panel>
    </>
  );
}
