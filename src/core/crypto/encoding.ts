/**
 * Binary encoding and SHA-256 hashing utilities using standard Web Crypto APIs.
 */

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const out = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, "0");
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array<ArrayBuffer> {
  if (hex.length % 2 !== 0) {
    throw new Error("Invalid hex string length");
  }
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

/**
 * Computes lowercase hex SHA-256 digest of bytes via Web Crypto API.
 */
export async function sha256Hex(data: Uint8Array | ArrayBuffer): Promise<string> {
  const input: BufferSource =
    data instanceof Uint8Array
      ? new Uint8Array(data) // ensure standard ArrayBuffer-backed view
      : data;
  const hashBuffer = await crypto.subtle.digest("SHA-256", input);
  return bytesToHex(new Uint8Array(hashBuffer));
}
