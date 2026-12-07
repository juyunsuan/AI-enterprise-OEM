import { z } from "zod";

/**
 * Remote 设备绑定：平台生成一次性绑定码，设备（AWBotDSH / DSH Go）在目标 Server
 * 上用 URL + 码一次完成平台账号、Remote Host/Client 身份与服务器档案的绑定。
 *
 * 一码一设备、10 分钟有效；桌面码允许 host+client，手机码只允许 client。
 * 站内端点走 code/message/data 信封；设备通道（/api/public/awbotdsh/bind/resolve）
 * 使用极简 { ok, ... } 信封，只由 awbot-remote 持内部密钥调用。
 */

/** 绑定码有效期：与“一码一设备、10 分钟”口径一致。 */
export const REMOTE_BIND_CODE_TTL_SECONDS = 600;

export const REMOTE_BIND_DEVICE_KINDS = ["DESKTOP", "MOBILE"] as const;
export type RemoteBindDeviceKind = (typeof REMOTE_BIND_DEVICE_KINDS)[number];
export const remoteBindDeviceKindSchema = z.enum(REMOTE_BIND_DEVICE_KINDS);

/** 绑定码在界面上只展示一次；库内只存 sha256。 */
export const remoteBindCodeViewSchema = z.object({
  code: z.string(),
  expiresAt: z.string(),
  serverUrl: z.string(),
});
export type RemoteBindCodeView = z.infer<typeof remoteBindCodeViewSchema>;

export const remoteBindDeviceViewSchema = z.object({
  deviceId: z.string(),
  role: z.enum(["host", "client"]),
  name: z.string(),
  platform: z.string(),
  clientVersion: z.string(),
  harnessVersion: z.string().nullable().optional(),
  online: z.boolean().optional(),
  lastSeenAt: z.number().nullable().optional(),
});
export type RemoteBindDeviceView = z.infer<typeof remoteBindDeviceViewSchema>;

/* ------------------------------------------------------- 设备通道 resolve */

export const remoteBindDeviceDescriptorSchema = z.object({
  deviceId: z.string().min(8).max(64),
  name: z.string().min(1).max(80),
  role: z.enum(["host", "client"]),
  platform: z.string().min(1).max(32),
  identityKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  clientVersion: z.string().max(64).nullish(),
  harnessVersion: z.string().max(64).nullish(),
});
export type RemoteBindDeviceDescriptor = z.infer<
  typeof remoteBindDeviceDescriptorSchema
>;

export const remoteBindResolveSchema = z.object({
  v: z.literal(1),
  code: z.string().trim().toUpperCase(),
  serverUrl: z.string().url(),
  devices: z.array(remoteBindDeviceDescriptorSchema).min(1).max(2),
});
export type RemoteBindResolveRequest = z.infer<typeof remoteBindResolveSchema>;

/* --------------------------------------------------------------- 端点清单 */

const envelope = <T extends z.ZodType>(data: T) =>
  z.object({
    code: z.number(),
    message: z.string(),
    data: data.nullable(),
  });

const emptyQuery = z.object({});

export const remoteBindEndpoints = {
  RemoteBind_createCode: {
    method: "post" as const,
    path: "/enterprise/remote-bind/codes",
    params: z.object({}),
    query: emptyQuery,
    body: z.object({
      kind: remoteBindDeviceKindSchema,
      /** 当前访问地址（可含 IP）；留空才回落到站点设置。 */
      siteUrl: z.string().max(300).optional(),
    }),
    response: envelope(z.object({ code: remoteBindCodeViewSchema })),
  },
  RemoteBind_devices: {
    method: "get" as const,
    path: "/enterprise/remote-bind/devices",
    params: z.object({}),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ list: z.array(remoteBindDeviceViewSchema) })),
  },
  RemoteBind_revokeDevice: {
    method: "delete" as const,
    path: "/enterprise/remote-bind/devices/:deviceId",
    params: z.object({ deviceId: z.string().min(8).max(64) }),
    query: emptyQuery,
    body: z.undefined(),
    response: envelope(z.object({ status: z.literal("revoked") })),
  },
};
