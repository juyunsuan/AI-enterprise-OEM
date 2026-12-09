export interface ComfyExtensionConfig {
  customNodesDir?: string
  frontendExtensionsDir?: string
}

export interface ComfyExtensionResult {
  status: 'installed' | 'unconfigured' | 'failed'
  mode?: 'custom_nodes' | 'frontend'
  directory?: string
  message: string
  messageEn: string
}

export function installComfyExtension(config: ComfyExtensionConfig, bridgeOrigin: string): Promise<ComfyExtensionResult>
