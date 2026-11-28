---
name: insight-agent-qlib
description: 在用户 Python 环境运行 qlib 全量回测与 GBDT、LSTM、强化学习训练；平台服务器不执行。
---

# qlib 资产研究作业

## 边界

只在用户授权的工作区运行。消耗用户本地算力、自有模型渠道或算力 plaza 积分；平台不代跑、不新增扣费科目。禁止高频与分钟级撮合。

## 输入

`input.json` 必须包含 `quotes` 与 `config`。行情字段为 `symbol,tradeDate,open,high,low,close,volume`；配置包含 `start,end,market,benchmark,model`。

## 执行

1. 运行 `python scripts/run.py --input input.json --output-dir .`。
2. 脚本检查 Python 与 qlib；缺依赖时输出 `status=missing_dependency` 与安装命令，不伪造结果。
3. 安装依赖后按 `config` 初始化 qlib、构建数据集、训练或回测。

## 输出

必须写 `result.json`，包含 `metrics,equityCurve,trades`；同时写 `run.log` 与 `usage.json`。将 `result.json` 导入平台，按 `runId` 幂等回填。
