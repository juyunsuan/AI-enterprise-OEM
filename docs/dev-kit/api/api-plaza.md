<!-- 自动生成，请勿手改。源：packages/contracts/src；命令：pnpm api:index -->

# 业务域：api-plaza（`api-plaza`）

> 自动派生摘要。完整 schema 在 `docs/api/openapi.json` 按 path 查找；不要整份加载。

| 操作 ID | 方法 | 路径 | 动作 | 读写 | 通道 | 路径参数 | 查询 | 请求体 | 响应 |
|---|---|---|---|---|---|---|---|---|---|
| `Ap_catalog` | GET | `/enterprise/api-plaza/catalog` | 目录 | 读 | session(会话) |  | platform, operation, keyword |  | data |
| `Ap_connection` | GET | `/enterprise/api-plaza/connection` | 连接 | 读 | session(会话) |  |  |  | data |
| `Ap_detail` | GET | `/enterprise/api-plaza/interfaces/:id` | 详情 | 读 | session(会话) | id |  |  | data |
| `Ap_trial` | POST | `/enterprise/api-plaza/trial` | 试算 | 写 | session(会话) |  |  | interfaceId, keyword, id, url, parentId, commentId, type, cursor, includeVideoUrl | data |
| `Ap_usage` | GET | `/enterprise/api-plaza/usage` | 用量 | 读 | session(会话) |  | page, pageSize, source, platform, operation, settleState, from, to |  | data |
| `Ap_usageSummary` | GET | `/enterprise/api-plaza/usage/summary` | 用量摘要 | 读 | session(会话) |  | days |  | data |

返回 `INDEX.md`。

