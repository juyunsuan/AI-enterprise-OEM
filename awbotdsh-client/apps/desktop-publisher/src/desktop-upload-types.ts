/** Shared upload contracts for Desktop packaging and publication. */
import type { DesktopAutoUpdateTarget } from './desktop-auto-update-environment.mjs'

/** One local file and its final object metadata. */
export interface DesktopUploadArtifact {
  readonly path: string
  readonly filename: string
  readonly key: string
  readonly contentType: string
  /** Browser save name for fixed website downloads, preserving the validated installer basename. */
  readonly contentDisposition?: string
  readonly channelMetadata: boolean
  /** Byte identity approved before publication; upload must reject any replacement. */
  readonly expectedSize: number
  readonly expectedSha512: string
  readonly expectedSha256: string
  /** Published YAML with normalized artifact URLs; binary bytes remain file-backed. */
  readonly contents?: string
}

/** Identity and integrity evidence for the fingerprint Chromium tree inside the installer. */
export interface DesktopFingerprintKernelEvidence {
  readonly version: string
  readonly executableSha256: string
  readonly licenseSha256: string
  readonly treeSha256: string
}

/** A validated installer or update upload, with any channel metadata ordered last. */
export interface DesktopUploadPlan {
  readonly environment: 'test' | 'production'
  readonly target: DesktopAutoUpdateTarget
  readonly version: string
  readonly fingerprintKernel: DesktopFingerprintKernelEvidence
  /** Update feed directory URL, or the single installer URL for a fixed download. */
  readonly publicUrl: string
  readonly bucket: string
  readonly secretIdEnvName: string
  readonly secretKeyEnvName: string
  readonly artifacts: readonly DesktopUploadArtifact[]
  /** Commit the artifacts were packaged from, absent for a package built before builds recorded it. */
  readonly commit?: string
  /** Whether that checkout carried uncommitted changes. */
  readonly dirty?: boolean
}

/** A publication operation targeting exactly one metadata object or installer. */
export type DesktopSingleUploadPlan = Omit<DesktopUploadPlan, 'artifacts'> & {
  readonly artifacts: readonly [DesktopUploadArtifact]
}
