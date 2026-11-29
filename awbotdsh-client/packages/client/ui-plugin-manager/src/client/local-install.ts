/** Desktop bridge that chooses a local plugin package for the install dialog. */

/** The preload bridge, present only in the local Desktop renderer. */
export interface LocalPluginPicker {
  /**
   * Open the native plugin package chooser.
   * @returns An installable path, or null when the operator cancels.
   */
  pick(): Promise<string | null>
}

/**
 * Read the local plugin package chooser from the preload bridge.
 * @returns The bridge, or undefined outside the local Desktop renderer.
 */
export function localPluginPicker(): LocalPluginPicker | undefined {
  return (globalThis as typeof globalThis & { __DSH_PLUGIN_PICKER__?: LocalPluginPicker }).__DSH_PLUGIN_PICKER__
}
