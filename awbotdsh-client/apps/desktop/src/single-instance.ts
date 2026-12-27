/** Electron single-instance ownership before any Desktop profile lifecycle begins. */

/** Minimal Electron application operations needed for instance ownership. */
export interface DesktopSingleInstanceApplication {
  requestSingleInstanceLock(): boolean
  quit(): void
  on(event: 'second-instance', listener: (event: unknown, commandLine?: string[], workingDirectory?: string) => void): unknown
}

/**
 * Claim the process-lifetime Desktop lock and route later launches to the owner.
 * @param application - Electron application singleton.
 * @param focusOwner - focus or recreate the primary window after a later launch.
 * @param onSecondInstance - optional callback receiving the later launch's command line and working directory
 *   (used to open files passed as arguments).
 * @returns true only in the process that may access the Desktop profile.
 */
export function claimDesktopSingleInstance(
  application: DesktopSingleInstanceApplication,
  focusOwner: () => void,
  onSecondInstance?: (commandLine: readonly string[], workingDirectory: string) => void,
): boolean {
  if (!application.requestSingleInstanceLock()) {
    application.quit()
    return false
  }
  application.on('second-instance', (_event, commandLine, workingDirectory) => {
    if (onSecondInstance !== undefined && Array.isArray(commandLine)) {
      try {
        onSecondInstance(commandLine, typeof workingDirectory === 'string' ? workingDirectory : process.cwd())
      } catch (error) {
        console.error('desktop second-instance command handling failed', error)
      }
    }
    focusOwner()
  })
  return true
}
