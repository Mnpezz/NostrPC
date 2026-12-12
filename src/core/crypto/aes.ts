import type {
  BlobEncryptionInfo,
  ContentEnvelope,
  EncryptedContentEnvelope,
} from "../types";
import { base64ToBytes, bytesToBase64, sha256Hex } from "./encoding";

const AES_KEY_BYTES = 32; // 256-bit
const AES_GCM_IV_BYTES = 12; // 96-bit recommended nonce for GCM

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Generates random bytes using the Web Crypto CSPRNG.
 */
export function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(length));
  crypto.getRandomValues(bytes);
  return bytes;
}

/**
 * Generates a fresh 256-bit AES key as raw bytes.
 */
export function generateAesKeyBytes(): Uint8Array<ArrayBuffer> {
  return randomBytes(AES_KEY_BYTES);
}

/**
 * Imports raw 32-byte AES-256-GCM key material into a non-extractable Web Crypto CryptoKey.
 */
export async function importAesKey(
  rawKey: Uint8Array | string,
  extractable = false,
): Promise<CryptoKey> {
  const keyBytes =
    typeof rawKey === "string"
      ? base64ToBytes(rawKey)
      : new Uint8Array(rawKey);

  if (keyBytes.byteLength !== AES_KEY_BYTES) {
    throw new Error(`Expected ${AES_KEY_BYTES}-byte AES-256 key, got ${keyBytes.byteLength}`);
  }

  return crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "AES-GCM", length: 256 },
    extractable,
    ["encrypt", "decrypt"],
  );
}

/**
 * Encrypts arbitrary bytes using AES-256-GCM with a fresh random 96-bit IV.
 */
export async function encryptBytes(
  key: CryptoKey,
  plaintext: Uint8Array,
): Promise<{ iv: Uint8Array<ArrayBuffer>; ciphertext: Uint8Array<ArrayBuffer> }> {
  const iv = randomBytes(AES_GCM_IV_BYTES);
  const input = new Uint8Array(plaintext);
  const encrypted = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    input,
  );
  return {
    iv,
    ciphertext: new Uint8Array(encrypted),
  };
}

/**
 * Decrypts AES-256-GCM ciphertext. Throws if authentication tag verification fails.
 */
export async function decryptBytes(
  key: CryptoKey,
  iv: Uint8Array,
  ciphertext: Uint8Array,
): Promise<Uint8Array<ArrayBuffer>> {
  const decrypted = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: new Uint8Array(iv) },
    key,
    new Uint8Array(ciphertext),
  );
  return new Uint8Array(decrypted);
}

/**
 * Encrypts a JSON-serializable metadata payload with the Filesystem Master Key (FMK).
 */
export async function encryptJsonWithFmk<T>(
  fmk: CryptoKey,
  payload: T,
): Promise<EncryptedContentEnvelope> {
  const plaintext = textEncoder.encode(JSON.stringify(payload));
  const { iv, ciphertext } = await encryptBytes(fmk, plaintext);
  return {
    v: 1,
    enc: "fmk-aes-256-gcm",
    iv: bytesToBase64(iv),
    ct: bytesToBase64(ciphertext),
  };
}

/**
 * Decrypts a ContentEnvelope (either FMK-encrypted or plaintext public JSON).
 */
export async function decryptContentEnvelope<T>(
  envelopeJson: string,
  fmk: CryptoKey | null,
): Promise<T> {
  const envelope = JSON.parse(envelopeJson) as ContentEnvelope<T>;
  if (envelope.v !== 1) {
    throw new Error(`Unsupported content envelope version: ${String((envelope as { v?: unknown }).v)}`);
  }

  if (envelope.enc === "none") {
    return envelope.data;
  }

  if (envelope.enc === "fmk-aes-256-gcm") {
    if (!fmk) {
      throw new Error("Filesystem Master Key (FMK) is required to decrypt private records");
    }
    const iv = base64ToBytes(envelope.iv);
    const ct = base64ToBytes(envelope.ct);
    const plaintextBytes = await decryptBytes(fmk, iv, ct);
    return JSON.parse(textDecoder.decode(plaintextBytes)) as T;
  }

  throw new Error(`Unsupported encryption scheme: ${String((envelope as { enc?: unknown }).enc)}`);
}

/**
 * Wraps a public JSON payload in a v1 plaintext envelope.
 */
export function encodePublicEnvelope<T>(payload: T): string {
  const envelope: ContentEnvelope<T> = {
    v: 1,
    enc: "none",
    data: payload,
  };
  return JSON.stringify(envelope);
}

/**
 * Envelope-encrypts arbitrary-size file bytes with a fresh per-version 256-bit CEK.
 * Returns the ciphertext bytes ready for Blossom upload, hashes, and encryption metadata.
 */
export async function encryptBlobEnvelope(plaintext: Uint8Array): Promise<{
  ciphertext: Uint8Array<ArrayBuffer>;
  blobSha256: string;
  plaintextSha256: string;
  encryption: BlobEncryptionInfo;
}> {
  const plaintextSha256 = await sha256Hex(plaintext);
  const rawCek = generateAesKeyBytes();
  const cek = await importAesKey(rawCek);
  const { iv, ciphertext } = await encryptBytes(cek, plaintext);
  const blobSha256 = await sha256Hex(ciphertext);

  return {
    ciphertext,
    blobSha256,
    plaintextSha256,
    encryption: {
      alg: "AES-256-GCM",
      key: bytesToBase64(rawCek),
      iv: bytesToBase64(iv),
    },
  };
}

/**
 * Decrypts a Blossom blob using its version's BlobEncryptionInfo and verifies hashes.
 */
export async function decryptBlobEnvelope(
  blobBytes: Uint8Array,
  expectedBlobSha256: string,
  expectedPlaintextSha256: string,
  encryption: BlobEncryptionInfo,
): Promise<Uint8Array<ArrayBuffer>> {
  const actualBlobSha256 = await sha256Hex(blobBytes);
  if (actualBlobSha256 !== expectedBlobSha256) {
    throw new Error(
      `Blob hash mismatch: expected ${expectedBlobSha256}, got ${actualBlobSha256}`,
    );
  }

  let plaintext: Uint8Array<ArrayBuffer>;
  if (encryption.alg === "none") {
    plaintext = new Uint8Array(blobBytes);
  } else if (encryption.alg === "AES-256-GCM") {
    if (!encryption.key || !encryption.iv) {
      throw new Error("Missing AES-256-GCM key or IV in version encryption metadata");
    }
    const cek = await importAesKey(encryption.key);
    const iv = base64ToBytes(encryption.iv);
    plaintext = await decryptBytes(cek, iv, blobBytes);
  } else {
    throw new Error(`Unsupported blob encryption algorithm: ${String(encryption.alg)}`);
  }

  const actualPlaintextSha256 = await sha256Hex(plaintext);
  if (actualPlaintextSha256 !== expectedPlaintextSha256) {
    throw new Error(
      `Plaintext hash mismatch after decryption: expected ${expectedPlaintextSha256}, got ${actualPlaintextSha256}`,
    );
  }

  return plaintext;
}
