<!-- 自动生成，请勿手改。源：packages/contracts/src；命令：pnpm api:index -->

# 业务域：kb-service（`kb-service`）

> 自动派生摘要。完整 schema 在 `docs/api/openapi.json` 按 path 查找；不要整份加载。

| 操作 ID | 方法 | 路径 | 动作 | 读写 | 通道 | 路径参数 | 查询 | 请求体 | 响应 |
|---|---|---|---|---|---|---|---|---|---|
| `AdminKbSvc_itemList` | GET | `/enterprise/kb-service/admin/items` | 明细列表 | 读 | session(会话) |  | systemId |  | data |
| `AdminKbSvc_saveItem` | POST | `/enterprise/kb-service/admin/items` | 保存明细 | 写 | session(会话) |  |  | id, systemId, title, description, fileName, fileSize, mimeType, ossKey, sha256, sortOrder, enabled | data |
| `AdminKbSvc_removeItem` | DELETE | `/enterprise/kb-service/admin/items/:id` | 删除明细 | 写 | session(会话) | id |  |  | data |
| `AdminKbSvc_systems` | GET | `/enterprise/kb-service/admin/systems` | SYSTEMS | 读 | session(会话) |  | topicId |  | data |
| `AdminKbSvc_saveSystem` | POST | `/enterprise/kb-service/admin/systems` | 保存SYSTEM | 写 | session(会话) |  |  | id, topicId, name, description, sortOrder, enabled | data |
| `AdminKbSvc_removeSystem` | DELETE | `/enterprise/kb-service/admin/systems/:id` | 删除SYSTEM | 写 | session(会话) | id |  |  | data |
| `AdminKbSvc_topics` | GET | `/enterprise/kb-service/admin/topics` | 主题 | 读 | session(会话) |  |  |  | data |
| `AdminKbSvc_saveTopic` | POST | `/enterprise/kb-service/admin/topics` | 保存主题 | 写 | session(会话) |  |  | id, name, description, sortOrder, enabled | data |
| `AdminKbSvc_removeTopic` | DELETE | `/enterprise/kb-service/admin/topics/:id` | 删除主题 | 写 | session(会话) | id |  |  | data |
| `KbSvc_catalog` | GET | `/enterprise/kb-service/catalog` | 目录 | 读 | session(会话) |  |  |  | data |
| `KbSvc_items` | GET | `/enterprise/kb-service/items` | 明细 | 读 | session(会话) |  | systemId |  | data |
| `KbSvc_manifest` | GET | `/enterprise/kb-service/manifest` | MANIFEST | 读 | session(会话) |  |  |  | data |

返回 `INDEX.md`。

