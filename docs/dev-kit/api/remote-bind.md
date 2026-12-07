<!-- 自动生成，请勿手改。源：packages/contracts/src；命令：pnpm api:index -->

# 业务域：remote-bind（`remote-bind`）

> 自动派生摘要。完整 schema 在 `docs/api/openapi.json` 按 path 查找；不要整份加载。

| 操作 ID | 方法 | 路径 | 动作 | 读写 | 通道 | 路径参数 | 查询 | 请求体 | 响应 |
|---|---|---|---|---|---|---|---|---|---|
| `RemoteBind_createCode` | POST | `/enterprise/remote-bind/codes` | 新建活码 | 写 | session(会话) |  |  | kind, siteUrl | data |
| `RemoteBind_devices` | GET | `/enterprise/remote-bind/devices` | DEVICES | 读 | session(会话) |  |  |  | data |
| `RemoteBind_revokeDevice` | DELETE | `/enterprise/remote-bind/devices/:deviceId` | 吊销DEVICE | 写 | session(会话) | deviceId |  |  | data |

返回 `INDEX.md`。

