"use client";

import { CopyOutlined } from "@ant-design/icons";
import { App, Button, Checkbox, Drawer, Input, Select, Space, Tag } from "antd";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ApInterface, ApTrialInput, ApTrialResult } from "@enterprise/contracts";
import { apiPlazaApi } from "@/api/api-plaza";
import { Notice, PillTabs } from "@/components/ui/panel";
import { money, points } from "@/lib/model-plaza-pricing";
import {
  AP_BILLING_FACTS,
  AP_OPERATION_LABEL,
  AP_PLATFORM_LABEL,
  apPricePair,
  settleStateView,
} from "@/lib/api-plaza-format";

type LocatorForm = {
  keyword: string;
  id: string;
  url: string;
  parentId: string;
  commentId: string;
  type: "" | "article" | "account";
  includeVideoUrl: boolean;
};

const EMPTY_FORM: LocatorForm = {
  keyword: "",
  id: "",
  url: "",
  parentId: "",
  commentId: "",
  type: "",
  includeVideoUrl: false,
};

/**
 * 试用抽屉：按接口的 locator / operation 动态渲染表单，调 Ap_trial 真实走上游并扣分。
 * 空结果与游标续页都各算一次调用——「加载下一页」按钮直接写明将再扣多少积分，
 * 翻页沿用上一次调用的同一组查询参数，只替换 cursor。
 */
export function TrialDrawer({
  iface,
  balance,
  onClose,
  onResult,
}: {
  iface: ApInterface | null;
  balance: number | null;
  onClose: () => void;
  /** 试用成功后回传结果：父级用 result.balance 刷新目录余额。 */
  onResult?: (result: ApTrialResult) => void;
}) {
  const { message } = App.useApp();
  const [form, setForm] = useState<LocatorForm>(EMPTY_FORM);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ApTrialResult | null>(null);
  const [error, setError] = useState("");
  const [dataOpen, setDataOpen] = useState(true);
  /** 上一次成功调用的完整入参：翻页只换 cursor，其余原样沿用。 */
  const lastBody = useRef<Omit<ApTrialInput, "cursor"> | null>(null);

  useEffect(() => {
    setForm(EMPTY_FORM);
    setResult(null);
    setError("");
    setDataOpen(true);
    lastBody.current = null;
  }, [iface?.id]);

  const price = iface ? apPricePair(iface.price, iface.billingUnit) : null;
  const remainFree = iface
    ? Math.max(0, iface.price.freeCallsDaily - iface.myFreeToday)
    : 0;

  const showId = !iface || iface.locator !== "url";
  const showUrl = !iface || iface.locator !== "id";
  const isSearch = iface?.operation === "search";
  const isComments = iface?.operation === "comments";
  const isWxSearch = iface?.platform === "wx" && isSearch;

  const validate = () => {
    if (!iface) return "未选择接口";
    if (!iface.available) return iface.unavailableReason || "该接口当前不可用";
    if (isSearch && !form.keyword.trim()) return "请填写搜索关键词";
    if (iface.locator === "id" && !form.id.trim()) return "请填写内容或账号 ID";
    if (iface.locator === "url" && !form.url.trim()) return "请填写内容链接";
    if (iface.locator === "id_or_url" && !form.id.trim() && !form.url.trim())
      return "请填写 ID 或内容链接（二选一）";
    return "";
  };

  const run = async (cursor: string) => {
    if (!iface) return;
    const invalid = validate();
    if (invalid) {
      message.warning(invalid);
      return;
    }
    setRunning(true);
    setError("");
    try {
      const body: ApTrialInput = {
        interfaceId: iface.id,
        keyword: form.keyword,
        id: form.id,
        url: form.url,
        parentId: form.parentId,
        commentId: form.commentId,
        type: form.type,
        includeVideoUrl: form.includeVideoUrl,
        cursor,
      };
      const next = await apiPlazaApi.trial({ body });
      if (!next) throw new Error("试用返回为空");
      setResult(next);
      lastBody.current = {
        interfaceId: iface.id,
        keyword: form.keyword,
        id: form.id,
        url: form.url,
        parentId: form.parentId,
        commentId: form.commentId,
        type: form.type,
        includeVideoUrl: form.includeVideoUrl,
      };
      onResult?.(next);
      message.success(
        next.settleState === "FREE"
          ? "试用完成：本次命中每日免费额度，未扣积分"
          : `试用完成：本次消耗 ${points(next.pointsCost, 4)} 积分（${AP_OPERATION_LABEL[iface.operation]}·${AP_PLATFORM_LABEL[iface.platform]}）`,
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `「${iface.name}」调用失败：${cause.message}。是否扣分以「我的用量」台账为准，状态为待核销/待人工核对时不会重复扣分。`
          : "试用失败",
      );
    } finally {
      setRunning(false);
    }
  };

  const runNextPage = async () => {
    if (!result?.nextCursor || !lastBody.current) return;
    // 翻页沿用上一次成功调用的查询参数，只换 cursor；表单之后的改动不影响本次翻页。
    const body = { ...lastBody.current, cursor: result.nextCursor };
    if (!iface) return;
    setRunning(true);
    setError("");
    try {
      const next = await apiPlazaApi.trial({ body });
      if (!next) throw new Error("续页返回为空");
      setResult(next);
      onResult?.(next);
      message.success(
        next.settleState === "FREE"
          ? "续页完成：本次命中每日免费额度，未扣积分"
          : `续页完成：本次再扣 ${points(next.pointsCost, 4)} 积分`,
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? `续页失败：${cause.message}。是否扣分以「我的用量」台账为准。`
          : "续页失败",
      );
    } finally {
      setRunning(false);
    }
  };

  const copy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      message.success(`${label}已复制`);
    } catch {
      message.error("复制失败，请手动选择复制");
    }
  };

  const dataText = useMemo(
    () => (result ? JSON.stringify(result.data, null, 2) : ""),
    [result],
  );

  return (
    <Drawer
      open={Boolean(iface)}
      size={720}
      title={iface ? `在线试用 · ${iface.name}` : "在线试用"}
      onClose={onClose}
      extra={
        iface?.available ? (
          <Button
            type="primary"
            loading={running}
            disabled={running}
            onClick={() => void run("")}
          >
            开始试用（扣一次）
          </Button>
        ) : null
      }
    >
      {iface ? (
        <Space orientation="vertical" size={12} style={{ width: "100%" }}>
          <div className="text-12 muted">
            接口 <span className="mono">{iface.path}</span> ·{" "}
            <Tag color="default">{AP_PLATFORM_LABEL[iface.platform]}</Tag>{" "}
            <Tag color="default">{AP_OPERATION_LABEL[iface.operation]}</Tag>{" "}
            {price ? price.points : ""}
            {remainFree > 0
              ? ` · 今日免费额度剩 ${remainFree} 次`
              : iface.price.freeCallsDaily
                ? " · 今日免费额度已用完"
                : ""}
            {" · 余额 "}
            {balance === null ? "—" : points(balance, 4)} 积分
          </div>
          {iface.available ? null : (
            <Notice variant="error">
              该接口当前不可用：{iface.unavailableReason || "平台未配置上游凭据"}
            </Notice>
          )}
          {isComments && iface.platform === "wx" ? (
            <Notice variant="warn">
              微信公众号评论上游仅返回精选评论（非全量），按次计费不变。
            </Notice>
          ) : null}
          <div>
            <div className="text-12 muted" style={{ marginBottom: 4 }}>
              计费口径
            </div>
            <ul className="text-12 muted" style={{ margin: 0, paddingLeft: 18 }}>
              {AP_BILLING_FACTS.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>

          {isSearch ? (
            <div>
              <div className="text-12 muted" style={{ marginBottom: 4 }}>
                关键词（必填）
              </div>
              <Input
                maxLength={500}
                value={form.keyword}
                placeholder="例如：周末徒步"
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, keyword: event.target.value }))
                }
              />
            </div>
          ) : null}
          {showId ? (
            <div>
              <div className="text-12 muted" style={{ marginBottom: 4 }}>
                内容 / 账号 ID{iface.idField ? `（上游字段 ${iface.idField}）` : ""}
              </div>
              <Input
                className="mono"
                maxLength={300}
                value={form.id}
                placeholder={iface.idField || "note_id / aweme_id / sec_user_id …"}
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, id: event.target.value }))
                }
              />
            </div>
          ) : null}
          {showUrl ? (
            <div>
              <div className="text-12 muted" style={{ marginBottom: 4 }}>
                内容链接{iface.locator === "id_or_url" ? "（与 ID 二选一）" : ""}
              </div>
              <Input
                className="mono"
                maxLength={1000}
                value={form.url}
                placeholder="https://…"
                onChange={(event) =>
                  setForm((prev) => ({ ...prev, url: event.target.value }))
                }
              />
            </div>
          ) : null}
          {isComments ? (
            <Space size={12} wrap style={{ width: "100%" }}>
              <div style={{ minWidth: 220, flex: 1 }}>
                <div className="text-12 muted" style={{ marginBottom: 4 }}>
                  楼中楼父评论 ID（可选）
                </div>
                <Input
                  className="mono"
                  maxLength={120}
                  value={form.parentId}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, parentId: event.target.value }))
                  }
                />
              </div>
              <div style={{ minWidth: 220, flex: 1 }}>
                <div className="text-12 muted" style={{ marginBottom: 4 }}>
                  公众号评论定位 comment_id（可选，省一次文章读取）
                </div>
                <Input
                  className="mono"
                  maxLength={64}
                  value={form.commentId}
                  onChange={(event) =>
                    setForm((prev) => ({ ...prev, commentId: event.target.value }))
                  }
                />
              </div>
            </Space>
          ) : null}
          {isWxSearch ? (
            <div>
              <div className="text-12 muted" style={{ marginBottom: 4 }}>
                搜索类型
              </div>
              <Select
                style={{ width: 200 }}
                value={form.type}
                onChange={(value) => setForm((prev) => ({ ...prev, type: value }))}
                options={[
                  { value: "", label: "不限" },
                  { value: "article", label: "文章" },
                  { value: "account", label: "公众号账号" },
                ]}
              />
            </div>
          ) : null}
          {iface.operation === "detail" && iface.platform !== "wx" ? (
            <Checkbox
              checked={form.includeVideoUrl}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  includeVideoUrl: event.target.checked,
                }))
              }
            >
              <span className="text-12">视频类内容附带播放地址</span>
            </Checkbox>
          ) : null}

          {error ? <Notice variant="error">{error}</Notice> : null}

          {result ? (
            <Space orientation="vertical" size={8} style={{ width: "100%" }}>
              <div className="text-12">
                本次：返回 {result.itemCount} 条 · 耗时 {result.elapsedMs} ms ·{" "}
                <Tag color={settleStateView(result.settleState).color}>
                  {settleStateView(result.settleState).label}
                </Tag>{" "}
                扣 {points(result.pointsCost, 4)} 积分（{money(result.rmbCost)}）· 余额{" "}
                {points(result.balance, 4)} 积分
              </div>
              {result.settleState === "PENDING" || result.settleState === "UNKNOWN" ? (
                <Notice variant="warn">{settleStateView(result.settleState).note}</Notice>
              ) : null}
              {result.emptyResult ? (
                <Notice variant="warn">
                  本次结果为空——按计费口径，空结果同样算一次调用并已计费；
                  可换个关键词或在「我的用量」里核对本次记录。
                </Notice>
              ) : null}
              {result.message ? (
                <div className="text-12 muted">{result.message}</div>
              ) : null}
              <Space size={10} wrap className="text-12">
                <span>
                  requestId <span className="mono">{result.requestId || "—"}</span>
                  {result.requestId ? (
                    <Button
                      size="small"
                      type="link"
                      icon={<CopyOutlined aria-hidden />}
                      onClick={() => void copy(result.requestId, " requestId ")}
                    />
                  ) : null}
                </span>
                <span>
                  taskId <span className="mono">{result.taskId || "—"}</span>
                  {result.taskId ? (
                    <Button
                      size="small"
                      type="link"
                      icon={<CopyOutlined aria-hidden />}
                      onClick={() => void copy(result.taskId, " taskId ")}
                    />
                  ) : null}
                </span>
              </Space>
              <div>
                <PillTabs
                  size="small"
                  variant="soft"
                  value={dataOpen ? "data" : "collapsed"}
                  onChange={(key) => setDataOpen(key === "data")}
                  items={[
                    { key: "data", label: "响应数据（原样 JSON）" },
                    { key: "collapsed", label: "收起" },
                  ]}
                  style={{ marginBottom: 8, width: "fit-content" }}
                />
                {dataOpen ? (
                  <pre
                    className="mono"
                    style={{
                      margin: 0,
                      padding: 14,
                      background: "var(--bg-subtle, #f7f8fa)",
                      borderRadius: 8,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                      maxHeight: 360,
                      overflowY: "auto",
                      fontSize: 12,
                    }}
                  >
                    {dataText || "（上游未返回数据）"}
                  </pre>
                ) : null}
              </div>
              {result.nextCursor && iface.paging ? (
                <Space wrap>
                  <Button
                    loading={running}
                    disabled={running || !iface.available}
                    onClick={() => void runNextPage()}
                  >
                    加载下一页（将再扣 {points(iface.price.unitPoints, 4)} 积分
                    {remainFree > 0 ? "，命中免费额度则不扣" : ""}）
                  </Button>
                  <span className="text-12 muted">
                    游标续页每页单独计费；沿用本次查询参数，只替换 cursor。
                  </span>
                </Space>
              ) : null}
            </Space>
          ) : null}
        </Space>
      ) : null}
    </Drawer>
  );
}
