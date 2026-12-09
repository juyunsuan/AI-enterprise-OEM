import {
  defaultP2PEnvSettings,
  loadP2PEnvSettings,
  saveP2PEnvSettings,
  type P2PEnvSettings,
} from './env-settings.ts'

/** 环境级 P2P 配置的 Client 读取面：在 cordis ClientContext 内使用的服务。 */
export interface P2PEnvClientSettings {
  get(): P2PEnvSettings
  update(patch: Partial<P2PEnvSettings>): Promise<P2PEnvSettings>
}

/**
 * 用宿主服务实现 Client 读取面：任何插件或经插件转封装的技能都通过
 * `ctx.p2pEnv` 发现并调用同一份配置，不各自读环境变量或私有文件。
 */
/** 宿主 P2P 环境服务在本读取面上的最小可调用接口。 */
interface P2PEnvHostService {
  get?: () => P2PEnvSettings
  update?: (patch: Partial<P2PEnvSettings>) => Promise<P2PEnvSettings>
}

export function createP2PEnvClientSettings(getService: () => P2PEnvHostService | undefined): P2PEnvClientSettings {
  return {
    get: () => getService()?.get?.() ?? defaultP2PEnvSettings(),
    update: async (patch) => {
      const service = getService()
      if (service?.update) return service.update(patch)
      return saveP2PEnvSettings(patch)
    },
  }
}

/** 没有宿主服务时（例如独立打开面板）直接读写共享配置文件。 */
export async function readP2PEnvSettings(): Promise<P2PEnvSettings> {
  return loadP2PEnvSettings()
}
