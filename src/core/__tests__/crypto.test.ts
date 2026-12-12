import { describe, expect, it } from "vitest";
import {
  decryptBlobEnvelope,
  decryptContentEnvelope,
  encodePublicEnvelope,
  encryptBlobEnvelope,
  encryptJsonWithFmk,
  generateAesKeyBytes,
  importAesKey,
  sha256Hex,
} from "../crypto";

describe("Core Crypto Engine", () => {
  it("computes standard SHA-256 hex digest", async () => {
    const data = new TextEncoder().encode("hello nostrpc");
    const hash = await sha256Hex(data);
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("encrypts and decrypts metadata JSON with FMK", async () => {
    const fmk = await importAesKey(generateAesKeyBytes());
    const payload = {
      type: "folder",
      id: "folder-123",
      name: "Secret Taxes",
      parentId: "root",
    };

    const envelope = await encryptJsonWithFmk(fmk, payload);
    expect(envelope.enc).toBe("fmk-aes-256-gcm");
    expect(envelope.ct).not.toContain("Secret Taxes");

    const decrypted = await decryptContentEnvelope<typeof payload>(
      JSON.stringify(envelope),
      fmk,
    );
    expect(decrypted).toEqual(payload);
  });

  it("decodes plaintext public envelopes without an FMK", async () => {
    const payload = { type: "file", name: "readme.md" };
    const encoded = encodePublicEnvelope(payload);
    const decoded = await decryptContentEnvelope<typeof payload>(encoded, null);
    expect(decoded).toEqual(payload);
  });

  it("envelope-encrypts and decrypts blobs larger than NIP-44's 64KB limit", async () => {
    // 256 KB binary payload (4x larger than NIP-44 max plaintext)
    const largeBytes = new Uint8Array(256 * 1024);
    for (let i = 0; i < largeBytes.length; i++) {
      largeBytes[i] = i & 0xff;
    }

    const result = await encryptBlobEnvelope(largeBytes);
    expect(result.encryption.alg).toBe("AES-256-GCM");
    expect(result.blobSha256).not.toBe(result.plaintextSha256);

    const decrypted = await decryptBlobEnvelope(
      result.ciphertext,
      result.blobSha256,
      result.plaintextSha256,
      result.encryption,
    );
    expect(decrypted).toEqual(largeBytes);
  });

  it("rejects tampered blob ciphertext via SHA-256 verification", async () => {
    const original = new TextEncoder().encode("important invoice pdf bytes");
    const result = await encryptBlobEnvelope(original);

    const tampered = new Uint8Array(result.ciphertext);
    tampered[0] ^= 0xff;

    await expect(
      decryptBlobEnvelope(
        tampered,
        result.blobSha256,
        result.plaintextSha256,
        result.encryption,
      ),
    ).rejects.toThrow(/Blob hash mismatch/);
  });
});
