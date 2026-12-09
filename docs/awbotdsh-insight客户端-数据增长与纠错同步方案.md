# awbotdsh-insight 客户端：数据增长与纠错同步实施方案

> 2026-12-08（v2，与母机实现对齐）| 对应母机实现：`E:\wwwroot\bigdata\p2p_service`
> 客户端源码：`awbotdsh-client/packages/client/awbotdsh-insight/src/bigdata/`
> 本方案一次全量交付，不分期。

## 结论：客户端需要改造

母机侧（bigdata）已具备：上行 ingest、审核队列、Delta 打包、墓碑纠错、owner 单序列、
签名 Manifest/Registry、DHT 发现。客户端已有的能力是：DHT、自签身份、Registry 多母机合并、
Delta 下载与应用、分片校验、IngestQueue。

**必须改造的客户端项**（按影响排序）：

1. Delta 追赶：只拉最近 3 个 → 按水位补齐。
2. 删除/取代：处理 `removed_shards`、`superseded`、`replaced_by`。
3. 坏 Delta：隔离并重下，不静默跳过。
4. 连续应用：有缺口必须停，避免旧值覆盖新值。
5. 上报发件箱与回执：断网不丢、审核状态可见。
6. 失败退避与换源：Delta 失败要重试，不要永久卡住。
7. 多母机 owner 感知与源头回退。

**不需要改造**：母机身份/令牌（已自签）、DHT RPC、分片路径、Manifest 验签口径、
现有做种义务评估。

## 0. 目标

让网络形成自循环：

1. **增长上行**：客户端产生的数据（导入、编辑、Agent 分析结果）声明来源后上报母机，
   母机合并、打包 Delta、全网友好分发。
2. **纠错下行**：母机修正或删除后，客户端异步拉取墓碑/覆盖 Delta，自动修复本地分片与缓存。
3. **自愈**：Base 片被母机 revision+1 取代、Delta 损坏、下载中断都能自动恢复。
4. **多母机**：同一数据集只有一条 Delta 序列（owner），客户端从任一母机/peer 取文件，
   数据找不到时回退到母机源头。
5. **去中心**：不依赖中心域名；发现靠 DHT + 局域网；身份自签。

## 1. 现状与缺口（基于真实代码）

| 位置 | 现状 | 缺口 |
|---|---|---|
| `sync.ts` `pullManifests` | 只拉 `manifest.deltas.slice(-3)` | 长时间离线会漏 Delta；`removed_shards` 未处理 |
| `sync.ts` | 清单合并 | 同数据集多母机时没有 owner 概念，依赖 seq 不冲突 |
| `p2p/downloader.ts` `downloadDelta` | 按 sha256 校验后写 `deltas_seen` | 失败只记 `delta_failures`，没有退避重试/换源 |
| `engine.ts` `applyDeltas` | 按 seq 升序应用，墓碑删除 | 坏 Delta 静默跳过且不隔离，可能永久缺一段 |
| `engine.ts` | Base + Delta 合并 | Base 被 `superseded/replaced_by` 后没有主动换片 |
| `sync.ts` `verifyHeld` | 抽样重算摘要，失败降级 | 降级后不按 `replaced_by` 重新下载新片 |
| `ingest.ts` `IngestQueue` | 本地 inbox + 批量上报 | `contributeBack` 默认关；无上报回执、无审核状态回传 |
| `registry.ts` | 多公钥验签、按数据集合并 | `removed` 的“所有母机都不再列出才移除”需确认实现 |
| `state-db.ts` | inbox、deltas_seen、delta_failures、dataset_watermark | 缺 outbox 回执、owner 缓存、import 记录 |

### 1.1 与母机现状的对照（2026-12-08 核实）

| 契约 | 母机现状 | 客户端影响 |
|---|---|---|
| 端口 | 数据面 47753、控制面 47755 | 客户端 47653/47654/47660 不冲突，无需改 |
| 双栈 | 母机 IPv4 + IPv6 同时监听 | 客户端 `peerBind` 允许任意合法 IPv4/IPv6，IPv6 绑定时 `ipv6Only:false`；LAN 同时 UDP4/UDP6（已实施） |
| 身份 | 自签 Ed25519，`peer_id=sha256(pk)` | 已具备 |
| 令牌 | 自签或中心签发均可；自签须真签名 | 已具备 |
| 上行 | `POST /p2p/ingest/events`（scope=ingest） | 需 outbox/回执 |
| 审核 | staging；通过后 `manual/merge/publish` | 需展示审核状态 |
| Delta | `delta` 表 + `op`；Manifest 给 `rows/bytes` | 需连续应用、墓碑处理 |
| 取代/删除 | Manifest `removed_shards`、`replaced_by` | 需处理 |
| 多母机 | 每数据集单 owner，其余镜像 | 需 owner 感知 |
| 纠错源 | `/p2p/correction` 仅母机管理员调用 | 客户端只消费 Delta |

## 2. 设计原则

- **客户端只提交，不管理**：客户端只能提交增长数据、消费 Delta、展示回执；审核（accept/reject）、纠错（update/delete）、打包、压缩等管理动作只属于母机运维面（母机 `/p2p/ingest/review`、`/p2p/correction`、`/p2p/delta/pack` 均要求运维密钥）。客户端不持有、不转发、不诱导下发运维密钥。
- **签名优先**：Registry/Manifest/Catalog 未通过信任公钥验签，一律不落盘、不路由。
- **单序列**：同一 dataset 的 Delta seq 全局唯一（母机 owner 规则）；客户端不得自行改号。
- **幂等**：Delta 以 `(dataset, seq, sha256)` 去重；重复应用 upsert 幂等，墓碑幂等。
- **墓碑优先**：同 id 既有 upsert 又有墓碑时，按 seq 后者覆盖前者。
- **不信任 peer**：piece 逐一哈希、整片 sha256/Merkle 校验，失败换源。
- **声明即义务**：上报增长与做种声明要可持续；无贡献不索取由母机配额执行。
- **可回滚**：全部改动受 `contributeBack` 与 `enabled` 开关控制。

## 3. 模块改动（一次交付）

### 3.1 `state-db.ts` / 迁移

新增表（迁移脚本一次建全）：

```sql
-- 上报发件箱：本地事件先落地，网络失败不丢
CREATE TABLE IF NOT EXISTS ingest_outbox (
  event_id TEXT PRIMARY KEY, dataset TEXT NOT NULL, payload_json TEXT NOT NULL,
  provenance_json TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'queued', -- queued/sent/accepted/staging/rejected
  attempt INTEGER NOT NULL DEFAULT 0, next_at TEXT NOT NULL DEFAULT '',
  error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
-- 上报回执：母机接受了什么
CREATE TABLE IF NOT EXISTS ingest_receipts (
  event_id TEXT PRIMARY KEY, accepted INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT '', reason TEXT NOT NULL DEFAULT '', received_at TEXT NOT NULL
);
-- 数据集 owner 缓存（来自 Manifest/母机提示）
CREATE TABLE IF NOT EXISTS dataset_owner (
  dataset TEXT PRIMARY KEY, owner_node TEXT NOT NULL DEFAULT '',
  owner_endpoint TEXT NOT NULL DEFAULT '', epoch INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL
);
-- 导入记录（知识包）
CREATE TABLE IF NOT EXISTS import_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT, pack_id TEXT NOT NULL, revision INTEGER NOT NULL,
  target_kb TEXT NOT NULL, mapping_json TEXT NOT NULL DEFAULT '{}',
  conflict_policy TEXT NOT NULL DEFAULT 'skip', status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL
);
```

`delta_failures` 增加 `attempt INTEGER`、`next_at TEXT`；`deltas_seen` 增加 `sha256` 已存在的校验。

### 3.2 `protocol-client.ts`

- `heartbeatLocal` 保持本地自签（不依赖母机）。
- 新增只读/上报方法：
  - `ingest(events)`：`POST /p2p/ingest/events`，解析 `{accepted, staging, rejected[]}` 并写回执。
  - 回执只读展示：`ingest_receipts` 记录母机返回的 accepted/staging/rejected。
    母机的审核查询 `/p2p/ingest/review` 同样要求运维密钥，普通客户端不调用；
    审核动作（accept/reject）与纠错完全是母机管理员操作，客户端面板不提供。
  - `deltaFrom(endpoint, dataset, seq)`：已存在，补错误码映射与多源换源。
  - `correction` 不由客户端调用（母机管理动作），但客户端要消费其 Delta。
- 所有 `/p2p` 响应统一走现有 `errorFromResponse`，错误码透传。

### 3.3 `sync.ts`

1. **Delta 追赶**：按本地 `dataset_watermark.delta_seq` 拉取**缺失的全部** Delta，而不是 `slice(-3)`。
   单轮上限可配置（默认 50），剩余下一轮继续，避免一次拉爆。
2. **删除/取代**：处理 Manifest 的 `removed_shards` 与 `status=superseded`：
   - 本地片若在 `removed_shards` → 标记 `deprecated`，不再声明做种。
   - 若有 `replaced_by` → 加入下载队列，优先下载新片。
3. **源头回退**：当 DHT 清单为空/验签失败/所有 peer 无响应且 `originBase` 配置存在时，
   直接从母机 HTTP 拉 Registry/Manifest（现有 `ProtocolClient` 路径），并在报告里标记
   `served_by=master`。不内置任何域名，`originBase` 为空则不回退。
4. **owner 感知**：Manifest/母机响应带 owner 时写 `dataset_owner`；上报增长时若本机不是
   目标 owner，提示“数据将提交给 owner 母机”，由 `owner_endpoint` 决定上报地址。
5. **失败退避**：每轮对 `delta_failures` 按 `next_at` 重试，指数退避（30s→60s→…→10min），
   超过 5 次在面板展示可行动错误并允许手动重试。

### 3.4 `p2p/downloader.ts`

- `downloadDelta`：
  - 换源：先在持有该 dataset 的 peer 中按健康度尝试，失败换下一个；最后回退 owner/母机。
  - 校验 `sha256`、写入临时文件后原子 rename。
  - 成功清除 `delta_failures`；失败写 `attempt/next_at/error`。
  - 配额：单轮下载字节数受 `diskBytes` 与日带宽约束，超限硬拒绝并提示。
- `downloadShard` 已按 piece 校验；补“整片 sha256 + Merkle”二次校验（对齐母机 Manifest）。

### 3.5 `engine.ts`

- `applyDeltas`：
  - 只应用连续序列（`seq == last_applied + 1`）；有缺口时停止并上报 `P2P_DELTA_GAP`，
    由 sync 补下载，避免“后一个 Delta 先应用、前一个后到”造成旧值覆盖新值。
  - 坏 Delta：移到隔离目录（`deltas_quarantine/`），标记 `deltas_seen.status='corrupt'`，
    删除本地文件并触发重新下载；不静默跳过。
  - 墓碑：同 id 的墓碑优先于本轮及更早 seq 的 upsert；应用后从 Base 结果删除。
  - 记录 `applied_seq`，面板展示水位与缺口。
- Base 换片：查询时若发现本地 Base 片 `deprecated` 且新片未就绪，返回旧片结果但打
  `stale=true`（不静默）；新片就绪后原子切换。

### 3.6 `ingest.ts`

- `enqueue` 先写 `ingest_outbox`（离线可写），不再直接依赖网络。
- `flush()`：
  - 取 `status='queued' AND next_at<=now` 的批次（≤200 条），`ingest(events)` 上报；
  - `accepted` → 回执并删 outbox；`staging` → 标记等待母机审核；`rejected` → 保存原因；
  - 网络失败 → `attempt+1`、指数退避，不丢事件。
- `contributeBack` 关闭时仍入 outbox，但不上报；面板显示“待上报 N 条”。
- 审核状态通过 `ingestStatus()` 只读拉取并展示（管理员在母机侧操作）。
- 本地先应用：导入自身数据时，先写本地知识库（现有逻辑），再上报母机，避免数据只进网络不进本地。

### 3.7 `registry.ts`

- 多母机合并保持“每发布者一份记录”。
- `removed` 语义：只有**所有可信母机**都不再列出某数据集时才移除；任一母机仍列出则保留。
- 记录过期/签名失败：从缓存移除并记录错误，不参与路由。
- 缓存文件继续按母机公钥分别保存，互不覆盖。

### 3.8 `service.ts`

- 启动顺序：身份 → DHT → LAN → Registry → Sync → PeerServer。
- `sync` 周期内串行执行：`pullManifests → downloadDeltas → applyDeltas → verifyHeld → declareShards → flushOutbox → sendHeartbeat`。
- 关闭时：保留本地数据，停止监听；不做任何“退出即删除”。

## 4. 数据流

### 4.1 增长

```
面板/Agent/导入
  → IngestQueue.validate（来源声明）
  → ingest_outbox（本地持久化）
  → flush(): POST /p2p/ingest/events（自签令牌）
  → 母机 accepted/staging/rejected → ingest_receipts
  → 母机合并业务库 → dirty_rows
  → 母机 Delta 打包 → Manifest 水位+1
  → 各客户端 sync 拉取 Delta → engine 应用
```

### 4.2 纠错

```
母机管理员 /p2p/correction（update/delete）
  → dirty_rows + tombstones
  → 高优先级 Delta（op=upsert/tombstone）
  → Manifest 增量（含 removed_shards / replaced_by）
  → 客户端：
      下载 Delta → 校验 → 连续应用 → 墓碑删除
      旧 Base 片标记 deprecated → 按 replaced_by 下载新片
      摘要校验失败的片 → 降级 → 重新下载
```

## 5. 一致性规则

- `last_applied_seq` 必须连续；缺口补齐前不应用后续 Delta。
- 同一 `(dataset, seq)` 的 sha256 不一致 → 视为分叉/篡改，拒绝并告警（多母机 owner 冲突的信号）。
- 本地 Base 片 sha256 与 Manifest 不一致 → 降级、停止做种、重新下载。
- 墓碑不可被更早的 upsert 复活；更晚的 upsert（seq 更大）可以重新插入同 id。
- 所有决策先验签，后使用；peer 声明的地址必须通过 SSRF 校验（loopback/链路本地拒绝）。

## 6. 安全与隐私

- 节点私钥只在本机 0600 文件/宿主凭据服务，不进状态库、日志、清单。
- 上报事件必须带 `provenance`；客户端在 `validate` 阶段就拒绝不完整声明。
- Delta/分片内容含哈希后的隐私列；客户端不记录明文正文到日志。
- ORG 加密包：客户端导入时需组织密钥；非成员只能得到密文，导入返回 `P2P_ORG_KEY_MISSING` 并给出获取途径。
- 母机下架后，本地副本保留；是否删除由用户操作，不自动删除。

## 7. 配额与错误

| 错误码 | 客户端行为 |
|---|---|
| `P2P_QUOTA_EXCEEDED` | 停止本轮下载/上报，展示已用/上限与恢复方式，不静默降级 |
| `P2P_DELTA_GAP` | 停止应用，触发补下载 |
| `P2P_SHARD_CORRUPT` | 隔离坏片/坏 Delta，换源重下 |
| `P2P_CATALOG_SIGNATURE` | 丢弃目录，回退母机源头（若配置），不路由 |
| `P2P_ORG_KEY_MISSING` | 导入中止，提示联系组织管理员 |
| `P2P_NO_CONTRIBUTION` | 提示先做种/等待配额，不绕过 |
| `P2P_SERVICE_NOT_RUNNING` | 面板提示启动/安装 awbotdsh-p2p |

## 8. 验收（全部必须通过）

1. **增长**：客户端导入 1 条数据 → outbox → 上报 accepted → 母机 Delta → 另一客户端拉到并查询到该行；
   同一 event_id 重复上报只入库一次。
2. **纠错覆盖**：母机 update → 所有客户端在下一次 sync 后查到新值。
3. **删除墓碑**：母机 delete → 客户端查询不到；Base 文件在 compaction 后不含该行。
4. **缺口**：人为删除中间 Delta → 客户端停止应用、自动补下载、应用后数据一致。
5. **坏 Delta**：篡改 Delta → sha256 校验失败 → 隔离、重下、最终一致。
6. **Base 换片**：母机重建 revision+1 → 客户端发现 superseded/replaced_by → 下载新片 → 校验通过。
7. **多母机**：两台母机（一 owner 一镜像）→ 客户端目录合并、Delta 单一序列、不互相覆盖。
8. **源头回退**：关闭 DHT/peer → 配置 originBase 时从母机拉取；未配置时明确报错。
9. **离线**：断网期间增长数据留在 outbox，不丢；恢复后自动上报。
10. **安全**：伪造 Registry/Manifest 签名被拒；上报缺 provenance 被拒；ORG 非成员无法解密。
11. **配额**：超过日带宽/磁盘 → 硬拒绝并显示数值。

## 9. 配置

| 键 | 默认 | 说明 |
|---|---|---|
| `contributeBack` | false | 是否上报增长（关闭时仍入 outbox） |
| `originBase` | 空 | 母机源头地址；空=不回退（不内置域名） |
| `originPubkeys` | [] | 信任的母机公钥（可多个） |
| `deltaBatch` | 50 | 单轮最多追赶的 Delta 数 |
| `deltaRetryMax` | 5 | 单 Delta 重试上限 |
| `outboxBatch` | 200 | 单次上报事件数 |
| `diskBytes` | 2GB | 本地存储上限 |

## 10. 回滚

- 关闭 `contributeBack`：停止上报，不影响查询与做空。
- 迁移只做加列/加表（`ALTER TABLE ... ADD COLUMN` 带存在性守卫），不改不删；但 `user_version` 升到 2 后，旧客户端会拒绝打开（`state-db.ts` 的版本保护），回滚需连带恢复旧客户端。
- Delta 序列保持母机 owner 规则，客户端不产生分叉。

## 11. 实施记录（2026-12-08，客户端侧）

已落地（`awbotdsh-client/packages/client/awbotdsh-insight`）：

| 项 | 实现 |
|---|---|
| 状态库 v2 | `deltas_seen.applied_at`、`delta_failures.attempt/next_at`、`dataset_watermark.applied_seq`、`inbox.next_at`；新表 `ingest_receipts`、`dataset_owner`；迁移为带守卫的加列 |
| Delta 追赶 | `sync.ts` 按 `delta_seq`（已下载最大序号）取全部缺失 Delta，单轮上限 `deltaBatch` |
| 连续应用 | `engine.ts` 从 `applied_seq`（或最小已持有 seq-1）起只应用连续序列，遇缺口/缺文件/坏文件即停 |
| 坏 Delta | 隔离到 `deltas/quarantine/`，`deltas_seen.status='corrupt'`，下轮重下 |
| 墓碑 | 除筛选后的 Delta 行外，按 id 无条件删除墓碑（不受查询筛选影响） |
| 删除/取代 | `removed_shards` → 撤销声明并标 deprecated；`superseded.replaced_by` → 优先入队 |
| 上报回执 | `inbox` 承载发件箱（`next_at` 退避），`ingest_receipts` 记录 accepted/staging/rejected；客户端无审核/纠错入口 |
| 失败退避 | `delta_failures` 指数退避 30s→10min；`dueDeltaFailures` 到期重试 |
| 换源 | Delta 来源 = 健康 peer → owner 端点 → `originBase`，逐个尝试 |
| owner 感知 | 清单携带 owner 时写 `dataset_owner`；心跳只上报 `applied_seq` |
| Merkle | 分片落盘前校验整片 sha256 与 Merkle 根 |

### 11.1 两端合龙（母机 `E:\wwwroot\bigdata\p2p_service` + 客户端）

| 项 | 母机 | 客户端 |
|---|---|---|
| 清单正文 | `transfer.manifest` 输出 `removed_shards`、`superseded[]`、`owners{}`；DHT 记录原样发布签名正文（不再裁剪字段） | `normalizeManifest` 读取 `owners{dataset}`、合并 `superseded` 进 `removed_shards`，保存 `raw` 原样转发 |
| 分片下架 | `visible=0` 分片进 `removed_shards` | 撤销声明 + 标记 `deprecated`，文件留待 GC |
| Base 取代 | `_publish_built` 写 `status=superseded` 与 `replaced_by` | `replaced_by` 指向的新片以高优先级入队 |
| Delta 交换 | `/p2p/delta/{dataset}/{seq}`（母机与 owner） | PeerServer 新增只读 `/p2p/delta/{dataset}/{seq}`，带 `x-delta-sha256` 与上传限速 |
| 换源 | — | Delta 来源 = 健康 peer → owner 端点 → `originBase`，逐个尝试 |
| peer 台账 | — | DHT 邻居写入 `peers_cache`，按持有分片登记 `placements`（SSRF 校验后） |
| 双栈网络 | — | `peerBind` 接受任意合法 IPv4/IPv6；联网闸门改为 IPv4 或 IPv6 任一可用即放行 |
| Delta 双水位 | — | `delta_seq`=已下载最大序号，`applied_seq`=已连续应用，心跳只报后者 |

### 11.2 验证

- 客户端：`tsc -p tsconfig.host.json` 通过；插件测试 40 个文件 356 个用例全过；知识中心测试 6 个全过。
- 母机：`python -m unittest discover -s p2p_service/tests -p "test_*.py"` 32 个用例通过；`p2p_service/tests/e2e.py`（UTF-8、PYTHONPATH=母机根）E2E ALL PASS。

### 11.3 补充实施（第二轮）

| 项 | 实现 |
|---|---|
| 源头回退验签 | `RegistryCache` 新增 `originRegistries`：DHT 无可用目录时直拉 `originBase/p2p/registry`，但必须用信任公钥验签（兼容 `signature` 与 `publisher_signature`），未签名或不信任一律丢弃 |
| 本地 Delta 压实 | 新增 `p2p/delta-compact.ts`：把 `seq <= applied_seq` 的已应用 Delta 合并为 `compacted.sqlite` 基线，原文件删除、`deltas_seen` 标 `compacted`；引擎先应用基线再按连续序列前进，查询结果不变 |
| peer Delta 出口 | PeerServer 的 `/p2p/delta/{dataset}/{seq}` 已覆盖测试 |
| 双栈 | `peerBind` 接受任意合法 IPv4/IPv6；联网闸门 IPv4 或 IPv6 任一可用即放行 |
| 母机 superseded | `transfer.manifest` 的 `superseded` 列表随 `since_version` 过滤 |

### 11.4 第三轮补齐

| 项 | 实现 |
|---|---|
| 查询陈旧标记 | `QueryResult.stale`：active 片不足、只能由 deprecated 旧片应答时返回旧结果并标记，不静默；active 片覆盖时不标记 |
| 面板展示 | 分片页签新增「增量水位（已下载/已应用/缺口）」与「上报回执（母机结果）」两张表；概览沿用贡献队列数字 |
| 日带宽上限 | `BIGDATA_DEFAULTS.dailyReceiveBytes`（10GB）：下载器按 `todayStats().recv_bytes` 硬拒绝分片与 Delta，不静默降级 |
| 导入记录表 | `import_records`：大数据服务建表并提供 `recordImport`/`imports`，经 `awbotdshImportLog` 服务供知识中心在 `downloadIndustry` 成功/失败时回报；路由 `GET/POST /api/insight/bigdata/import(s)` |

### 11.5 真实母机联调（2026-12-08）

新增 `tests/bigdata.live-master.host.spec.ts`：拉起 `E:\wwwroot\bigdata` 的真实 `p2p_service` 进程，用本插件真实模块（DHT、Registry、Downloader、QueryEngine、IngestQueue、ProtocolClient、PeerServer）走完整链路，统计同步量。

联调结果（真实数值来自测试日志）：

| 指标 | 实测 |
|---|---|
| 同步数据集 | 1（docs） |
| 母机清单 | 4 个分片 |
| 客户端持有 | 3 个分片（`initialShards=3`），共 49152 字节，全部声明做种 |
| Delta | 上行事件 staging → 母机审核 → Delta 打包 → 客户端应用；纠错 update 与 delete 墓碑均生效 |

联调中发现并修复的问题：

| 问题 | 修复 |
|---|---|
| 登记数据集后目录版本不变，DHT 同版本记录被丢弃，客户端永远拿到启动时的空目录 | `sources.register_dataset` 递增 `catalog_version` 并触发重发布 |
| 清单正文从未签名，无法发布 | `dht_runtime.publish_once` 用 `signing.sign_obj` 签名清单 |
| 清单版本 0 被夹成 DHT 版本 1，后续同版本全部被拒 | 清单记录版本取 `max(2, manifest_version + 1)` |
| 本机记录同版本不能刷新 | 母机 `RecordTable.put(authoritative)`、客户端 `RecordStore.put(fromNetwork)` |
| 首次下载无 placement，分片下载找不到来源 | 下载器无登记来源时退回全部可查询节点 |
| 清单发布失败会中断整个发布循环 | 单数据集失败只告警并继续 |

联调环境的隔离要求（已写入测试）：显式覆盖 `P2P_SVC_PUBLIC_BASE_URL`、`P2P_SVC_DHT_ADVERTISE`、签名密钥路径并关闭局域网发现，客户端使用独立身份，否则会与机器上常驻的母机串扰。

### 11.6 仍然保留的边界

1. `/p2p/ingest/review`、`/p2p/correction` 的运维密钥鉴权不变：客户端只展示回执，不提供审核/纠错入口。
2. 源头回退的地址解析仍由连接方完成：`endpointAllowed` 只拒绝链路本地/元数据/未指定/组播等字面量，不做 DNS 预解析。
3. 清单合并时旧缓存条目保留到母机显式下架：这是「单台母机只发布部分数据集也不丢数据」的取舍。
