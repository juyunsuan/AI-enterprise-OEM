import type { CapabilityState } from './types.ts';
/**
 * Ed25519 local verification for a JWT-style capability token. A missing or
 * malformed public key is untrusted; the payload is never trusted on its own.
 */
export declare function verifyCapabilityToken(token: string, publicKeyBase64: string, now?: number): CapabilityState;
export declare function hasScope(state: CapabilityState, scope: string): boolean;
export declare function needsRenewal(state: CapabilityState, thresholdSeconds?: number): boolean;
//# sourceMappingURL=capability.d.ts.map