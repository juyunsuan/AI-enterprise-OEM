/** Lower-case hex sha256 of a string (utf8) or byte array. */
export declare function sha256Hex(input: string | Uint8Array): string;
/** Streaming file sha256 so large cloud-drive files never load fully into memory. */
export declare function sha256File(path: string): Promise<string>;
/**
 * Canonical JSON used by every signature: sorted keys, no whitespace, undefined
 * members omitted. Any serializer drift is a verification failure, never a
 * fallback.
 */
export declare function canonicalJson(value: unknown): string;
/** Merkle root over hex piece digests; the odd node is duplicated at each level. */
export declare function merkleRoot(leaves: readonly string[]): string;
/** Base64 or base64url into a 32-byte Ed25519 raw public key; null on wrong length. */
export declare function decodeRawPublicKey(value: string): Buffer | null;
/** Base64 or base64url into a 64-byte signature; null when malformed. */
export declare function decodeSignature(value: string): Buffer | null;
export declare function publicKeyFromRaw(raw: Buffer): import("crypto").KeyObject;
export declare function verifyEd25519(message: string, signatureBase64: string, publicKeyRaw: Buffer): boolean;
//# sourceMappingURL=crypto.d.ts.map