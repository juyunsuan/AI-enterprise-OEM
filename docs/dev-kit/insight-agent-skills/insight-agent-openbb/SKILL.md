---
name: insight-agent-openbb
description: 使用用户自有 OpenBB 授权与 API Key 导出标准化市场数据，再导入平台；不内置供应商。
---

# OpenBB 授权取数作业

## 边界

用户自行保证数据授权、Provider 条款与 API Key 安全。禁止绕过登录、验证或访问控制；不抓取未授权行情接口。

## 输入

`input.json` 必须包含 `symbols,domain,start,end`；Provider 与凭据从用户环境变量读取，不写入作业包。

## 执行

运行 `python scripts/run.py --input input.json --output-dir .`。缺依赖或凭据时写 `missing_dependency` 或 `missing_credential`，给出配置提示但不回显密钥。

## 输出

`result.json` 必须包含 `rows,source,licenseNote`，并写 `run.log,usage.json`。`rows` 需符合平台行情 / 估值 / 新闻导入 schema。
