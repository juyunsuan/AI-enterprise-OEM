# PostgreSQL 旧迁移归档

此目录保留早期 PostgreSQL 迁移历史，仅作审计参考，任何脚本都不会执行它。

当前 PostgreSQL 建表由 `schema.prisma` 派生 `schema.postgres.prisma` 后通过 `db push` 完成（见 `scripts/lib/schema-deploy.mjs`）。确认不再需要历史审计后，可整体删除本目录。