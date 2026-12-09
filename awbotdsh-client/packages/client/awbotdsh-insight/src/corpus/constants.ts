/** 共享数据层的数据集 key：成员采集后贡献，分析时从共享层同步回本机。 */
export const CORPUS_DATASETS = {
  hotspot: 'insight-content',
  trend: 'insight-product',
} as const

export type CorpusScope = keyof typeof CORPUS_DATASETS

/** 共享同步导入时使用的数据源名；与用户自建源头区分。 */
export const CORPUS_SOURCE_NAME = '共享数据（P2P）'

/** 单次贡献/同步的条数上限，避免一次操作过长。 */
export const CORPUS_BATCH_LIMIT = 500

/** 单次同步最多导入的共享行数。 */
export const CORPUS_SYNC_LIMIT = 2000
