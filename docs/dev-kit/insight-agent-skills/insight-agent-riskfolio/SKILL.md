---
name: insight-agent-riskfolio
description: 在用户 Python 环境运行 Riskfolio 全量风险度量、HRP、HERC 与凸优化；平台只提供轻量子集。
---

# Riskfolio 组合优化作业

## 边界

只在用户环境执行，依赖与求解器许可由用户承担。不自动改持仓，不输出收益承诺。

## 输入

`input.json` 必须包含 `returns`（二维数组或带日期表）与 `constraints`；约束支持 `longOnly,minWeight,maxWeight,riskMeasure,objective`。

## 执行

运行 `python scripts/run.py --input input.json --output-dir .`。缺依赖时写 `missing_dependency`；具备 Riskfolio 与 CVXPY 时按约束优化并采样有效前沿。

## 输出

`result.json` 必须包含 `weights,frontier,riskContributions`，并写 `run.log,usage.json`。结果导入平台后只展示建议，不执行交易。
