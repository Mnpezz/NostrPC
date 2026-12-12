import { sha256Hex } from "../core/crypto";
import { normalizeBlossomUrl } from "./auth";

export interface BlobDescriptor {
  url: string;
  sha256: string;
  size: number;
  type?: string;
  uploaded?: number;
}

export type FetchLike = typeof fetch;

/**
 * Low-level HTTP client for Blossom servers (BUD-01 & BUD-02).
 * Always enforces SHA-256 verification on uploads and downloads.
 */
export class BlossomClient {
  private readonly fetchFn: FetchLike;

  constructor(fetchFn?: FetchLike) {
    this.fetchFn = fetchFn ?? ((...args) => globalThis.fetch(...args));
  }

  /**
   * Uploads bytes via `PUT <server>/upload` and verifies the returned descriptor hash.
   */
  async uploadBlob(
    serverUrl: string,
    bytes: Uint8Array,
    expectedSha256: string,
    authHeader: string,
    contentType = "application/octet-stream",
  ): Promise<BlobDescriptor> {
    const base = normalizeBlossomUrl(serverUrl);
    const response = await this.fetchFn(`${base}/upload`, {
      method: "PUT",
      headers: {
        Authorization: authHeader,
        "Content-Type": contentType,
      },
      body: new Uint8Array(bytes),
    });

    if (!response.ok) {
      const reason = response.headers.get("X-Reason") ?? (await response.text().catch(() => ""));
      throw new Error(
        `Blossom upload failed on ${base} (${response.status}): ${reason || response.statusText}`,
      );
    }

    const descriptor = (await response.json()) as BlobDescriptor;
    if (descriptor.sha256 !== expectedSha256) {
      throw new Error(
        `Blossom upload hash mismatch on ${base}: expected ${expectedSha256}, server returned ${descriptor.sha256}`,
      );
    }

    return descriptor;
  }

  /**
   * Downloads bytes via `GET <server>/<sha256>` and verifies the SHA-256 hash locally.
   */
  async downloadBlob(
    serverUrl: string,
    expectedSha256: string,
  ): Promise<Uint8Array<ArrayBuffer>> {
    const base = normalizeBlossomUrl(serverUrl);
    const response = await this.fetchFn(`${base}/${expectedSha256}`, {
      method: "GET",
    });

    if (!response.ok) {
      throw new Error(`Blossom download failed on ${base} (${response.status})`);
    }

    const buffer = await response.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    const actualSha256 = await sha256Hex(bytes);

    if (actualSha256 !== expectedSha256) {
      throw new Error(
        `Blossom download hash mismatch from ${base}: expected ${expectedSha256}, got ${actualSha256}`,
      );
    }

    return bytes;
  }

  /**
   * Checks whether a blob exists on a Blossom server via `HEAD <server>/<sha256>`.
   */
  async headBlob(
    serverUrl: string,
    sha256: string,
  ): Promise<{ exists: boolean; status: number }> {
    const base = normalizeBlossomUrl(serverUrl);
    const response = await this.fetchFn(`${base}/${sha256}`, {
      method: "HEAD",
    });
    return {
      exists: response.ok,
      status: response.status,
    };
  }

  /**
   * Requests blob deletion via `DELETE <server>/<sha256>` with BUD-02 auth header.
   */
  async deleteBlob(
    serverUrl: string,
    sha256: string,
    authHeader: string,
  ): Promise<{ deleted: boolean; status: number; reason?: string }> {
    const base = normalizeBlossomUrl(serverUrl);
    const response = await this.fetchFn(`${base}/${sha256}`, {
      method: "DELETE",
      headers: {
        Authorization: authHeader,
      },
    });

    if (response.ok || response.status === 404) {
      return { deleted: true, status: response.status };
    }

    const reason = response.headers.get("X-Reason") ?? (await response.text().catch(() => ""));
    return {
      deleted: false,
      status: response.status,
      reason: reason || response.statusText,
    };
  }

  /**
   * Lists blobs uploaded by a pubkey via BUD-02 `GET <server>/list/<pubkey>`.
   */
  async listBlobs(serverUrl: string, pubkey: string): Promise<BlobDescriptor[]> {
    const base = normalizeBlossomUrl(serverUrl);
    const response = await this.fetchFn(`${base}/list/${pubkey}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      throw new Error(`Blossom list failed on ${base} (${response.status})`);
    }
    const data = (await response.json()) as unknown;
    return Array.isArray(data) ? (data as BlobDescriptor[]) : [];
  }
}
