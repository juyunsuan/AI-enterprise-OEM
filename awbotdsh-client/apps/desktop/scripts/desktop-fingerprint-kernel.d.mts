import type { DesktopFingerprintKernelEvidence } from '@deepseek-ai/dsh-desktop-publisher/desktop-upload-types.ts'

/** Validated kernel files and their deterministic tree identity. */
export interface DesktopFingerprintKernelDescriptor extends DesktopFingerprintKernelEvidence {
  readonly executable: string
  readonly license: string
}

/** Environment variable carrying the external kernel directory. */
export const DESKTOP_FINGERPRINT_KERNEL_ENV: 'AWBOTDSH_PACKAGE_KERNEL_DIR'

/** Required upstream license filename. */
export const DESKTOP_FINGERPRINT_KERNEL_LICENSE: 'LICENSE.ungoogled-chromium.txt'

/**
 * Validate executable structure and target CPU without launching the binary.
 * @param bytes - Executable bytes.
 * @param path - Diagnostic source path.
 * @param platform - Target platform.
 * @param arch - Target CPU architecture.
 */
export function validateDesktopFingerprintExecutable(
  bytes: Buffer,
  path: string,
  platform: 'win32' | 'darwin',
  arch: 'x64' | 'arm64',
): void

/**
 * Validate changed macOS kernel bytes as target-architecture Mach-O code rather than matching only the header.
 * @param bytes - Candidate code bytes.
 * @param path - Diagnostic packaged path.
 * @param arch - Target CPU architecture.
 */
export function validateDesktopFingerprintMachOCode(
  bytes: Buffer,
  path: string,
  arch: 'x64' | 'arm64',
): void

/**
 * Inspect a self-contained kernel without executing it.
 * @param root - Absolute kernel directory.
 * @param platform - Target platform whose executable must be present.
 * @param arch - Target CPU architecture.
 * @param requireManifest - Whether the staging identity sidecar must match.
 * @returns Validated file identities and the complete tree digest.
 */
export function inspectDesktopFingerprintKernel(
  root: string,
  platform: 'win32' | 'darwin',
  arch: 'x64' | 'arm64',
  requireManifest?: boolean,
): Promise<DesktopFingerprintKernelDescriptor>

/**
 * Validate the configured external input without changing it.
 * @param environment - Packaging environment containing the absolute kernel path.
 * @param platform - Target platform whose executable must be present.
 * @param arch - Target CPU architecture.
 * @returns Validated input identity.
 */
export function readDesktopFingerprintKernelInput(
  environment: NodeJS.ProcessEnv,
  platform: 'win32' | 'darwin',
  arch: 'x64' | 'arm64',
): Promise<DesktopFingerprintKernelDescriptor>

/**
 * Freeze the validated external input as a raw tree for one supervised build.
 * @param environment - Packaging environment containing the absolute kernel path.
 * @param platform - Target platform whose executable must be present.
 * @param arch - Target CPU architecture.
 * @param destination - New target-owned directory outside the source repository.
 * @returns Identity of the frozen raw tree.
 */
export function freezeDesktopFingerprintKernelInput(
  environment: NodeJS.ProcessEnv,
  platform: 'win32' | 'darwin',
  arch: 'x64' | 'arm64',
  destination: string,
): Promise<DesktopFingerprintKernelDescriptor>

/**
 * Copy a validated input into target-owned staging and write its identity sidecar.
 * @param environment - Packaging environment containing the absolute kernel path.
 * @param platform - Target platform whose executable must be present.
 * @param arch - Target CPU architecture.
 * @param destination - Target-owned kernels directory to replace atomically.
 * @returns Identity of the complete staged tree.
 */
export function prepareDesktopFingerprintKernel(
  environment: NodeJS.ProcessEnv,
  platform: 'win32' | 'darwin',
  arch: 'x64' | 'arm64',
  destination: string,
): Promise<DesktopFingerprintKernelDescriptor>

/**
 * Recheck the complete tree after signing; only verified Windows PE paths or macOS code may gain signature bytes.
 * @param resourcesDir - Packaged Electron resources directory.
 * @param platform - Target platform whose executable must be present.
 * @param arch - Target CPU architecture.
 * @param expectedRoot - Validated pre-signing staging directory.
 * @param signedCodeSha256 - App-relative PE paths mapped to the exact signature-verified SHA-256; required on Windows.
 * @param verifyMacOSCode - Verifies changed Mach-O code with the release signature; required on macOS.
 * @returns Final signed kernel identity.
 */
export function verifySignedPackagedDesktopFingerprintKernel(
  resourcesDir: string,
  platform: 'win32' | 'darwin',
  arch: 'x64' | 'arm64',
  expectedRoot: string,
  signedCodeSha256?: ReadonlyMap<string, string>,
  verifyMacOSCode?: (input: { path: string, sha256: string, bytes: Buffer }) => Promise<void>,
): Promise<DesktopFingerprintKernelDescriptor>

/**
 * Verify that packaged resources contain every validated staging file.
 * @param resourcesDir - Packaged Electron resources directory.
 * @param platform - Target platform whose executable must be present.
 * @param arch - Target CPU architecture.
 * @param expectedRoot - Validated target-owned staging directory.
 * @returns Identity of the packaged kernel.
 */
export function verifyPackagedDesktopFingerprintKernel(
  resourcesDir: string,
  platform: 'win32' | 'darwin',
  arch: 'x64' | 'arm64',
  expectedRoot: string,
): Promise<DesktopFingerprintKernelDescriptor>
