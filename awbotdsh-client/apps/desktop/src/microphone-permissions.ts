/** Media capture belongs to the primary application frame and the operating system. */
import { systemPreferences, type Session, type WebContents } from 'electron'

function applicationFrame(url: string): boolean {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'dsh-app:' && parsed.hostname === 'app'
  } catch (_error) { return false /* Invalid frame URLs cannot request media access. */ }
}

/**
 * Handle microphone requests from the owned application window; other permissions retain Electron's defaults.
 * @param session - application's browser session.
 * @param primary - current primary window contents, absent while no window is open.
 */
export function installMicrophonePermissions(session: Pick<Session, 'setPermissionCheckHandler' | 'setPermissionRequestHandler'>, primary: () => WebContents | undefined): void {
  session.setPermissionCheckHandler((contents, permission, origin, details) => {
    if (permission !== 'media') return true
    const mediaType = details.mediaType
    return contents != null && contents === primary() && details.isMainFrame
      && applicationFrame(origin) && (mediaType === 'audio' || mediaType === 'video')
      && (process.platform !== 'darwin' || systemPreferences.getMediaAccessStatus(mediaType === 'video' ? 'camera' : 'microphone') === 'granted')
  })
  session.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission !== 'media') { callback(true); return }
    const mediaTypes = 'mediaTypes' in details ? details.mediaTypes : undefined
    const owned = contents === primary() && details.isMainFrame && applicationFrame(details.requestingUrl)
    if (!owned || !mediaTypes || mediaTypes.length === 0) { callback(false); return }
    if (process.platform !== 'darwin') { callback(true); return }
    const permissions = mediaTypes.map(kind => kind === 'video' ? 'camera' : 'microphone')
    void Promise.all(permissions.map(kind => systemPreferences.askForMediaAccess(kind))).then(
      (results) => { callback(results.every(Boolean)) },
      () => { callback(false) },
    )
  })
}
