import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDatabase, type NostrPCDatabase } from "../../storage/database/db";

describe("NostrPCDatabase (IndexedDB / Dexie)", () => {
  let testDb: NostrPCDatabase;

  beforeEach(() => {
    testDb = createDatabase(`nostrpc_test_${crypto.randomUUID()}`);
  });

  afterEach(async () => {
    await testDb.delete();
  });

  it("stores and queries folders, files by multi-entry tags, and versions", async () => {
    const pubkey = "a".repeat(64);
    const now = Date.now();

    await testDb.folders.put({
      type: "folder",
      id: "root-1",
      pubkey,
      eventId: null,
      name: "NostrPC",
      parentId: null,
      visibility: "private",
      status: "active",
      revision: 1,
      parentEventId: null,
      createdAt: now,
      updatedAt: now,
    });

    await testDb.files.put({
      type: "file",
      id: "file-1",
      pubkey,
      eventId: null,
      name: "budget.md",
      parentId: "root-1",
      currentVersionId: "ver-1",
      mimeType: "text/markdown",
      size: 128,
      visibility: "private",
      tags: ["finance", "2026"],
      status: "active",
      revision: 1,
      parentVersionId: null,
      createdAt: now,
      updatedAt: now,
    });

    await testDb.versions.put({
      type: "version",
      id: "ver-1",
      pubkey,
      eventId: null,
      fileId: "file-1",
      parentVersionId: null,
      revision: 1,
      blobSha256: "b".repeat(64),
      plaintextSha256: "c".repeat(64),
      plaintextSize: 128,
      blobSize: 144,
      mimeType: "text/markdown",
      encryption: { alg: "AES-256-GCM", key: "k", iv: "i" },
      blossomServers: ["https://blossom.example.com"],
      status: "active",
      createdAt: now,
    });

    const tagged = await testDb.files.where("tags").equals("finance").toArray();
    expect(tagged).toHaveLength(1);
    expect(tagged[0].name).toBe("budget.md");

    const versionsByBlob = await testDb.versions
      .where("blobSha256")
      .equals("b".repeat(64))
      .toArray();
    expect(versionsByBlob).toHaveLength(1);
    expect(versionsByBlob[0].fileId).toBe("file-1");
  });

  it("persists sync_queue and deletion_queue records", async () => {
    const pubkey = "a".repeat(64);
    const now = Date.now();

    await testDb.sync_queue.put({
      opId: "sync-1",
      pubkey,
      eventId: "e".repeat(64),
      eventJson: "{}",
      status: "queued",
      relayLedger: {
        "wss://relay.example.com": { state: "PENDING", updatedAt: now },
      },
      attempts: 0,
      nextRetryAt: now,
      createdAt: now,
      updatedAt: now,
    });

    await testDb.deletion_queue.put({
      opId: "del-1",
      pubkey,
      fileId: "file-1",
      fileName: "budget.md",
      mode: "all",
      state: "SHADOW",
      targetEventIds: ["e".repeat(64)],
      targetCoordinates: [`30078:${pubkey}:nostrpc:file:file-1`],
      targetBlobHashes: ["b".repeat(64)],
      deletionEventId: null,
      relayStatus: { "wss://relay.example.com": "PENDING" },
      blossomStatus: {
        ["b".repeat(64)]: { "https://blossom.example.com": "PENDING" },
      },
      createdAt: now,
      updatedAt: now,
    });

    expect(await testDb.sync_queue.count()).toBe(1);
    expect(await testDb.deletion_queue.count()).toBe(1);
  });
});
