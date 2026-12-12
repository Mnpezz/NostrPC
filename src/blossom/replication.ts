import { sha256Hex } from "../core/crypto";
import type {
  BlobRecord,
  BlossomDeletionStatus,
  BlossomServerRecord,
  OperationHandle,
  UploadQueueItem,
} from "../core/types";
import type { NostrSigner } from "../nostr/signer";
import type { NostrPCDatabase } from "../storage/database/db";
import { createBlossomAuthHeader, normalizeBlossomUrl } from "./auth";
import type { BlossomClient } from "./client";

const UPLOAD_RETRY_BACKOFF_MS = [5_000, 15_000, 60_000, 300_000];

export interface UploadReplicationParams {
  pubkey: string;
  signer: NostrSigner;
  fileId: string;
  versionId: string;
  bytes: Uint8Array;
  expectedSha256: string;
  targetServers?: string[];
  contentType?: string;
}

/**
 * Orchestrates multi-server Blossom replication, verified downloads with fallback,
 * and reference-counted blob deletion (Spec v0.3, Section 4).
 */
export class BlossomReplicationManager {
  constructor(
    private readonly db: NostrPCDatabase,
    private readonly client: BlossomClient,
  ) {}

  async configureServers(
    pubkey: string,
    serverUrls: string[],
  ): Promise<BlossomServerRecord[]> {
    const normalized = Array.from(new Set(serverUrls.map(normalizeBlossomUrl)));
    const records: BlossomServerRecord[] = normalized.map((url) => ({
      url,
      pubkey,
      enabled: true,
      status: "unknown",
    }));
    await this.db.blossom_servers.bulkPut(records);
    return records;
  }

  async getEnabledServers(pubkey: string): Promise<BlossomServerRecord[]> {
    const all = await this.db.blossom_servers.where("pubkey").equals(pubkey).toArray();
    return all.filter((s) => s.enabled);
  }

  /**
   * Caches bytes locally, enqueues an UploadQueueItem in IndexedDB, and fans out
   * verified uploads to all target Blossom servers concurrently.
   */
  async uploadAndReplicate(
    params: UploadReplicationParams,
  ): Promise<OperationHandle<UploadQueueItem>> {
    const { pubkey, signer, fileId, versionId, bytes, expectedSha256, contentType } = params;

    // Verify local bytes match expected hash before queueing
    const actualSha256 = await sha256Hex(bytes);
    if (actualSha256 !== expectedSha256) {
      throw new Error(
        `Local blob hash mismatch before upload: expected ${expectedSha256}, got ${actualSha256}`,
      );
    }

    const servers = params.targetServers
      ? Array.from(new Set(params.targetServers.map(normalizeBlossomUrl)))
      : (await this.getEnabledServers(pubkey)).map((s) => s.url);

    const now = Date.now();
    const opId = crypto.randomUUID();

    // Persist blob bytes in local IndexedDB cache so retries survive browser restarts
    const existingBlob = await this.db.blobs.get(expectedSha256);
    const mergedServers = { ...(existingBlob?.servers ?? {}) };
    const serverLedger: UploadQueueItem["serverLedger"] = {};

    for (const url of servers) {
      if (mergedServers[url]?.status !== "VERIFIED") {
        mergedServers[url] = { status: "PENDING", updatedAt: now };
      }
      serverLedger[url] = mergedServers[url];
    }

    const bufferCopy = new Uint8Array(bytes).buffer;
    const blobRecord: BlobRecord = {
      sha256: expectedSha256,
      size: bytes.byteLength,
      servers: mergedServers,
      cachedData: bufferCopy,
      cachedAt: now,
    };
    await this.db.blobs.put(blobRecord);

    const queueItem: UploadQueueItem = {
      opId,
      pubkey,
      sha256: expectedSha256,
      fileId,
      versionId,
      targetServers: servers,
      serverLedger,
      status: servers.length === 0 ? "queued" : "running",
      attempts: 0,
      nextRetryAt: now,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.upload_queue.put(queueItem);

    if (servers.length === 0) {
      return { opId, status: "queued", result: queueItem };
    }

    const updated = await this.replicatePendingServers(queueItem, signer, bytes, contentType);
    return {
      opId,
      status: updated.status,
      result: updated,
    };
  }

  /**
   * Retries due queued/partial/failed uploads using locally cached blob bytes.
   */
  async processUploadRetryQueue(
    pubkey: string,
    signer: NostrSigner,
    now = Date.now(),
    force = false,
  ): Promise<UploadQueueItem[]> {
    const all = await this.db.upload_queue.where("pubkey").equals(pubkey).toArray();
    const due = all.filter(
      (item) =>
        (item.status === "queued" || item.status === "partial" || item.status === "failed") &&
        (force || item.nextRetryAt <= now),
    );

    const results: UploadQueueItem[] = [];
    for (const item of due) {
      const blob = await this.db.blobs.get(item.sha256);
      if (!blob?.cachedData) {
        item.status = "failed";
        item.updatedAt = Date.now();
        await this.db.upload_queue.put(item);
        results.push(item);
        continue;
      }

      const bytes = new Uint8Array(blob.cachedData);
      const updated = await this.replicatePendingServers(item, signer, bytes);
      results.push(updated);
    }

    return results;
  }

  /**
   * Downloads a blob by SHA-256, checking the local cache first and then falling
   * back across verified/preferred Blossom servers. Every read is SHA-256 verified.
   */
  async downloadVerified(
    sha256: string,
    preferredServers: string[] = [],
  ): Promise<Uint8Array<ArrayBuffer>> {
    // 1. Check local cache first
    const cached = await this.db.blobs.get(sha256);
    if (cached?.cachedData) {
      const cachedBytes = new Uint8Array(cached.cachedData);
      const actual = await sha256Hex(cachedBytes);
      if (actual === sha256) {
        return cachedBytes;
      }
      // Corrupted local cache: evict cachedData and fall back to network
      await this.db.blobs.update(sha256, { cachedData: undefined, cachedAt: undefined });
    }

    // 2. Build deduplicated server fallback list (verified servers first)
    const verifiedFromLedger = Object.entries(cached?.servers ?? {})
      .filter(([, entry]) => entry.status === "VERIFIED")
      .map(([url]) => url);

    const candidateUrls = Array.from(
      new Set([
        ...verifiedFromLedger,
        ...preferredServers.map(normalizeBlossomUrl),
      ]),
    );

    const errors: string[] = [];
    for (const url of candidateUrls) {
      try {
        const bytes = await this.client.downloadBlob(url, sha256);
        const now = Date.now();
        const existing = await this.db.blobs.get(sha256);
        const servers = { ...(existing?.servers ?? {}) };
        servers[url] = { status: "VERIFIED", updatedAt: now };

        await this.db.blobs.put({
          sha256,
          size: bytes.byteLength,
          servers,
          cachedData: bytes.buffer,
          cachedAt: now,
        });
        return bytes;
      } catch (err) {
        errors.push(`${url}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    throw new Error(
      `Failed to download verified blob ${sha256} from ${candidateUrls.length} server(s): ${errors.join("; ")}`,
    );
  }

  /**
   * Enforces the reference-counting invariant before issuing BUD-02 DELETE requests.
   * Never deletes a blob while any active (non-deleted) version still references its hash.
   */
  async deleteBlobIfUnreferenced(
    pubkey: string,
    signer: NostrSigner,
    sha256: string,
    targetServers?: string[],
  ): Promise<Record<string, BlossomDeletionStatus>> {
    const blob = await this.db.blobs.get(sha256);
    const servers = targetServers
      ? Array.from(new Set(targetServers.map(normalizeBlossomUrl)))
      : Array.from(
          new Set([
            ...Object.keys(blob?.servers ?? {}),
            ...(await this.getEnabledServers(pubkey)).map((s) => s.url),
          ]),
        );

    // Non-negotiable invariant: check active version references
    const referencingVersions = await this.db.versions
      .where("blobSha256")
      .equals(sha256)
      .toArray();
    const activeRefs = referencingVersions.filter((v) => v.status !== "deleted");

    const results: Record<string, BlossomDeletionStatus> = {};
    if (activeRefs.length > 0) {
      for (const url of servers) {
        results[url] = "SKIPPED_REFERENCED";
      }
      return results;
    }

    if (servers.length === 0) {
      return results;
    }

    const { header } = await createBlossomAuthHeader(signer, "delete", { sha256 });

    await Promise.all(
      servers.map(async (url) => {
        try {
          const res = await this.client.deleteBlob(url, sha256, header);
          if (res.deleted) {
            results[url] = res.status === 404 ? "CONFIRMED_404" : "DELETED";
            if (blob) {
              blob.servers[url] = { status: "DELETED", updatedAt: Date.now() };
            }
          } else {
            results[url] = "FAILED";
          }
        } catch {
          results[url] = "FAILED";
        }
      }),
    );

    if (blob) {
      // Clear local cached bytes once unreferenced and deletion requested
      blob.cachedData = undefined;
      blob.cachedAt = undefined;
      await this.db.blobs.put(blob);
    }

    return results;
  }

  /**
   * Verifies via HEAD whether a blob is gone (404) on each Blossom server.
   * Used by the Shadow Files deletion monitor.
   */
  async verifyBlobDeleted(
    sha256: string,
    serverUrls: string[],
  ): Promise<Record<string, BlossomDeletionStatus>> {
    const result: Record<string, BlossomDeletionStatus> = {};

    await Promise.all(
      serverUrls.map(async (url) => {
        try {
          const head = await this.client.headBlob(url, sha256);
          if (head.status === 404) {
            result[url] = "CONFIRMED_404";
          } else if (head.exists) {
            result[url] = "STILL_AVAILABLE";
          } else {
            result[url] = "FAILED";
          }
        } catch {
          result[url] = "FAILED";
        }
      }),
    );

    return result;
  }

  private async replicatePendingServers(
    item: UploadQueueItem,
    signer: NostrSigner,
    bytes: Uint8Array,
    contentType?: string,
  ): Promise<UploadQueueItem> {
    const pendingUrls = item.targetServers.filter(
      (url) => item.serverLedger[url]?.status !== "VERIFIED",
    );

    const now = Date.now();
    if (pendingUrls.length > 0) {
      const { header } = await createBlossomAuthHeader(signer, "upload", {
        sha256: item.sha256,
      });

      const blob = await this.db.blobs.get(item.sha256);

      await Promise.all(
        pendingUrls.map(async (url) => {
          try {
            await this.client.uploadBlob(
              url,
              bytes,
              item.sha256,
              header,
              contentType,
            );
            const entry = { status: "VERIFIED" as const, updatedAt: Date.now() };
            item.serverLedger[url] = entry;
            if (blob) blob.servers[url] = entry;

            await this.db.blossom_servers.update(url, {
              status: "online",
              lastCheckedAt: Date.now(),
              lastError: undefined,
            });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            const entry = {
              status: "FAILED" as const,
              updatedAt: Date.now(),
              error: msg,
            };
            item.serverLedger[url] = entry;
            if (blob) blob.servers[url] = entry;

            await this.db.blossom_servers.update(url, {
              status: "degraded",
              lastCheckedAt: Date.now(),
              lastError: msg,
            });
          }
        }),
      );

      if (blob) {
        await this.db.blobs.put(blob);
      }
    }

    const verifiedCount = item.targetServers.filter(
      (url) => item.serverLedger[url]?.status === "VERIFIED",
    ).length;

    item.attempts += 1;
    item.updatedAt = Date.now();

    if (item.targetServers.length > 0 && verifiedCount === item.targetServers.length) {
      item.status = "completed";
      item.nextRetryAt = 0;
    } else if (verifiedCount > 0) {
      item.status = "partial";
      item.nextRetryAt = now + this.computeBackoffMs(item.attempts);
    } else {
      item.status = "failed";
      item.nextRetryAt = now + this.computeBackoffMs(item.attempts);
    }

    await this.db.upload_queue.put(item);
    return item;
  }

  private computeBackoffMs(attempts: number): number {
    const idx = Math.min(Math.max(attempts - 1, 0), UPLOAD_RETRY_BACKOFF_MS.length - 1);
    return UPLOAD_RETRY_BACKOFF_MS[idx];
  }
}
