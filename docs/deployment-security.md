# 部署安全清单（根凭据 / 云凭据 / 备份）

> 目标：仓库、镜像、日志和备份里都不出现真实密钥；根密钥与数据库分离；云厂商凭据最小权限、可轮换。

## 1. 根凭据放哪里

以下凭据**不放进 Git、不烘进镜像、不放进业务数据库**：

- `DATABASE_URL` / 数据库账号口令
- `JWT_SECRET`
- `EXTERNAL_CRED_KEY`（业务凭据密文的加密根密钥）
- `ADMIN_PASSWORD`（仅首次建管理员使用）
- `AWBOT_REMOTE_INTERNAL_SECRET`
- `INTERNAL_TOKEN` / `SCRM_MATCH_SECRET`

推荐顺序：

1. 生产多实例：Vault、云 KMS / Secrets Manager、Kubernetes External Secrets 等外部 Secret 管理；
2. 单机 Docker：`docker compose` secrets 文件（本仓库使用 `./secrets/*`，由 `pnpm setup:env` 生成，权限 600、目录 700）；
3. 本地开发：`backend/.env`（已被 `.gitignore` 忽略）。

应用侧统一支持 `<NAME>_FILE`：Docker secrets 挂到 `/run/secrets/<name>` 后，设置 `DATABASE_URL_FILE`、`JWT_SECRET_FILE`、`EXTERNAL_CRED_KEY_FILE` 等即可，见 `backend/src/common/secret-files.ts`。

数据库建议再拆分账号：运行时账号只保留 DML 权限；迁移使用 `MIGRATION_DATABASE_URL`（或 `MIGRATION_DATABASE_URL_FILE`），`prisma:migrate:deploy` 会优先使用它。当前 compose 默认只有一个账号，生产部署应按数据库能力自行拆分。

## 2. 业务云凭据

OSS、阿里云短信/邮件/内容安全、腾讯企点、SMTP、微信等属于**运行时业务凭据**，优先在后台专用入口保存：

- 服务端加密入库（AES-256-GCM，根密钥来自 `EXTERNAL_CRED_KEY`）；
- 接口只回掩码或布尔状态；
- 通用 `/enterprise/admin/settings` 不返回敏感键（见 `backend/src/common/sensitive-settings.ts`）；
- 环境变量只作为尚未在后台保存时的兜底。

OSS 额外要求：

- 生产使用 STS 临时凭据，RAM 权限限制到指定 Bucket / 目录；
- 浏览器直传只拿到 `AccessKeyId`、policy、签名与 STS Token，Secret 永不出后端；
- 敏感资产使用私有桶 + 签名 URL；公开桶只放确定可公开的素材。

## 3. 备份

- 平台升级的代码备份默认排除 `.env` / `.env.*`（见 `backend/src/upgrade/upgrade-backup.service.ts`）；
- 数据库备份只包含凭据密文；`EXTERNAL_CRED_KEY` 不跟随备份存放；
- 备份目录 700、文件 600，访问与恢复写入审计；
- 离线备份建议再加密，并与根密钥分开保管。

## 4. 日志与前端

- 统一日志脱敏覆盖 `Authorization`、`x-oss-security-token`、`LTAI...`、`AKID...`、`sk-...`、带口令的连接串；
- 前端不接触服务端根密钥与云 Secret；
- 管理员界面只显示掩码，不提供“查看明文”入口。

## 5. CI 与发布

- CI 执行 `node scripts/scan-secrets.mjs`，只扫 Git 跟踪文件；测试 fixture 有显式 allowlist；
- 发版前手动运行 `pnpm scan:secrets:history` 扫历史；
- GitHub 开启 Secret Scanning 与 Push Protection；
- CI/CD 优先使用 OIDC 换取云短期凭据，不在 GitHub Secrets 中长期保存 AccessKey。

## 6. 轮换

- 根密钥轮换：先更新 Secret，再滚动重启；`EXTERNAL_CRED_KEY` 轮换需要重加密已存业务凭据，不能直接替换；
- 云凭据轮换：后台保存新 Key → 验证 → 停用旧 Key；
- 管理员口令：首次登录强制修改，之后按周期轮换；
- 任何凭据一旦进入聊天、日志或 Git 历史，视为已泄露：先轮换，再处理历史。

## 7. 容器与主机

- api/web 业务容器不挂 Docker socket；Docker 一键升级只给独立 `upgrade-agent`；
- 生产建议非 root、只读根文件系统、`no-new-privileges`、最小网络暴露；
- 主机 `.env` / `secrets/` 权限收紧，禁止同步到网盘、代码仓库或聊天工具。