import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDatabase, type NostrPCDatabase } from "../../storage/database/db";
import { LocalKeySigner } from "../../nostr/signer";
import { base64ToBytes, sha256Hex } from "../crypto";
import {
  BlossomClient,
  BlossomReplicationManager,
  createBlossomAuthHeader,
  createBlossomServerListEvent,
  parseBlossomServerListEvent,
  type FetchLike,
} from "../../blossom";

interface MockBlossomState {
  blobs: Map<string, Map<string, Uint8Array>>; // serverUrl -> sha256 -> bytes
  offlineServers: Set<string>;
  corruptDownloadServers: Set<string>;
}

function createMockBlossomFetch(state: MockBlossomState): FetchLike {
  return async (input, init) => {
    const urlStr = typeof input === "string" ? input : input.toString();
    const method = init?.method ?? "GET";
    const parsed = new URL(urlStr);
    const origin = parsed.origin;

    if (state.offlineServers.has(origin)) {
      throw new Error("ECONNREFUSED");
    }

    if (method === "PUT" && parsed.pathname === "/upload") {
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      if (!auth?.startsWith("Nostr ")) {
        return new Response("Unauthorized", { status: 401 });
      }
      const bytes = new Uint8Array(init?.body as Uint8Array);
      const hash = await sha256Hex(bytes);
      const store = state.blobs.get(origin) ?? new Map<string, Uint8Array>();
      store.set(hash, bytes);
      state.blobs.set(origin, store);

      return new Response(
        JSON.stringify({
          url: `${origin}/${hash}`,
          sha256: hash,
          size: bytes.byteLength,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    const hash = parsed.pathname.replace(/^\//, "");
    const store = state.blobs.get(origin);
    const found = store?.get(hash);

    if (method === "GET") {
      if (!found) return new Response("Not Found", { status: 404 });
      if (state.corruptDownloadServers.has(origin)) {
        const corrupted = new Uint8Array(found);
        corrupted[0] ^= 0xff;
        return new Response(corrupted, { status: 200 });
      }
      return new Response(new Uint8Array(found), { status: 200 });
    }

    if (method === "HEAD") {
      return new Response(null, { status: found ? 200 : 404 });
    }

    if (method === "DELETE") {
      if (!found) return new Response("Not Found", { status: 404 });
      store?.delete(hash);
      return new Response("Deleted", { status: 200 });
    }

    return new Response("Bad Request", { status: 400 });
  };
}

describe("Blossom Storage & Replication Manager", () => {
  let db: NostrPCDatabase;
  let state: MockBlossomState;
  let manager: BlossomReplicationManager;
  let signer: LocalKeySigner;
  let pubkey: string;

  const servers = [
    "https://blossom-a.example.com",
    "https://blossom-b.example.com",
    "https://blossom-c.example.com",
  ];

  beforeEach(async () => {
    db = createDatabase(`nostrpc_blossom_test_${crypto.randomUUID()}`);
    state = {
      blobs: new Map(),
      offlineServers: new Set(),
      corruptDownloadServers: new Set(),
    };
    const client = new BlossomClient(createMockBlossomFetch(state));
    manager = new BlossomReplicationManager(db, client);
    signer = new LocalKeySigner();
    pubkey = await signer.getPublicKey();
    await manager.configureServers(pubkey, servers);
  });

  afterEach(async () => {
    await db.delete();
  });

  it("generates valid BUD-02 auth headers and parses BUD-03 server lists", async () => {
    const hash = "a".repeat(64);
    const { header, event } = await createBlossomAuthHeader(signer, "upload", {
      sha256: hash,
    });
    expect(header.startsWith("Nostr ")).toBe(true);
    const decoded = JSON.parse(
      new TextDecoder().decode(base64ToBytes(header.slice("Nostr ".length))),
    );
    expect(decoded.id).toBe(event.id);
    expect(decoded.kind).toBe(24242);
    expect(decoded.tags).toContainEqual(["t", "upload"]);
    expect(decoded.tags).toContainEqual(["x", hash]);

    const bud03 = await createBlossomServerListEvent(signer, servers);
    expect(parseBlossomServerListEvent(bud03)).toEqual(servers);
  });

  it("replicates blobs across multiple servers and retries partial failures", async () => {
    state.offlineServers.add("https://blossom-c.example.com");

    const bytes = new TextEncoder().encode("distributed file payload");
    const hash = await sha256Hex(bytes);

    const handle = await manager.uploadAndReplicate({
      pubkey,
      signer,
      fileId: "file-1",
      versionId: "ver-1",
      bytes,
      expectedSha256: hash,
    });

    expect(handle.status).toBe("partial");
    expect(handle.result?.serverLedger["https://blossom-a.example.com"].status).toBe("VERIFIED");
    expect(handle.result?.serverLedger["https://blossom-b.example.com"].status).toBe("VERIFIED");
    expect(handle.result?.serverLedger["https://blossom-c.example.com"].status).toBe("FAILED");

    // Server C comes back online -> retry completes replication
    state.offlineServers.delete("https://blossom-c.example.com");
    const retried = await manager.processUploadRetryQueue(pubkey, signer, Date.now() + 60_000);
    expect(retried).toHaveLength(1);
    expect(retried[0].status).toBe("completed");
    expect(retried[0].serverLedger["https://blossom-c.example.com"].status).toBe("VERIFIED");
  });

  it("falls back to another server when a Blossom server serves corrupted bytes", async () => {
    const bytes = new TextEncoder().encode("integrity matters");
    const hash = await sha256Hex(bytes);

    await manager.uploadAndReplicate({
      pubkey,
      signer,
      fileId: "file-1",
      versionId: "ver-1",
      bytes,
      expectedSha256: hash,
    });

    // Clear local cache so download must hit network
    await db.blobs.update(hash, { cachedData: undefined, cachedAt: undefined });
    // Corrupt server A
    state.corruptDownloadServers.add("https://blossom-a.example.com");

    const downloaded = await manager.downloadVerified(hash, servers);
    expect(new TextDecoder().decode(downloaded)).toBe("integrity matters");
  });

  it("refuses to delete a blob while an active version references it, then deletes when unreferenced", async () => {
    const bytes = new TextEncoder().encode("shared content blob");
    const hash = await sha256Hex(bytes);

    await manager.uploadAndReplicate({
      pubkey,
      signer,
      fileId: "file-1",
      versionId: "ver-1",
      bytes,
      expectedSha256: hash,
    });

    // Insert an active version referencing this blob
    await db.versions.put({
      type: "version",
      id: "ver-1",
      pubkey,
      eventId: null,
      fileId: "file-1",
      parentVersionId: null,
      revision: 1,
      blobSha256: hash,
      plaintextSha256: hash,
      plaintextSize: bytes.byteLength,
      blobSize: bytes.byteLength,
      mimeType: "text/plain",
      encryption: { alg: "none" },
      blossomServers: servers,
      status: "active",
      createdAt: Date.now(),
    });

    // Attempt deletion while referenced -> MUST be skipped
    const blocked = await manager.deleteBlobIfUnreferenced(pubkey, signer, hash);
    expect(blocked["https://blossom-a.example.com"]).toBe("SKIPPED_REFERENCED");
    expect(state.blobs.get("https://blossom-a.example.com")?.has(hash)).toBe(true);

    // Mark version deleted -> deletion now proceeds & HEAD confirms 404
    await db.versions.update("ver-1", { status: "deleted" });
    const deleted = await manager.deleteBlobIfUnreferenced(pubkey, signer, hash);
    expect(deleted["https://blossom-a.example.com"]).toBe("DELETED");
    expect(deleted["https://blossom-b.example.com"]).toBe("DELETED");
    expect(deleted["https://blossom-c.example.com"]).toBe("DELETED");

    const verified = await manager.verifyBlobDeleted(hash, servers);
    expect(verified["https://blossom-a.example.com"]).toBe("CONFIRMED_404");
    expect(verified["https://blossom-b.example.com"]).toBe("CONFIRMED_404");
    expect(verified["https://blossom-c.example.com"]).toBe("CONFIRMED_404");
  });
});
