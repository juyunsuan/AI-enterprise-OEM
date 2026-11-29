import type { DesktopFingerprintKernelEvidence } from './desktop-upload-types.ts'
import type { DesktopAutoUpdateTarget } from './desktop-auto-update-environment.mjs'

/** Final installer bytes and the kernel identity their approval must bind. */
export interface DesktopPackageKernelVerification {
  readonly packagePath: string
  readonly targetName: DesktopAutoUpdateTarget
  readonly evidence: DesktopFingerprintKernelEvidence
  readonly packageSize: number
  readonly packageSha512: string
}

/** Platform archive reader supplied by the Desktop build package. */
export type DesktopPackageKernelVerifier = (input: DesktopPackageKernelVerification) => Promise<DesktopFingerprintKernelEvidence>

function object(value: unknown, label: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`desktop fingerprint kernel: ${label} must be an object`)
  }
  return value as Record<string, unknown>
}

function stringField(value: unknown, label: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new Error(`desktop fingerprint kernel: ${label} must be a non-empty string`)
  }
  return value
}

/** Validate the kernel identity recorded by packaging before permitting publication. */
export function validateDesktopFingerprintKernelEvidence(
  value: unknown,
  label = 'fingerprint kernel evidence',
): DesktopFingerprintKernelEvidence {
  const kernel = object(value, label)
  const version = stringField(kernel.version, `${label}.version`)
  if (!/^\d+\.\d+\.\d+\.\d+$/u.test(version)) {
    throw new Error(`desktop fingerprint kernel: ${label}.version must be a four-part Chromium version`)
  }
  const digest = (field: 'executableSha256' | 'licenseSha256' | 'treeSha256'): string => {
    const fieldValue = stringField(kernel[field], `${label}.${field}`)
    if (!/^[a-f0-9]{64}$/u.test(fieldValue)) {
      throw new Error(`desktop fingerprint kernel: ${label}.${field} must be a lowercase SHA-256 digest`)
    }
    return fieldValue
  }
  return { version, executableSha256: digest('executableSha256'),
    licenseSha256: digest('licenseSha256'), treeSha256: digest('treeSha256') }
}
