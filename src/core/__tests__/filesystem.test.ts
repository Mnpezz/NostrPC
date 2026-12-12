import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { generateSecretKey, type Filter, type VerifiedEvent } from "nostr-tools";
import { createDatabase, type NostrPCDatabase } from "../../storage/database/db";
import { LocalKeySigner } from "../../nostr/signer";
import {
  RelaySyncEngine,
  type RelayPublishResult,
  type RelayTransport,
} from "../../nostr/relays";
import {
  BlossomClient,
  BlossomReplicationManager,
  type FetchLike,
} from "../../blossom";
import { sha256Hex } from "../crypto";
import { NostrPCFS } from "../filesystem";
import { NOSTR_DELETION_KIND } from "../types";

/**
 * In-memory Nostr relay hub that honors NIP-09 Kind 5 deletions (when enabled).
 */
class InMemoryRelayNetwork implements RelayTransport {
  readonly relays = new Map<string, Map<string, VerifiedEvent>>();
  readonly offline = new Set<string>();
  honorDeletions = true;

  async publish(relayUrl: string, event: VerifiedEvent): Promise<RelayPublishResult> {
    if (this.offline.has(relayUrl)) {
      return { ok: false, message: "offline" };
    }
    const store = this.relays.get(relayUrl) ?? new Map<string, VerifiedEvent>();
    store.set(event.id, event);

    if (this.honorDeletions && event.kind === NOSTR_DELETION_KIND) {
      const targetIds = new Set(
        event.tags.filter((t) => t[0] === "e" && t[1]).map((t) => t[1]),
      );
      for (const id of targetIds) {
        store.delete(id);
      }
    }

    this.relays.set(relayUrl, store);
    return { ok: true, message: "ok" };
  }

  async queryRelay(relayUrl: string, filter: Filter): Promise<VerifiedEvent[]> {
    if (this.offline.has(relayUrl)) {
      throw new Error("offline");
    }
    const store = this.relays.get(relayUrl);
    if (!store) return [];
    return Array.from(store.values()).filter((ev) => {
      if (filter.ids && !filter.ids.includes(ev.id)) return false;
      if (filter.authors && !filter.authors.includes(ev.pubkey)) return false;
      if (filter.kinds && !filter.kinds.includes(ev.kind)) return false;
      const dFilter = (filter as Record<string, unknown>)["#d"] as string[] | undefined;
      if (dFilter) {
        const dTag = ev.tags.find((t) => t[0] === "d")?.[1];
        if (!dTag || !dFilter.includes(dTag)) return false;
      }
      return true;
    });
  }

  close(): void {}
}

class InMemoryBlossomNetwork {
  readonly servers = new Map<string, Map<string, Uint8Array>>();

  createFetch(): FetchLike {
    return async (input, init) => {
      const url = new URL(typeof input === "string" ? input : input.toString());
      const method = init?.method ?? "GET";
      const origin = url.origin;

      if (method === "PUT" && url.pathname === "/upload") {
        const bytes = new Uint8Array(init?.body as Uint8Array);
        const hash = await sha256Hex(bytes);
        const store = this.servers.get(origin) ?? new Map<string, Uint8Array>();
        store.set(hash, bytes);
        this.servers.set(origin, store);
        return new Response(
          JSON.stringify({ url: `${origin}/${hash}`, sha256: hash, size: bytes.byteLength }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }

      const hash = url.pathname.replace(/^\//, "");
      const store = this.servers.get(origin);
      const blob = store?.get(hash);

      if (method === "GET") {
        return blob
          ? new Response(new Uint8Array(blob), { status: 200 })
          : new Response("Not Found", { status: 404 });
      }
      if (method === "HEAD") {
        return new Response(null, { status: blob ? 200 : 404 });
      }
      if (method === "DELETE") {
        if (!blob) return new Response("Not Found", { status: 404 });
        store?.delete(hash);
        return new Response("Deleted", { status: 200 });
      }
      return new Response("Bad Request", { status: 400 });
    };
  }
}

describe("NostrPCFS Core Filesystem Engine", () => {
  const RELAYS = ["wss://relay-1.test", "wss://relay-2.test"];
  const BLOSSOM = ["https://blossom-1.test", "https://blossom-2.test"];

  let relayNet: InMemoryRelayNetwork;
  let blossomNet: InMemoryBlossomNetwork;
  let dbs: NostrPCDatabase[];

  beforeEach(() => {
    relayNet = new InMemoryRelayNetwork();
    blossomNet = new InMemoryBlossomNetwork();
    dbs = [];
  });

  afterEach(async () => {
    for (const d of dbs) {
      await d.delete();
    }
  });

  function createDevice(secretKey: Uint8Array) {
    const db = createDatabase(`nostrpc_fs_test_${crypto.randomUUID()}`);
    dbs.push(db);
    const signer = new LocalKeySigner(secretKey);
    const sync = new RelaySyncEngine(db, relayNet);
    const blossom = new BlossomReplicationManager(
      db,
      new BlossomClient(blossomNet.createFetch()),
    );
    const fs = new NostrPCFS(db, signer, sync, blossom);
    return { db, signer, sync, blossom, fs };
  }

  it("bootstraps vault, encrypts private files, versions immutably, and restores history", async () => {
    const sk = generateSecretKey();
    const { fs } = createDevice(sk);

    const vault = await fs.unlockVault({
      defaultRelays: RELAYS,
      defaultBlossomServers: BLOSSOM,
    });

    const rootListing = await fs.listFolder(vault.rootFolderId);
    expect(rootListing.folders.map((f) => f.name)).toEqual([
      "Documents",
      "Downloads",
      "Media",
    ]);

    const docsFolder = rootListing.folders.find((f) => f.name === "Documents")!;
    const v1Text = "Secret NostrPC business plan v1";
    const created = await fs.createFile(
      docsFolder.id,
      {
        name: "plan.md",
        bytes: new TextEncoder().encode(v1Text),
        mimeType: "text/markdown",
      },
      { visibility: "private", tags: ["work"] },
    );

    const fileId = created.result!.id;
    const v1Id = created.result!.currentVersionId;

    // Verify Blossom server never received plaintext bytes
    const storedBlobs = Array.from(
      blossomNet.servers.get("https://blossom-1.test")!.values(),
    );
    expect(storedBlobs).toHaveLength(1);
    expect(new TextDecoder().decode(storedBlobs[0])).not.toContain("business plan");

    // Download & decrypt v1
    const dl1 = await fs.downloadFile(fileId);
    expect(new TextDecoder().decode(dl1)).toBe(v1Text);

    // Rename & move file (metadata-only, same permanent file ID)
    const renamed = await fs.renameFile(fileId, "business-plan.md");
    expect(renamed.result!.id).toBe(fileId);
    expect(renamed.result!.name).toBe("business-plan.md");

    // Update file -> creates immutable v2 while preserving v1
    const v2Text = "Secret NostrPC business plan v2 (updated)";
    await fs.updateFile(fileId, {
      bytes: new TextEncoder().encode(v2Text),
    });

    const versions = await fs.getVersions(fileId);
    expect(versions).toHaveLength(2);
    expect(versions[0].revision).toBe(2);
    expect(versions[1].revision).toBe(1);

    const dl2 = await fs.downloadFile(fileId);
    expect(new TextDecoder().decode(dl2)).toBe(v2Text);

    // Restore v1 -> current content returns to v1 without deleting v2
    await fs.restoreVersion(fileId, v1Id);
    const dlRestored = await fs.downloadFile(fileId);
    expect(new TextDecoder().decode(dlRestored)).toBe(v1Text);
    expect(await fs.getVersions(fileId)).toHaveLength(2);
  });

  it("detects concurrent offline version divergence across two devices and preserves both versions", async () => {
    const sk = generateSecretKey();
    const deviceA = createDevice(sk);
    const deviceB = createDevice(sk);

    const vaultA = await deviceA.fs.unlockVault({
      defaultRelays: RELAYS,
      defaultBlossomServers: BLOSSOM,
      createStarterFolders: false,
    });

    // Create initial v1 on Device A
    const fileHandle = await deviceA.fs.createFile(
      vaultA.rootFolderId,
      {
        name: "notes.txt",
        bytes: new TextEncoder().encode("v1 base"),
        mimeType: "text/plain",
      },
      { visibility: "private" },
    );
    const fileId = fileHandle.result!.id;

    // Device B logs in and syncs v1
    await deviceB.fs.unlockVault({
      defaultRelays: RELAYS,
      defaultBlossomServers: BLOSSOM,
    });
    expect(new TextDecoder().decode(await deviceB.fs.downloadFile(fileId))).toBe("v1 base");

    // Both devices go offline (relays unreachable) and edit independently
    relayNet.offline.add(RELAYS[0]);
    relayNet.offline.add(RELAYS[1]);

    await deviceA.fs.updateFile(fileId, {
      bytes: new TextEncoder().encode("v2 from Device A"),
    });
    await deviceB.fs.updateFile(fileId, {
      bytes: new TextEncoder().encode("v2 from Device B"),
    });

    // Connectivity returns -> Device A flushes, then Device B syncs
    relayNet.offline.clear();
    await deviceA.fs.syncAll();
    const syncB = await deviceB.fs.syncAll();

    expect(syncB.newConflicts).toBe(1);
    const conflicts = await deviceB.fs.getConflicts();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].reason).toBe("version_divergence");

    // Both versions MUST be preserved on Device B
    const versionsOnB = await deviceB.fs.getVersions(fileId);
    expect(versionsOnB).toHaveLength(3); // v1 + A's v2 + B's v2
  });

  it("prevents folder move cycles locally and resolves concurrent offline cross-moves on sync", async () => {
    const sk = generateSecretKey();
    const deviceA = createDevice(sk);
    const deviceB = createDevice(sk);

    const vaultA = await deviceA.fs.unlockVault({
      defaultRelays: RELAYS,
      defaultBlossomServers: BLOSSOM,
      createStarterFolders: false,
    });

    const folderX = (await deviceA.fs.createFolder(vaultA.rootFolderId, "X")).result!;
    const folderY = (await deviceA.fs.createFolder(vaultA.rootFolderId, "Y")).result!;

    // Local self-cycle is rejected immediately
    await expect(deviceA.fs.moveFolder(folderX.id, folderX.id)).rejects.toThrow(
      /descendants/,
    );

    // Sync Device B so it has X and Y
    await deviceB.fs.unlockVault({
      defaultRelays: RELAYS,
      defaultBlossomServers: BLOSSOM,
    });

    // Offline cross-move: Device A moves X -> Y, Device B moves Y -> X
    relayNet.offline.add(RELAYS[0]);
    relayNet.offline.add(RELAYS[1]);

    await deviceA.fs.moveFolder(folderX.id, folderY.id);
    await deviceB.fs.moveFolder(folderY.id, folderX.id);

    relayNet.offline.clear();
    await deviceA.fs.syncAll();
    const syncB = await deviceB.fs.syncAll();

    expect(syncB.newConflicts).toBe(1);
    const conflicts = await deviceB.fs.getConflicts();
    expect(conflicts[0].reason).toBe("folder_cycle");

    // Verify tree on Device B has no cycle
    const xRec = await deviceB.db.folders.get(folderX.id);
    const yRec = await deviceB.db.folders.get(folderY.id);
    expect(xRec!.parentId === folderY.id && yRec!.parentId === folderX.id).toBe(false);
  });

  it("runs Trash -> Restore -> Permanent Delete -> Shadow Files dual monitors -> Archived", async () => {
    const sk = generateSecretKey();
    const { fs } = createDevice(sk);
    const vault = await fs.unlockVault({
      defaultRelays: RELAYS,
      defaultBlossomServers: BLOSSOM,
      createStarterFolders: false,
    });

    const file = (
      await fs.createFile(
        vault.rootFolderId,
        {
          name: "temp.txt",
          bytes: new TextEncoder().encode("ephemeral secret"),
          mimeType: "text/plain",
        },
        { visibility: "private" },
      )
    ).result!;

    // Trash & restore
    await fs.trashFile(file.id);
    expect((await fs.listTrash()).files).toHaveLength(1);
    await fs.restoreFromTrash(file.id);
    expect((await fs.listTrash()).files).toHaveLength(0);

    // Permanently delete (all)
    const delHandle = await fs.permanentlyDeleteFile(file.id, "all");
    expect(delHandle.result).toBeDefined();

    // Run dual Shadow Files monitors
    const monitored = await fs.monitorDeletion(delHandle.opId);
    expect(monitored.state).toBe("FULLY_RESOLVED");
    expect(monitored.relayStatus[RELAYS[0]]).toBe("CONFIRMED_ABSENT");
    expect(monitored.relayStatus[RELAYS[1]]).toBe("CONFIRMED_ABSENT");

    const hash = monitored.targetBlobHashes[0];
    expect(monitored.blossomStatus[hash][BLOSSOM[0]]).toBe("CONFIRMED_404");
    expect(monitored.blossomStatus[hash][BLOSSOM[1]]).toBe("CONFIRMED_404");

    const archived = await fs.archiveDeletion(delHandle.opId);
    expect(archived.state).toBe("ARCHIVED");
  });

  it("preserves shared public Blossom blob via reference counting when deleting one of two files", async () => {
    const sk = generateSecretKey();
    const { fs } = createDevice(sk);
    const vault = await fs.unlockVault({
      defaultRelays: RELAYS,
      defaultBlossomServers: BLOSSOM,
      createStarterFolders: false,
    });

    const sharedBytes = new TextEncoder().encode("shared public document");
    const file1 = (
      await fs.createFile(
        vault.rootFolderId,
        { name: "copy-1.txt", bytes: sharedBytes, mimeType: "text/plain" },
        { visibility: "public" },
      )
    ).result!;
    const file2 = (
      await fs.createFile(
        vault.rootFolderId,
        { name: "copy-2.txt", bytes: sharedBytes, mimeType: "text/plain" },
        { visibility: "public" },
      )
    ).result!;

    const del = await fs.permanentlyDeleteFile(file1.id, "all");
    const hash = del.result!.targetBlobHashes[0];
    expect(del.result!.blossomStatus[hash][BLOSSOM[0]]).toBe("SKIPPED_REFERENCED");

    // File 2 must still download cleanly!
    const dl2 = await fs.downloadFile(file2.id);
    expect(new TextDecoder().decode(dl2)).toBe("shared public document");
  });

  it("duplicates a file into an independent copy with incremented naming", async () => {
    const sk = generateSecretKey();
    const { fs } = createDevice(sk);
    const vault = await fs.unlockVault({
      defaultRelays: RELAYS,
      defaultBlossomServers: BLOSSOM,
      createStarterFolders: false,
    });

    const original = (
      await fs.createFile(
        vault.rootFolderId,
        {
          name: "roadmap.md",
          bytes: new TextEncoder().encode("# Original Plan"),
          mimeType: "text/markdown",
        },
        { visibility: "private" },
      )
    ).result!;

    const copy1 = (await fs.duplicateFile(original.id)).result!;
    const copy2 = (await fs.duplicateFile(original.id)).result!;

    expect(copy1.id).not.toBe(original.id);
    expect(copy1.name).toBe("roadmap (Copy).md");
    expect(copy2.name).toBe("roadmap (Copy 2).md");

    // Editing copy1 must not modify the original
    await fs.updateFile(copy1.id, {
      bytes: new TextEncoder().encode("# Shared Copy Edits"),
    });
    expect(new TextDecoder().decode(await fs.downloadFile(original.id))).toBe("# Original Plan");
    expect(new TextDecoder().decode(await fs.downloadFile(copy1.id))).toBe("# Shared Copy Edits");
  });
});
