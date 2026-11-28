---
name: insight-agent-lgd
description: 在用户 Python 环境运行 openLGD 单机构统计 LGD 模型；不实现联邦学习。
---

# 单机构 LGD 作业

## 边界

只做单机构统计分析与内部验证，不做多机构联邦学习，不替代会计计提或监管报送。

## 输入

`input.json` 必须包含 `samples,features,recovery`；样本含 `ead,recoveryTime,discountRate` 等可选字段。

## 执行

运行 `python scripts/run.py --input input.json --output-dir .`。缺依赖时写 `missing_dependency`；具备 openLGD 或 sklearn 时拟合单机构模型并做分组验证。

## 输出

`result.json` 必须包含 `coefficients,metrics,groups`，并写 `run.log,usage.json`。结果需标注样本期、验证口径与信息缺口。
