"use client";

import { CopyOutlined, MessageOutlined } from "@ant-design/icons";
import {
  App,
  Alert,
  Button,
  Image,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from "antd";
import type { ColumnsType } from "antd/es/table";
import { useCallback, useEffect, useRef, useState } from "react";
import { usePasswordConfirm } from "@/components/confirm-with-password";
import { EmptyState, Panel } from "@/components/ui/panel";
import { useI18n } from "@/lib/i18n/i18n";
import type { BotClientKind, BotHostView } from "@enterprise/contracts";
import { contentApi } from "@/api/content";
import { remoteBindApi } from "@/api/remote-bind";
import {
  HOST_STATUS_LABEL,
  fmtTime,
  hostHint,
  hostStatusColor,
  botHostApi,
} from "./common";

/**
 * Bot 主机台账：一台主机＝本人机器上跑着的 AWBotDSH 客户端。
 * 配对码由平台生成、客户端输入；库内只存令牌 sha256，界面只显前缀。
 * 重置配对会作废旧令牌，客户端需用新的平台配对码重新绑定。
 */
export function HostPanel({
  hosts,
  reload,
  onOpenChat,
  kind = "DESKTOP",
}: {
  hosts: BotHostView[];
  reload: () => Promise<void>;
  onOpenChat: (hostId: number) => void;
  kind?: BotClientKind;
}) {
  const isMobile = kind === "AWBOT";
  const { message } = App.useApp();
  const { t } = useI18n();
  const { request, modal } = usePasswordConfirm();
  const [origin, setOrigin] = useState("");
  /** 桌面配对码：平台生成、AWBotDSH 输入，弹窗打开时自动出码。 */
  const [bindOpen, setBindOpen] = useState(false);
  const [bindBusy, setBindBusy] = useState(false);
  const [bindError, setBindError] = useState("");
  const [bind, setBind] = useState<{
    serverUrl: string;
    code: string;
    expiresAt: string;
  } | null>(null);
  const bindStart = useRef<Map<number, string>>(new Map());
  /** 扫码配对：一次性二维码与手输码同源，5 分钟内有效。 */
  const [qrOpen, setQrOpen] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const [qr, setQr] = useState<{
    code: string;
    expiresAt: string;
    image: string;
    siteUrl: string;
  } | null>(null);
  const qrStartIds = useRef<number[]>([]);
  /** 平台模型授权弹窗：一台主机同一时刻一个渠道 + 一个模型。 */
  const [grantHost, setGrantHost] = useState<BotHostView | null>(null);
  const [channels, setChannels] = useState<{ id: number; name: string }[]>([]);
  const [models, setModels] = useState<string[]>([]);
  const [grantChannel, setGrantChannel] = useState<number>(-1);
  const [grantModel, setGrantModel] = useState("");
  const [grantBusy, setGrantBusy] = useState(false);

  useEffect(() => {
    setOrigin(window.location.origin);
  }, []);

  const copyRemoteDomain = async () => {
    if (!origin) return;
    try {
      await navigator.clipboard.writeText(origin);
      message.success("设备连接域名已复制");
    } catch {
      message.warning("复制失败，请手动选择域名复制");
    }
  };

  const loadGrant = useCallback(async (row: BotHostView) => {
    setGrantHost(row);
    setGrantChannel(row.modelGrant?.channelId ?? -1);
    setGrantModel(row.modelGrant?.model ?? "");
    const settings = await contentApi.settings();
    setChannels(
      (settings?.channels || [])
        .filter((channel) => channel.enabled)
        .map((channel) => ({ id: channel.id, name: channel.name })),
    );
  }, []);

  // 换渠道就重拉该渠道的模型清单；选中值不在新清单里就清空，避免存下张冠李戴的组合。
  useEffect(() => {
    if (!grantHost) return;
    let alive = true;
    void contentApi
      .models({ query: { channelId: grantChannel } })
      .then((result) => {
        if (!alive) return;
        const list = (result?.models || []).map((item) => item.id);
        setModels(list);
        setGrantModel((current) => (list.includes(current) ? current : ""));
      })
      .catch(() => {
        if (alive) setModels([]);
      });
    return () => {
      alive = false;
    };
  }, [grantHost, grantChannel]);

  const saveGrant = async () => {
    if (!grantHost) return;
    if (!grantModel) {
      message.warning("先选模型");
      return;
    }
    setGrantBusy(true);
    try {
      await botHostApi.saveModelGrant(grantHost.id, {
        channelId: grantChannel,
        model: grantModel,
      });
      message.success("已授权：客户端下次心跳会改用平台渠道");
      setGrantHost(null);
      await reload();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setGrantBusy(false);
    }
  };

  const revokeGrant = async () => {
    if (!grantHost) return;
    setGrantBusy(true);
    try {
      await botHostApi.removeModelGrant(grantHost.id);
      message.success("已撤销授权，客户端会清掉平台渠道并切回本地渠道");
      setGrantHost(null);
      await reload();
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setGrantBusy(false);
    }
  };

  const generateBind = useCallback(async () => {
    setBindBusy(true);
    setBindError("");
    try {
      const result = await remoteBindApi.createCode({
        body: { kind: "DESKTOP", siteUrl: window.location.origin },
      });
      if (!result?.code) throw new Error("生成配对码失败");
      setBind(result.code);
    } catch (error) {
      setBind(null);
      setBindError((error as Error).message);
    } finally {
      setBindBusy(false);
    }
  }, []);

  const openBindDialog = () => {
    bindStart.current = new Map(hosts.map((row) => [row.id, row.tokenPrefix]));
    setBind(null);
    setBindError("");
    setBindOpen(true);
    void generateBind();
  };

  const copyBind = async () => {
    if (!bind) return;
    try {
      await navigator.clipboard.writeText(`${bind.serverUrl}\n${bind.code}`);
      message.success("已复制站点地址和配对码");
    } catch {
      message.warning("复制失败，请手动选择复制");
    }
  };

  // 配对码有效期内轻量轮询台账：新主机或令牌变化即视为 AWBotDSH 已完成绑定。
  useEffect(() => {
    if (!bindOpen) return;
    const timer = window.setInterval(() => void reload(), 3000);
    return () => window.clearInterval(timer);
  }, [bindOpen, reload]);

  useEffect(() => {
    if (!bindOpen) return;
    const paired = hosts.find(
      (row) => bindStart.current.get(row.id) !== row.tokenPrefix,
    );
    if (!paired) return;
    setBindOpen(false);
    setBind(null);
    message.success(`已配对「${paired.name}」`);
  }, [hosts, bindOpen, message]);

  const generateQr = useCallback(async () => {
    setQrBusy(true);
    try {
      const siteUrl = window.location.origin;
      const result = await botHostApi.createPairQr({ siteUrl });
      setQr({
        code: result.code,
        expiresAt: result.expiresAt,
        image: result.image,
        siteUrl,
      });
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setQrBusy(false);
    }
  }, [message]);

  const openQrDialog = () => {
    qrStartIds.current = hosts.map((row) => row.id);
    setQr(null);
    setQrOpen(true);
    void generateQr();
  };

  // 手机扫码兑换后，设备台账会多出一台 AWBOT；看到新机就收掉二维码。
  useEffect(() => {
    if (!qrOpen) return;
    const fresh = hosts.find(
      (row) =>
        row.clientKind === "AWBOT" && !qrStartIds.current.includes(row.id),
    );
    if (!fresh) return;
    setQrOpen(false);
    setQr(null);
    message.success(`已配对「${fresh.name}」`);
  }, [hosts, qrOpen, message]);

  // 二维码有效期内轻量轮询台账，配对成功由上一段收口。
  useEffect(() => {
    if (!qrOpen) return;
    const timer = window.setInterval(() => void reload(), 3000);
    return () => window.clearInterval(timer);
  }, [qrOpen, reload]);

  const toggleEnabled = async (row: BotHostView, enabled: boolean) => {
    try {
      await botHostApi.setStatus(row.id, enabled);
      await reload();
      message.success(enabled ? `已启用「${row.name}」` : `已停用「${row.name}」`);
    } catch (error) {
      message.error((error as Error).message);
    }
  };

  const rotate = (row: BotHostView) => {
    request({
      title: isMobile ? "重置 AWBot 配对（需密码）" : "重置主机配对（需密码）",
      content: (
        <div>
          重置后旧配对立即失效，{isMobile ? "手机" : "AWBotDSH"} 会掉线；请重新生成配对码并重新绑定。
          <br />
          确认重置「{row.name}」的配对？
        </div>
      ),
      okText: "重置配对",
      onOk: async () => {
        await botHostApi.rotateToken(row.id);
        message.success(
          isMobile
            ? "已重置配对，请在 AWBot 重新扫码或输入配对码"
            : "已重置配对，请生成新的配对码并在 AWBotDSH 设备绑定里重新提交",
        );
        await reload();
      },
    });
  };

  const remove = (row: BotHostView) => {
    request({
      title: "删除主机（需密码）",
      content: (
        <div>
          删除会一并清掉这台主机的对话、指令队列、定时任务与运行记录，客户端随即掉线。
          <br />
          确认删除「{row.name}」？
        </div>
      ),
      danger: true,
      okText: "确认删除",
      onOk: async () => {
        await botHostApi.remove(row.id);
        await reload();
      },
    });
  };

  const columns: ColumnsType<BotHostView> = [
    {
      title: "主机",
      dataIndex: "name",
      key: "name",
      width: 220,
      render: (value: string, row) => (
        <Space orientation="vertical" size={0}>
          <b>{value}</b>
          <span className="text-12 muted">{hostHint(row)}</span>
        </Space>
      ),
    },
    {
      title: "状态",
      dataIndex: "status",
      key: "status",
      width: 160,
      render: (value: string, row) => (
        <Space orientation="vertical" size={2}>
          <Space size={6}>
            <Tag color={hostStatusColor(value)}>
              {HOST_STATUS_LABEL[value] || value}
            </Tag>
            {row.online ? null : (
              <span className="text-12 muted">不在线时指令照排队</span>
            )}
          </Space>
          <span className="text-12 muted">
            {row.lastSeenAt ? `心跳 ${fmtTime(row.lastSeenAt)}` : "尚未接入"}
          </span>
        </Space>
      ),
    },
    ...(isMobile
      ? [
          {
            title: "手机状态",
            key: "awbot",
            width: 200,
            render: (_: unknown, row: BotHostView) => {
              const awbot = row.awbot;
              return (
                <Space orientation="vertical" size={0}>
                  <span className="text-12">
                    {awbot && awbot.battery
                      ? `电量 ${awbot.battery}%${awbot.charging ? " · 充电中" : ""}`
                      : "电量未上报"}
                  </span>
                  <span className="text-12 muted">
                    {[
                      awbot?.network ? `网络 ${awbot.network}` : "",
                      awbot?.engine ? `引擎 ${awbot.engine}` : "引擎未上报",
                      awbot?.modelSyncedAt ? "模型已同步" : "模型未同步",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </Space>
              );
            },
          },
        ]
      : [
          {
            title: "工作区",
            key: "workspace",
            width: 190,
            render: (_: unknown, row: BotHostView) => (
              <Tooltip title={row.workspace.defaultPath || t("默认工作区")}>
                <Space orientation="vertical" size={0}>
                  <span className="text-12" style={{ maxWidth: 190 }}>
                    {row.workspace.defaultPath || t("默认工作区")}
                  </span>
                  <span className="text-12 muted">
                    {row.workspace.count
                      ? `${row.workspace.count} ${t("个候选目录")}`
                      : t("未上报候选目录")}
                  </span>
                </Space>
              </Tooltip>
            ),
          },
        ]),
    {
      title: "平台模型",
      key: "modelGrant",
      width: 210,
      render: (_, row) => {
        const grant = row.modelGrant;
        const sourceLabel =
          grant?.source === "default"
            ? "跟随平台默认"
            : grant?.source === "client"
              ? "客户端同步"
              : "平台授权";
        return (
          <Space orientation="vertical" size={0}>
            <span className="text-12">
              {grant
                ? `${grant.channelName} · ${grant.model}`
                : "未配置（跟随平台默认模型）"}
            </span>
            <span className="text-12 muted">
              {grant
                ? grant.available
                  ? sourceLabel
                  : `${sourceLabel} · 渠道已不可用`
                : "平台「模型设置 → 文本」配好后自动生效"}
            </span>
            <Button
              size="small"
              type="link"
              style={{ padding: 0, height: "auto" }}
              onClick={() => void loadGrant(row)}
            >
              {grant && grant.source !== "default" ? "调整" : "授权平台模型"}
            </Button>
          </Space>
        );
      },
    },
    {
      title: "待执行",
      dataIndex: "pendingCount",
      key: "pendingCount",
      width: 90,
      render: (value: number) => (value ? <b>{value} 条</b> : "—"),
    },
    {
      title: "令牌",
      dataIndex: "tokenPrefix",
      key: "tokenPrefix",
      width: 130,
      render: (value: string) => <span className="mono text-12">{value}…</span>,
    },
    {
      title: "客户端",
      dataIndex: "clientVersion",
      key: "clientVersion",
      width: 110,
      render: (value: string, row) => (
        <Space orientation="vertical" size={0}>
          <span className="mono text-12">{value || "—"}</span>
          <span className="text-12 muted">{row.lastIp || "—"}</span>
        </Space>
      ),
    },
    {
      title: "启用",
      dataIndex: "enabled",
      key: "enabled",
      width: 70,
      render: (value: boolean, row) => (
        <Switch
          size="small"
          checked={value}
          onChange={(next) => void toggleEnabled(row, next)}
        />
      ),
    },
    {
      title: "操作",
      key: "actions",
      width: 190,
      render: (_, row) => (
        <Space size={4}>
          <Button
            size="small"
            icon={<MessageOutlined aria-hidden />}
            onClick={() => onOpenChat(row.id)}
            title="打开对话"
          />
          <Button size="small" onClick={() => rotate(row)}>
            重置配对
          </Button>
          <Button size="small" danger onClick={() => remove(row)}>
            删
          </Button>
        </Space>
      ),
    },
  ];

  return (
    <Panel
      title={isMobile ? "AWBot 手机" : "Bot 主机"}
      titleBadge={`${hosts.length} 台`}
      extra={
        isMobile ? (
          <Button type="primary" onClick={openQrDialog}>
            配对手机
          </Button>
        ) : (
          <Button type="primary" onClick={openBindDialog}>
            生成配对码
          </Button>
        )
      }
    >
      {!isMobile ? (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          title={
            <span>
              平台地址：
              <Typography.Text code copyable={{ text: origin || undefined }}>
                {origin || "当前站点地址"}
              </Typography.Text>
              <Button type="link" size="small" onClick={() => void copyRemoteDomain()}>
                复制域名
              </Button>
            </span>
          }
          description={
            <div className="text-12">
              配对码由本站生成：点右上角「生成配对码」，在 AWBotDSH 打开「设置 → 账号与余额 → 设备绑定」，
              填弹窗里的平台地址和配对码即可。配对码 10 分钟内有效、一码一设备；配对成功后本页状态变为「在线」。
            </div>
          }
        />
      ) : null}
      {hosts.length ? (
        <Table<BotHostView>
          rowKey="id"
          size="small"
          columns={columns}
          dataSource={hosts}
          scroll={{ x: "max-content" }}
          pagination={false}
        />
      ) : (
        <EmptyState
          text={
            isMobile
              ? "还没有 AWBot 手机：点「配对手机」生成二维码和配对码，用手机 AWBot「连接平台」扫码，或手动输入站点地址和配对码。"
              : "还没有 AWBotDSH 主机：点「生成配对码」，在客户端「设置 → 账号与余额 → 设备绑定」填入平台地址和配对码。"
          }
          action={
            isMobile ? (
              <Button type="primary" onClick={openQrDialog}>
                配对手机
              </Button>
            ) : (
              <Button type="primary" onClick={openBindDialog}>
                生成配对码
              </Button>
            )
          }
        />
      )}

      <Modal
        open={bindOpen}
        title="生成 AWBotDSH 配对码"
        onCancel={() => setBindOpen(false)}
        footer={
          <Space>
            <Button onClick={() => void generateBind()} loading={bindBusy}>
              重新生成
            </Button>
            <Button type="primary" onClick={() => setBindOpen(false)}>
              完成
            </Button>
          </Space>
        }
        destroyOnHidden
        width={560}
      >
        <Space orientation="vertical" size={12} style={{ width: "100%" }}>
          <Alert
            type="info"
            showIcon
            title="在 AWBotDSH 打开「设置 → 账号与余额 → 设备绑定」，填下面的平台地址和配对码即可；主机名由客户端自报，不用手填。"
          />
          {bindError ? <Alert type="error" showIcon title={bindError} /> : null}
          {bind ? (
            <>
              <div className="text-12 muted">平台地址</div>
              <Typography.Text code copyable={{ text: bind.serverUrl }}>
                {bind.serverUrl}
              </Typography.Text>
              <div className="text-12 muted">配对码</div>
              <div
                style={{
                  fontSize: 28,
                  letterSpacing: 4,
                  fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
                }}
              >
                {bind.code}
              </div>
              <Button icon={<CopyOutlined aria-hidden />} onClick={() => void copyBind()}>
                复制地址和配对码
              </Button>
              <div className="text-12 muted">
                有效期至 {fmtTime(bind.expiresAt)}，一码一设备；配对成功后本弹窗会自动收掉。
              </div>
            </>
          ) : (
            <div className="text-12 muted">
              {bindBusy ? "正在生成配对码…" : "还没有生成配对码"}
            </div>
          )}
        </Space>
      </Modal>

      <Modal
        open={qrOpen}
        title="配对 AWBot 手机"
        onCancel={() => setQrOpen(false)}
        footer={
          <Space>
            <Button onClick={() => void generateQr()} loading={qrBusy}>
              重新生成
            </Button>
            <Button type="primary" onClick={() => setQrOpen(false)}>
              完成
            </Button>
          </Space>
        }
        destroyOnHidden
        width={560}
      >
        <Space orientation="vertical" size={12} style={{ width: "100%" }}>
          {qr ? (
            <>
              <Alert
                type="info"
                showIcon
                title="手机打开 AWBot →「连接平台」→「扫码配对」扫描二维码；扫不了时手动输入站点地址和配对码。主机名由手机自报，不用手填。"
              />
              <div className="text-12 muted">站点地址</div>
              <Typography.Text code copyable={{ text: qr.siteUrl }}>
                {qr.siteUrl}
              </Typography.Text>
              <div style={{ display: "flex", justifyContent: "center" }}>
                <Image
                  src={qr.image}
                  alt="AWBot 扫码配对二维码"
                  width={240}
                  height={240}
                  preview={false}
                />
              </div>
              <div className="text-12 muted" style={{ textAlign: "center" }}>
                扫不了码时手动输入配对码：
                <Typography.Text code>
                  {qr.code.replace(/(.{4})/g, "$1 ").trim()}
                </Typography.Text>
              </div>
              <div className="text-12 muted" style={{ textAlign: "center" }}>
                有效期至 {fmtTime(qr.expiresAt)}，用后即废；重新生成不会作废上一张，等它自然过期即可。
              </div>
            </>
          ) : (
            <div className="text-12 muted">正在生成二维码…</div>
          )}
        </Space>
      </Modal>

      <Modal
        open={Boolean(grantHost)}
        title={`平台模型授权 · ${grantHost?.name || ""}`}
        width={560}
        onCancel={() => setGrantHost(null)}
        onOk={() => void saveGrant()}
        okText={grantBusy ? "保存中" : "授权"}
        cancelText="取消"
        confirmLoading={grantBusy}
        destroyOnHidden
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 12 }}
          title="授权后平台会在心跳里把这个渠道的真实密钥交给这台主机的客户端，客户端据此调模型；撤销后客户端清掉平台渠道。客户端改了自己的模型设置时，会在「模型设置」里落一条「AWBotDSH · 主机名」渠道并同步到这里。"
        />
        <div className="data-table-form">
          <label className="data-table-form-item">
            <span className="data-table-form-label">模型渠道</span>
            <Select
              value={grantChannel}
              options={[
                { value: -1, label: "本站内置渠道（按积分计费）" },
                { value: 0, label: "AIPDD 渠道（本人绑定或平台 Key）" },
                ...channels.map((channel) => ({
                  value: channel.id,
                  label: channel.name,
                })),
              ]}
              onChange={(value) => setGrantChannel(value)}
            />
          </label>
          <label className="data-table-form-item">
            <span className="data-table-form-label">模型</span>
            <Select
              showSearch
              value={grantModel || undefined}
              placeholder={models.length ? "选择模型" : "该渠道没有返回模型清单"}
              options={models.map((model) => ({ value: model, label: model }))}
              onChange={(value) => setGrantModel(value)}
              notFoundContent={models.length ? null : "先选渠道"}
            />
          </label>
        </div>
        {grantHost?.modelGrant && grantHost.modelGrant.source !== "default" ? (
          <Button danger onClick={() => void revokeGrant()} loading={grantBusy}>
            撤销授权
          </Button>
        ) : null}
      </Modal>
      {modal}
    </Panel>
  );
}
