import type { VerifiedEvent } from "nostr-tools";
import {
  fileDTag,
  folderDTag,
  NOSTRPC_EVENT_KIND,
  VAULT_D_TAG,
  versionDTag,
  type BlossomDeletionStatus,
  type BlossomServerRecord,
  type ConflictRecord,
  type DeletionOperation,
  type DeletionState,
  type FilePayload,
  type FileRecord,
  type FolderPayload,
  type FolderRecord,
  type OperationHandle,
  type RelayDeletionStatus,
  type RelayRecord,
  type SyncQueueItem,
  type UploadQueueItem,
  type VersionPayload,
  type VersionRecord,
  type Visibility,
} from "../types";
import {
  decryptBlobEnvelope,
  encryptBlobEnvelope,
  sha256Hex,
} from "../crypto";
import { createVault, unlockVault, type UnlockedVault } from "../identity/vault";
import type { NostrSigner } from "../../nostr/signer";
import type { RelaySyncEngine } from "../../nostr/relays";
import type { BlossomReplicationManager } from "../../blossom";
import type { NostrPCDatabase } from "../../storage/database/db";
import {
  decodeNostrPCEvent,
  getDTag,
  signDeletionEvent,
  signFileEvent,
  signFolderEvent,
  signVersionEvent,
} from "./events";
import { evaluateFileConflict, wouldCreateFolderCycle } from "./conflicts";

export const DEFAULT_RELAYS = [
  "wss://relay.damus.io",
  "wss://nos.lol",
  "wss://relay.primal.net",
];

export const DEFAULT_BLOSSOM_SERVERS = [
  "https://blossom.primal.net",
  "https://cdn.satellite.earth",
];

export interface UnlockVaultOptions {
  defaultRelays?: string[];
  defaultBlossomServers?: string[];
  createStarterFolders?: boolean;
}

export interface FileContentInput {
  name: string;
  bytes: Uint8Array;
  mimeType: string;
}

export interface CreateFileOptions {
  visibility: Visibility;
  tags?: string[];
}

/**
 * Central NostrPC Filesystem Engine (Spec v0.3, Section 8).
 *
 * Applications and UI components interact exclusively through this class —
 * never directly with Nostr relays or Blossom servers.
 */
export class NostrPCFS {
  private vault: UnlockedVault | null = null;

  constructor(
    private readonly db: NostrPCDatabase,
    private readonly signer: NostrSigner,
    private readonly relaySync: RelaySyncEngine,
    private readonly blossom: BlossomReplicationManager,
  ) {}

  getVaultState(): UnlockedVault | null {
    return this.vault;
  }

  lockVault(): void {
    this.vault = null;
  }

  private requireVault(): UnlockedVault {
    if (!this.vault) {
      throw new Error("NostrPC vault is locked. Call unlockVault() first.");
    }
    return this.vault;
  }

  // -------------------------------------------------------------------------
  // Identity & Vault Bootstrap
  // -------------------------------------------------------------------------

  async unlockVault(options?: UnlockVaultOptions): Promise<UnlockedVault> {
    const pubkey = await this.signer.getPublicKey();

    // Ensure at least default relays & Blossom servers are configured
    const existingRelays = await this.db.relays.where("pubkey").equals(pubkey).toArray();
    if (existingRelays.length === 0) {
      await this.relaySync.configureRelays(
        pubkey,
        options?.defaultRelays ?? DEFAULT_RELAYS,
      );
    }

    const existingBlossom = await this.db.blossom_servers
      .where("pubkey")
      .equals(pubkey)
      .toArray();
    if (existingBlossom.length === 0) {
      await this.blossom.configureServers(
        pubkey,
        options?.defaultBlossomServers ?? DEFAULT_BLOSSOM_SERVERS,
      );
    }

    // Check relays for an existing vault event
    const fetched = await this.relaySync.fetchEvents(pubkey, {
      authors: [pubkey],
      kinds: [NOSTRPC_EVENT_KIND],
      "#d": [VAULT_D_TAG],
    });

    const vaultEvents = fetched.events
      .filter((e) => getDTag(e) === VAULT_D_TAG)
      .sort((a, b) => b.created_at - a.created_at);

    if (vaultEvents.length > 0) {
      const unlocked = await unlockVault(this.signer, vaultEvents[0]);
      this.vault = unlocked;
      await this.db.identities.put({
        pubkey,
        rootFolderId: unlocked.rootFolderId,
        vaultEventId: unlocked.vaultEventId,
        defaultReplication: unlocked.defaultReplication,
        lastActiveAt: Date.now(),
      });
      await this.syncAll();
      return unlocked;
    }

    // No remote vault found — initialize a new vault and root folder
    const { vault, signedEvent } = await createVault(this.signer);
    this.vault = vault;

    await this.db.identities.put({
      pubkey,
      rootFolderId: vault.rootFolderId,
      vaultEventId: vault.vaultEventId,
      defaultReplication: vault.defaultReplication,
      lastActiveAt: Date.now(),
    });

    await this.relaySync.enqueueAndPublish(pubkey, signedEvent);

    // Create root "NostrPC" folder
    const now = Date.now();
    const rootPayload: FolderPayload = {
      type: "folder",
      id: vault.rootFolderId,
      name: "NostrPC",
      parentId: null,
      visibility: "private",
      status: "active",
      revision: 1,
      parentEventId: null,
      createdAt: now,
      updatedAt: now,
    };
    const rootEvent = await signFolderEvent(this.signer, vault.fmk, rootPayload);
    await this.db.folders.put({
      ...rootPayload,
      pubkey,
      eventId: rootEvent.id,
    });
    await this.relaySync.enqueueAndPublish(pubkey, rootEvent);

    if (options?.createStarterFolders ?? true) {
      for (const starter of ["Documents", "Media", "Downloads"]) {
        await this.createFolder(vault.rootFolderId, starter, "private");
      }
    }

    return vault;
  }

  // -------------------------------------------------------------------------
  // Folders
  // -------------------------------------------------------------------------

  async listFolder(folderId: string): Promise<{
    folders: FolderRecord[];
    files: FileRecord[];
  }> {
    const { pubkey } = this.requireVault();
    const [allFolders, allFiles] = await Promise.all([
      this.db.folders.where("parentId").equals(folderId).toArray(),
      this.db.files.where("parentId").equals(folderId).toArray(),
    ]);

    return {
      folders: allFolders
        .filter((f) => f.pubkey === pubkey && f.status === "active")
        .sort((a, b) => a.name.localeCompare(b.name)),
      files: allFiles
        .filter((f) => f.pubkey === pubkey && f.status === "active")
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async getAllFolders(): Promise<FolderRecord[]> {
    const { pubkey } = this.requireVault();
    const all = await this.db.folders.where("pubkey").equals(pubkey).toArray();
    return all.filter((f) => f.status === "active");
  }

  async listTrash(): Promise<{ folders: FolderRecord[]; files: FileRecord[] }> {
    const { pubkey } = this.requireVault();
    const [folders, files] = await Promise.all([
      this.db.folders.where("pubkey").equals(pubkey).toArray(),
      this.db.files.where("pubkey").equals(pubkey).toArray(),
    ]);
    return {
      folders: folders.filter((f) => f.status === "trashed"),
      files: files.filter((f) => f.status === "trashed"),
    };
  }

  async listPublicItems(): Promise<{ folders: FolderRecord[]; files: FileRecord[] }> {
    const { pubkey } = this.requireVault();
    const [folders, files] = await Promise.all([
      this.db.folders.where("pubkey").equals(pubkey).toArray(),
      this.db.files.where("pubkey").equals(pubkey).toArray(),
    ]);
    return {
      folders: folders
        .filter((f) => f.status === "active" && f.visibility === "public")
        .sort((a, b) => a.name.localeCompare(b.name)),
      files: files
        .filter((f) => f.status === "active" && f.visibility === "public")
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  async createFolder(
    parentId: string,
    name: string,
    visibility: Visibility = "private",
  ): Promise<OperationHandle<FolderRecord>> {
    const vault = this.requireVault();
    const trimmed = name.trim();
    if (!trimmed) throw new Error("Folder name cannot be empty");

    const parent = await this.db.folders.get(parentId);
    if (!parent || parent.pubkey !== vault.pubkey) {
      throw new Error(`Parent folder not found: ${parentId}`);
    }

    const now = Date.now();
    const payload: FolderPayload = {
      type: "folder",
      id: crypto.randomUUID(),
      name: trimmed,
      parentId,
      visibility,
      status: "active",
      revision: 1,
      parentEventId: null,
      createdAt: now,
      updatedAt: now,
    };

    const event = await signFolderEvent(this.signer, vault.fmk, payload);
    const record: FolderRecord = {
      ...payload,
      pubkey: vault.pubkey,
      eventId: event.id,
    };
    await this.db.folders.put(record);

    const syncHandle = await this.relaySync.enqueueAndPublish(vault.pubkey, event);
    return {
      opId: syncHandle.opId,
      status: syncHandle.status,
      result: record,
    };
  }

  async renameFolder(
    folderId: string,
    newName: string,
  ): Promise<OperationHandle<FolderRecord>> {
    const vault = this.requireVault();
    const trimmed = newName.trim();
    if (!trimmed) throw new Error("Folder name cannot be empty");

    const existing = await this.db.folders.get(folderId);
    if (!existing || existing.pubkey !== vault.pubkey) {
      throw new Error(`Folder not found: ${folderId}`);
    }

    const payload: FolderPayload = {
      type: "folder",
      id: existing.id,
      name: trimmed,
      parentId: existing.parentId,
      visibility: existing.visibility,
      status: existing.status,
      revision: existing.revision + 1,
      parentEventId: existing.eventId,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
      trashedAt: existing.trashedAt,
    };

    const event = await signFolderEvent(this.signer, vault.fmk, payload);
    const updated: FolderRecord = { ...payload, pubkey: vault.pubkey, eventId: event.id };
    await this.db.folders.put(updated);

    const syncHandle = await this.relaySync.enqueueAndPublish(vault.pubkey, event);
    return { opId: syncHandle.opId, status: syncHandle.status, result: updated };
  }

  async moveFolder(
    folderId: string,
    newParentId: string,
  ): Promise<OperationHandle<FolderRecord>> {
    const vault = this.requireVault();
    if (folderId === vault.rootFolderId) {
      throw new Error("Cannot move the root folder");
    }

    const existing = await this.db.folders.get(folderId);
    if (!existing || existing.pubkey !== vault.pubkey) {
      throw new Error(`Folder not found: ${folderId}`);
    }

    const allFolders = await this.db.folders.where("pubkey").equals(vault.pubkey).toArray();
    const foldersById = new Map(allFolders.map((f) => [f.id, f]));
    if (!foldersById.has(newParentId)) {
      throw new Error(`Destination folder not found: ${newParentId}`);
    }

    if (wouldCreateFolderCycle(folderId, newParentId, foldersById)) {
      throw new Error("Cannot move a folder into itself or one of its descendants");
    }

    const payload: FolderPayload = {
      type: "folder",
      id: existing.id,
      name: existing.name,
      parentId: newParentId,
      visibility: existing.visibility,
      status: existing.status,
      revision: existing.revision + 1,
      parentEventId: existing.eventId,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
      trashedAt: existing.trashedAt,
    };

    const event = await signFolderEvent(this.signer, vault.fmk, payload);
    const updated: FolderRecord = { ...payload, pubkey: vault.pubkey, eventId: event.id };
    await this.db.folders.put(updated);

    const syncHandle = await this.relaySync.enqueueAndPublish(vault.pubkey, event);
    return { opId: syncHandle.opId, status: syncHandle.status, result: updated };
  }

  // -------------------------------------------------------------------------
  // Files & Immutable Versioning
  // -------------------------------------------------------------------------

  async createFile(
    parentId: string,
    input: FileContentInput,
    options: CreateFileOptions,
  ): Promise<OperationHandle<FileRecord>> {
    const vault = this.requireVault();
    const parent = await this.db.folders.get(parentId);
    if (!parent || parent.pubkey !== vault.pubkey) {
      throw new Error(`Parent folder not found: ${parentId}`);
    }

    const fileId = crypto.randomUUID();
    const versionId = crypto.randomUUID();
    const now = Date.now();

    const { uploadBytes, blobSha256, plaintextSha256, encryption } =
      await this.prepareBlobForVisibility(input.bytes, options.visibility);

    const uploadHandle = await this.blossom.uploadAndReplicate({
      pubkey: vault.pubkey,
      signer: this.signer,
      fileId,
      versionId,
      bytes: uploadBytes,
      expectedSha256: blobSha256,
      contentType:
        options.visibility === "public" ? input.mimeType : "application/octet-stream",
    });

    const verifiedServers = Object.entries(uploadHandle.result?.serverLedger ?? {})
      .filter(([, entry]) => entry.status === "VERIFIED")
      .map(([url]) => url);

    const versionPayload: VersionPayload = {
      type: "version",
      id: versionId,
      fileId,
      parentVersionId: null,
      revision: 1,
      blobSha256,
      plaintextSha256,
      plaintextSize: input.bytes.byteLength,
      blobSize: uploadBytes.byteLength,
      mimeType: input.mimeType || "application/octet-stream",
      encryption,
      blossomServers: verifiedServers,
      createdAt: now,
    };

    const versionEvent = await signVersionEvent(
      this.signer,
      vault.fmk,
      versionPayload,
      options.visibility,
    );

    const versionRecord: VersionRecord = {
      ...versionPayload,
      pubkey: vault.pubkey,
      eventId: versionEvent.id,
      status: "active",
    };
    await this.db.versions.put(versionRecord);
    await this.relaySync.enqueueAndPublish(vault.pubkey, versionEvent);

    const filePayload: FilePayload = {
      type: "file",
      id: fileId,
      name: input.name.trim() || "untitled",
      parentId,
      currentVersionId: versionId,
      mimeType: versionPayload.mimeType,
      size: input.bytes.byteLength,
      visibility: options.visibility,
      tags: options.tags ?? [],
      status: "active",
      revision: 1,
      parentVersionId: null,
      createdAt: now,
      updatedAt: now,
    };

    const fileEvent = await signFileEvent(this.signer, vault.fmk, filePayload);
    const fileRecord: FileRecord = {
      ...filePayload,
      pubkey: vault.pubkey,
      eventId: fileEvent.id,
    };
    await this.db.files.put(fileRecord);

    const syncHandle = await this.relaySync.enqueueAndPublish(vault.pubkey, fileEvent);
    return {
      opId: syncHandle.opId,
      status: syncHandle.status,
      result: fileRecord,
    };
  }

  /**
   * Creates a new immutable version of an existing file without overwriting or
   * deleting any historical version.
   */
  async updateFile(
    fileId: string,
    input: { bytes: Uint8Array; mimeType?: string },
  ): Promise<OperationHandle<VersionRecord>> {
    const vault = this.requireVault();
    const existing = await this.db.files.get(fileId);
    if (!existing || existing.pubkey !== vault.pubkey) {
      throw new Error(`File not found: ${fileId}`);
    }

    const existingVersions = await this.getVersions(fileId);
    const maxVersionRev = existingVersions.reduce((m, v) => Math.max(m, v.revision), 0);

    const versionId = crypto.randomUUID();
    const now = Date.now();
    const mimeType = input.mimeType ?? existing.mimeType;

    const { uploadBytes, blobSha256, plaintextSha256, encryption } =
      await this.prepareBlobForVisibility(input.bytes, existing.visibility);

    const uploadHandle = await this.blossom.uploadAndReplicate({
      pubkey: vault.pubkey,
      signer: this.signer,
      fileId,
      versionId,
      bytes: uploadBytes,
      expectedSha256: blobSha256,
      contentType:
        existing.visibility === "public" ? mimeType : "application/octet-stream",
    });

    const verifiedServers = Object.entries(uploadHandle.result?.serverLedger ?? {})
      .filter(([, entry]) => entry.status === "VERIFIED")
      .map(([url]) => url);

    const versionPayload: VersionPayload = {
      type: "version",
      id: versionId,
      fileId,
      parentVersionId: existing.currentVersionId,
      revision: maxVersionRev + 1,
      blobSha256,
      plaintextSha256,
      plaintextSize: input.bytes.byteLength,
      blobSize: uploadBytes.byteLength,
      mimeType,
      encryption,
      blossomServers: verifiedServers,
      createdAt: now,
    };

    const versionEvent = await signVersionEvent(
      this.signer,
      vault.fmk,
      versionPayload,
      existing.visibility,
    );

    const versionRecord: VersionRecord = {
      ...versionPayload,
      pubkey: vault.pubkey,
      eventId: versionEvent.id,
      status: "active",
    };
    await this.db.versions.put(versionRecord);
    await this.relaySync.enqueueAndPublish(vault.pubkey, versionEvent);

    const updatedFilePayload: FilePayload = {
      type: "file",
      id: existing.id,
      name: existing.name,
      parentId: existing.parentId,
      currentVersionId: versionId,
      mimeType,
      size: input.bytes.byteLength,
      visibility: existing.visibility,
      tags: existing.tags,
      status: existing.status,
      revision: existing.revision + 1,
      parentVersionId: existing.currentVersionId,
      createdAt: existing.createdAt,
      updatedAt: now,
      trashedAt: existing.trashedAt,
    };

    const fileEvent = await signFileEvent(this.signer, vault.fmk, updatedFilePayload);
    await this.db.files.put({
      ...updatedFilePayload,
      pubkey: vault.pubkey,
      eventId: fileEvent.id,
    });
    const syncHandle = await this.relaySync.enqueueAndPublish(vault.pubkey, fileEvent);

    return {
      opId: syncHandle.opId,
      status: syncHandle.status,
      result: versionRecord,
    };
  }

  async downloadFile(fileId: string, versionId?: string): Promise<Uint8Array<ArrayBuffer>> {
    const vault = this.requireVault();
    const file = await this.db.files.get(fileId);
    if (!file || file.pubkey !== vault.pubkey) {
      throw new Error(`File not found: ${fileId}`);
    }

    const targetVersionId = versionId ?? file.currentVersionId;
    const version = await this.db.versions.get(targetVersionId);
    if (!version || version.fileId !== fileId) {
      throw new Error(`Version not found: ${targetVersionId}`);
    }

    const enabledServers = (await this.blossom.getEnabledServers(vault.pubkey)).map(
      (s) => s.url,
    );
    const preferredServers = Array.from(
      new Set([...version.blossomServers, ...enabledServers]),
    );

    const blobBytes = await this.blossom.downloadVerified(
      version.blobSha256,
      preferredServers,
    );

    return decryptBlobEnvelope(
      blobBytes,
      version.blobSha256,
      version.plaintextSha256,
      version.encryption,
    );
  }

  async renameFile(fileId: string, newName: string): Promise<OperationHandle<FileRecord>> {
    const trimmed = newName.trim();
    if (!trimmed) throw new Error("Filename cannot be empty");
    return this.mutateFileMetadata(fileId, (f) => ({ ...f, name: trimmed }));
  }

  async moveFile(fileId: string, newParentId: string): Promise<OperationHandle<FileRecord>> {
    const vault = this.requireVault();
    const dest = await this.db.folders.get(newParentId);
    if (!dest || dest.pubkey !== vault.pubkey) {
      throw new Error(`Destination folder not found: ${newParentId}`);
    }
    return this.mutateFileMetadata(fileId, (f) => ({ ...f, parentId: newParentId }));
  }

  /**
   * Creates an independent copy of an existing file with a brand-new logical
   * file ID and fresh encryption key so the copy can be edited or shared
   * without affecting the original.
   */
  async duplicateFile(
    fileId: string,
    targetParentId?: string,
  ): Promise<OperationHandle<FileRecord>> {
    const vault = this.requireVault();
    const existing = await this.db.files.get(fileId);
    if (!existing || existing.pubkey !== vault.pubkey) {
      throw new Error(`File not found: ${fileId}`);
    }

    const parentId = targetParentId ?? existing.parentId;
    const bytes = await this.downloadFile(fileId);

    const siblings = await this.db.files
      .where("parentId")
      .equals(parentId)
      .filter((f) => f.pubkey === vault.pubkey && f.status === "active")
      .toArray();
    const siblingNames = new Set(siblings.map((f) => f.name.toLowerCase()));

    const dotIdx = existing.name.lastIndexOf(".");
    const hasExt = dotIdx > 0 && dotIdx < existing.name.length - 1;
    const base = hasExt ? existing.name.slice(0, dotIdx) : existing.name;
    const ext = hasExt ? existing.name.slice(dotIdx) : "";

    let copyName = `${base} (Copy)${ext}`;
    let counter = 2;
    while (siblingNames.has(copyName.toLowerCase())) {
      copyName = `${base} (Copy ${counter})${ext}`;
      counter++;
    }

    return this.createFile(
      parentId,
      {
        name: copyName,
        mimeType: existing.mimeType,
        bytes,
      },
      {
        visibility: existing.visibility,
        tags: [...existing.tags],
      },
    );
  }

  async setFileTags(fileId: string, tags: string[]): Promise<OperationHandle<FileRecord>> {
    const cleaned = Array.from(new Set(tags.map((t) => t.trim()).filter(Boolean)));
    return this.mutateFileMetadata(fileId, (f) => ({ ...f, tags: cleaned }));
  }

  async getVersions(fileId: string): Promise<VersionRecord[]> {
    const vault = this.requireVault();
    const versions = await this.db.versions.where("fileId").equals(fileId).toArray();
    return versions
      .filter((v) => v.pubkey === vault.pubkey && v.status !== "deleted")
      .sort((a, b) => b.revision - a.revision);
  }

  async restoreVersion(
    fileId: string,
    versionId: string,
  ): Promise<OperationHandle<FileRecord>> {
    const vault = this.requireVault();
    const version = await this.db.versions.get(versionId);
    if (!version || version.fileId !== fileId || version.pubkey !== vault.pubkey) {
      throw new Error(`Version ${versionId} not found for file ${fileId}`);
    }
    return this.mutateFileMetadata(fileId, (f) => ({
      ...f,
      currentVersionId: version.id,
      parentVersionId: f.currentVersionId,
      size: version.plaintextSize,
      mimeType: version.mimeType,
    }));
  }

  // -------------------------------------------------------------------------
  // Trash & Shadow Files Deletion Engine
  // -------------------------------------------------------------------------

  async trashFile(fileId: string): Promise<OperationHandle<FileRecord>> {
    return this.mutateFileMetadata(fileId, (f) => ({
      ...f,
      status: "trashed",
      trashedAt: Date.now(),
    }));
  }

  async restoreFromTrash(fileId: string): Promise<OperationHandle<FileRecord>> {
    return this.mutateFileMetadata(fileId, (f) => ({
      ...f,
      status: "active",
      trashedAt: undefined,
    }));
  }

  async trashFolder(folderId: string): Promise<OperationHandle<FolderRecord>> {
    const vault = this.requireVault();
    if (folderId === vault.rootFolderId) {
      throw new Error("Cannot delete the root folder");
    }

    const existing = await this.db.folders.get(folderId);
    if (!existing || existing.pubkey !== vault.pubkey) {
      throw new Error(`Folder not found: ${folderId}`);
    }

    // Recursively trash active child folders and active files inside this folder
    const [childFolders, childFiles] = await Promise.all([
      this.db.folders.where("parentId").equals(folderId).toArray(),
      this.db.files.where("parentId").equals(folderId).toArray(),
    ]);

    for (const child of childFolders) {
      if (child.pubkey === vault.pubkey && child.status === "active") {
        await this.trashFolder(child.id);
      }
    }
    for (const file of childFiles) {
      if (file.pubkey === vault.pubkey && file.status === "active") {
        await this.trashFile(file.id);
      }
    }

    const now = Date.now();
    const payload: FolderPayload = {
      type: "folder",
      id: existing.id,
      name: existing.name,
      parentId: existing.parentId,
      visibility: existing.visibility,
      status: "trashed",
      revision: existing.revision + 1,
      parentEventId: existing.eventId,
      createdAt: existing.createdAt,
      updatedAt: now,
      trashedAt: now,
    };

    const event = await signFolderEvent(this.signer, vault.fmk, payload);
    const updated: FolderRecord = { ...payload, pubkey: vault.pubkey, eventId: event.id };
    await this.db.folders.put(updated);

    const syncHandle = await this.relaySync.enqueueAndPublish(vault.pubkey, event);
    return { opId: syncHandle.opId, status: syncHandle.status, result: updated };
  }

  async restoreFolderFromTrash(folderId: string): Promise<OperationHandle<FolderRecord>> {
    const vault = this.requireVault();
    const existing = await this.db.folders.get(folderId);
    if (!existing || existing.pubkey !== vault.pubkey) {
      throw new Error(`Folder not found: ${folderId}`);
    }

    // If parent folder was deleted or is trashed, restore safely into root
    let targetParentId = existing.parentId ?? vault.rootFolderId;
    if (targetParentId) {
      const parent = await this.db.folders.get(targetParentId);
      if (!parent || parent.status !== "active") {
        targetParentId = vault.rootFolderId;
      }
    }

    const payload: FolderPayload = {
      type: "folder",
      id: existing.id,
      name: existing.name,
      parentId: targetParentId,
      visibility: existing.visibility,
      status: "active",
      revision: existing.revision + 1,
      parentEventId: existing.eventId,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
      trashedAt: undefined,
    };

    const event = await signFolderEvent(this.signer, vault.fmk, payload);
    const updated: FolderRecord = { ...payload, pubkey: vault.pubkey, eventId: event.id };
    await this.db.folders.put(updated);

    const syncHandle = await this.relaySync.enqueueAndPublish(vault.pubkey, event);
    return { opId: syncHandle.opId, status: syncHandle.status, result: updated };
  }

  async permanentlyDeleteFolder(folderId: string): Promise<void> {
    const vault = this.requireVault();
    if (folderId === vault.rootFolderId) {
      throw new Error("Cannot delete the root folder");
    }

    const existing = await this.db.folders.get(folderId);
    if (!existing || existing.pubkey !== vault.pubkey) {
      throw new Error(`Folder not found: ${folderId}`);
    }

    // Permanently delete child folders and child files first
    const [childFolders, childFiles] = await Promise.all([
      this.db.folders.where("parentId").equals(folderId).toArray(),
      this.db.files.where("parentId").equals(folderId).toArray(),
    ]);

    for (const child of childFolders) {
      if (child.pubkey === vault.pubkey) {
        await this.permanentlyDeleteFolder(child.id);
      }
    }
    for (const file of childFiles) {
      if (file.pubkey === vault.pubkey) {
        await this.permanentlyDeleteFile(file.id, "all");
      }
    }

    await this.db.folders.delete(folderId);

    // Broadcast NIP-09 Kind 5 deletion for this folder's metadata event
    const targetEventIds = existing.eventId ? [existing.eventId] : [];
    const targetCoordinates = [
      `${NOSTRPC_EVENT_KIND}:${vault.pubkey}:${folderDTag(existing.id)}`,
    ];
    try {
      const deletionEvent = await signDeletionEvent(
        this.signer,
        targetEventIds,
        targetCoordinates,
        `NostrPC folder deletion: ${existing.name}`,
      );
      await this.relaySync.enqueueAndPublish(vault.pubkey, deletionEvent);
    } catch {
      // Local deletion already completed; relay deletion best-effort
    }
  }

  async permanentlyDeleteFile(
    fileId: string,
    mode: "all" | "metadata_only" = "all",
  ): Promise<OperationHandle<DeletionOperation>> {
    const vault = this.requireVault();
    const file = await this.db.files.get(fileId);
    if (!file || file.pubkey !== vault.pubkey) {
      throw new Error(`File not found: ${fileId}`);
    }

    const versions = await this.db.versions.where("fileId").equals(fileId).toArray();
    const targetEventIds: string[] = [];
    const targetCoordinates: string[] = [
      `${NOSTRPC_EVENT_KIND}:${vault.pubkey}:${fileDTag(file.id)}`,
    ];
    const targetBlobHashes = new Set<string>();

    if (file.eventId) targetEventIds.push(file.eventId);
    for (const v of versions) {
      if (v.eventId) targetEventIds.push(v.eventId);
      targetCoordinates.push(`${NOSTRPC_EVENT_KIND}:${vault.pubkey}:${versionDTag(v.id)}`);
      targetBlobHashes.add(v.blobSha256);
    }

    // Mark local versions deleted & remove file from active/trashed view
    await Promise.all(
      versions.map((v) => this.db.versions.update(v.id, { status: "deleted" })),
    );
    await this.db.files.delete(fileId);

    const writeRelays = await this.relaySync.getWriteRelays(vault.pubkey);
    const now = Date.now();
    const opId = crypto.randomUUID();

    const relayStatus: Record<string, RelayDeletionStatus> = {};
    for (const r of writeRelays) {
      relayStatus[r.url] = "PENDING";
    }

    const op: DeletionOperation = {
      opId,
      pubkey: vault.pubkey,
      fileId: file.id,
      fileName: file.name,
      mode,
      state: "DELETE_REQUESTED",
      targetEventIds,
      targetCoordinates,
      targetBlobHashes: mode === "all" ? Array.from(targetBlobHashes) : [],
      deletionEventId: null,
      relayStatus,
      blossomStatus: {},
      createdAt: now,
      updatedAt: now,
    };

    await this.db.deletion_queue.put(op);

    // 1. Publish NIP-09 Kind 5 deletion request
    const delEvent = await signDeletionEvent(
      this.signer,
      targetEventIds,
      targetCoordinates,
    );
    op.deletionEventId = delEvent.id;
    op.state = "SHADOW";

    const syncHandle = await this.relaySync.enqueueAndPublish(vault.pubkey, delEvent);
    for (const [url, entry] of Object.entries(syncHandle.result?.relayLedger ?? {})) {
      op.relayStatus[url] =
        entry.state === "ACKED"
          ? "ACKED"
          : entry.state === "REJECTED"
            ? "REJECTED"
            : "PENDING";
    }

    // 2. Request reference-counted Blossom blob deletion if mode === "all"
    if (mode === "all") {
      for (const hash of op.targetBlobHashes) {
        op.blossomStatus[hash] = await this.blossom.deleteBlobIfUnreferenced(
          vault.pubkey,
          this.signer,
          hash,
        );
      }
    }

    op.state = this.computeDeletionState(op);
    op.updatedAt = Date.now();
    await this.db.deletion_queue.put(op);

    return {
      opId,
      status: op.state === "FULLY_RESOLVED" ? "completed" : "partial",
      result: op,
    };
  }

  /**
   * Runs both independent Shadow Files monitors:
   * 1. Nostr relay REQ check (CONFIRMED_ABSENT vs STILL_AVAILABLE)
   * 2. Blossom HEAD check (CONFIRMED_404 vs STILL_AVAILABLE)
   */
  async monitorDeletion(opId: string): Promise<DeletionOperation> {
    this.requireVault();
    const op = await this.db.deletion_queue.get(opId);
    if (!op) throw new Error(`Deletion operation not found: ${opId}`);

    op.state = "MONITORING";

    // Monitor Nostr relays for target event presence
    const relayUrls = Object.keys(op.relayStatus);
    if (relayUrls.length > 0 && op.targetEventIds.length > 0) {
      // Check the primary file event ID (or first target event)
      const presence = await this.relaySync.checkEventPresence(
        relayUrls,
        op.targetEventIds[0],
      );
      for (const [url, status] of Object.entries(presence)) {
        if (status === "CONFIRMED_ABSENT") {
          op.relayStatus[url] = "CONFIRMED_ABSENT";
        } else if (status === "STILL_AVAILABLE") {
          op.relayStatus[url] = "STILL_AVAILABLE";
        }
      }
    }

    // Monitor Blossom servers via HEAD 404 for unreferenced blobs
    for (const [hash, serverMap] of Object.entries(op.blossomStatus)) {
      const checkUrls = Object.entries(serverMap)
        .filter(([, st]) => st !== "SKIPPED_REFERENCED")
        .map(([url]) => url);

      if (checkUrls.length > 0) {
        const verified = await this.blossom.verifyBlobDeleted(hash, checkUrls);
        for (const [url, st] of Object.entries(verified)) {
          op.blossomStatus[hash][url] = st;
        }
      }
    }

    op.state = this.computeDeletionState(op);
    op.updatedAt = Date.now();
    await this.db.deletion_queue.put(op);
    return op;
  }

  async retryDeletion(opId: string): Promise<OperationHandle<DeletionOperation>> {
    const vault = this.requireVault();
    const op = await this.db.deletion_queue.get(opId);
    if (!op) throw new Error(`Deletion operation not found: ${opId}`);

    const delEvent = await signDeletionEvent(
      this.signer,
      op.targetEventIds,
      op.targetCoordinates,
    );
    op.deletionEventId = delEvent.id;
    const syncHandle = await this.relaySync.enqueueAndPublish(vault.pubkey, delEvent);

    for (const [url, entry] of Object.entries(syncHandle.result?.relayLedger ?? {})) {
      if (op.relayStatus[url] !== "CONFIRMED_ABSENT") {
        op.relayStatus[url] =
          entry.state === "ACKED"
            ? "ACKED"
            : entry.state === "REJECTED"
              ? "REJECTED"
              : "PENDING";
      }
    }

    if (op.mode === "all") {
      for (const hash of op.targetBlobHashes) {
        const serverMap = op.blossomStatus[hash] ?? {};
        const retryServers = Object.entries(serverMap)
          .filter(([, st]) => st !== "CONFIRMED_404" && st !== "SKIPPED_REFERENCED")
          .map(([url]) => url);

        if (retryServers.length > 0) {
          const retried = await this.blossom.deleteBlobIfUnreferenced(
            vault.pubkey,
            this.signer,
            hash,
            retryServers,
          );
          op.blossomStatus[hash] = { ...serverMap, ...retried };
        }
      }
    }

    await this.db.deletion_queue.put(op);
    const monitored = await this.monitorDeletion(opId);

    return {
      opId,
      status: monitored.state === "FULLY_RESOLVED" ? "completed" : "partial",
      result: monitored,
    };
  }

  async archiveDeletion(opId: string): Promise<DeletionOperation> {
    this.requireVault();
    const op = await this.db.deletion_queue.get(opId);
    if (!op) throw new Error(`Deletion operation not found: ${opId}`);
    op.state = "ARCHIVED";
    op.updatedAt = Date.now();
    await this.db.deletion_queue.put(op);
    return op;
  }

  // -------------------------------------------------------------------------
  // Synchronization & Reconciliation
  // -------------------------------------------------------------------------

  async syncAll(): Promise<{ syncedEvents: number; newConflicts: number }> {
    const vault = this.requireVault();
    const now = Date.now();

    // 1. Flush outbound retries immediately on explicit sync
    await this.relaySync.processRetryQueue(vault.pubkey, now, true);
    await this.blossom.processUploadRetryQueue(vault.pubkey, this.signer, now, true);

    // 2. Fetch all NostrPC Kind 30078 events for this identity
    const fetched = await this.relaySync.fetchEvents(vault.pubkey, {
      authors: [vault.pubkey],
      kinds: [NOSTRPC_EVENT_KIND],
    });

    const decodedFolders: Array<{ payload: FolderPayload; event: VerifiedEvent }> = [];
    const decodedVersions: Array<{ payload: VersionPayload; event: VerifiedEvent }> = [];
    const decodedFiles: Array<{ payload: FilePayload; event: VerifiedEvent }> = [];

    for (const event of fetched.events) {
      try {
        const decoded = await decodeNostrPCEvent(event, vault.fmk);
        if (!decoded) continue;
        if (decoded.kind === "folder") decodedFolders.push(decoded);
        else if (decoded.kind === "version") decodedVersions.push(decoded);
        else if (decoded.kind === "file") decodedFiles.push(decoded);
      } catch {
        // Ignore undecryptable or foreign Kind 30078 records
      }
    }

    let newConflicts = 0;

    // 3. Apply immutable versions first (never overwrite existing)
    for (const { payload, event } of decodedVersions) {
      const existing = await this.db.versions.get(payload.id);
      if (!existing) {
        await this.db.versions.put({
          ...payload,
          pubkey: vault.pubkey,
          eventId: event.id,
          status: "active",
        });
      }
    }

    // 4. Apply folders with cycle detection
    const localFolders = await this.db.folders.where("pubkey").equals(vault.pubkey).toArray();
    const foldersById = new Map(localFolders.map((f) => [f.id, f]));

    // Deduplicate incoming folder events by folder.id (keep highest revision / updatedAt)
    const latestIncomingFolders = new Map<
      string,
      { payload: FolderPayload; event: VerifiedEvent }
    >();
    for (const item of decodedFolders) {
      const prev = latestIncomingFolders.get(item.payload.id);
      if (
        !prev ||
        item.payload.revision > prev.payload.revision ||
        (item.payload.revision === prev.payload.revision &&
          item.payload.updatedAt > prev.payload.updatedAt)
      ) {
        latestIncomingFolders.set(item.payload.id, item);
      }
    }

    for (const { payload, event } of latestIncomingFolders.values()) {
      const local = foldersById.get(payload.id);
      const remoteRecord: FolderRecord = {
        ...payload,
        pubkey: vault.pubkey,
        eventId: event.id,
      };

      if (!local) {
        foldersById.set(remoteRecord.id, remoteRecord);
        await this.db.folders.put(remoteRecord);
        continue;
      }

      if (
        remoteRecord.revision < local.revision ||
        (remoteRecord.revision === local.revision &&
          remoteRecord.updatedAt <= local.updatedAt)
      ) {
        continue;
      }

      // Check whether applying remote parentId would create a folder cycle
      if (
        remoteRecord.parentId !== local.parentId &&
        wouldCreateFolderCycle(remoteRecord.id, remoteRecord.parentId, foldersById)
      ) {
        // Break cycle by keeping local parentId (or rootFolderId) and logging a conflict
        const safeParentId =
          local.parentId !== remoteRecord.id ? local.parentId : vault.rootFolderId;
        const resolvedFolder: FolderRecord = {
          ...remoteRecord,
          parentId: safeParentId,
        };
        foldersById.set(resolvedFolder.id, resolvedFolder);
        await this.db.folders.put(resolvedFolder);

        await this.db.conflicts.put({
          id: crypto.randomUUID(),
          pubkey: vault.pubkey,
          entityType: "folder",
          entityId: remoteRecord.id,
          reason: "folder_cycle",
          localRef: local.parentId ?? "root",
          remoteRef: remoteRecord.parentId ?? "root",
          resolved: false,
          createdAt: Date.now(),
        });
        newConflicts += 1;
        continue;
      }

      foldersById.set(remoteRecord.id, remoteRecord);
      await this.db.folders.put(remoteRecord);
    }

    // 5. Apply files with version-divergence conflict detection
    const allVersions = await this.db.versions.where("pubkey").equals(vault.pubkey).toArray();
    const versionsById = new Map(allVersions.map((v) => [v.id, v]));
    const existingConflicts = await this.db.conflicts
      .where("pubkey")
      .equals(vault.pubkey)
      .toArray();

    // Sort incoming file events oldest-first so fast-forwards chain cleanly
    const sortedIncomingFiles = [...decodedFiles].sort(
      (a, b) =>
        a.payload.revision - b.payload.revision ||
        a.payload.updatedAt - b.payload.updatedAt,
    );

    for (const { payload, event } of sortedIncomingFiles) {
      const remoteRecord: FileRecord = {
        ...payload,
        pubkey: vault.pubkey,
        eventId: event.id,
      };
      const local = await this.db.files.get(payload.id);

      if (!local) {
        await this.db.files.put(remoteRecord);
        continue;
      }

      if (local.eventId === remoteRecord.eventId) {
        continue;
      }

      const evalResult = evaluateFileConflict(local, remoteRecord, versionsById);
      if (evalResult.outcome === "fast_forward") {
        await this.db.files.put(remoteRecord);
      } else if (evalResult.outcome === "diverged") {
        if (evalResult.winner === "remote") {
          await this.db.files.put(remoteRecord);
        }

        const alreadyRecorded = existingConflicts.some(
          (c) =>
            c.entityId === local.id &&
            c.reason === "version_divergence" &&
            ((c.localRef === local.currentVersionId &&
              c.remoteRef === remoteRecord.currentVersionId) ||
              (c.localRef === remoteRecord.currentVersionId &&
                c.remoteRef === local.currentVersionId)),
        );

        if (!alreadyRecorded) {
          const conflict: ConflictRecord = {
            id: crypto.randomUUID(),
            pubkey: vault.pubkey,
            entityType: "file",
            entityId: local.id,
            reason: "version_divergence",
            localRef: local.currentVersionId,
            remoteRef: remoteRecord.currentVersionId,
            resolved: false,
            createdAt: Date.now(),
          };
          await this.db.conflicts.put(conflict);
          existingConflicts.push(conflict);
          newConflicts += 1;
        }
      }
    }

    return {
      syncedEvents: decodedFolders.length + decodedVersions.length + decodedFiles.length,
      newConflicts,
    };
  }

  // -------------------------------------------------------------------------
  // Observability & Status Dashboards
  // -------------------------------------------------------------------------

  async getDeletionOperations(): Promise<DeletionOperation[]> {
    const { pubkey } = this.requireVault();
    const ops = await this.db.deletion_queue.where("pubkey").equals(pubkey).toArray();
    return ops.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getConflicts(): Promise<ConflictRecord[]> {
    const { pubkey } = this.requireVault();
    const all = await this.db.conflicts.where("pubkey").equals(pubkey).toArray();
    return all.filter((c) => !c.resolved).sort((a, b) => b.createdAt - a.createdAt);
  }

  async resolveConflict(conflictId: string): Promise<void> {
    this.requireVault();
    await this.db.conflicts.update(conflictId, { resolved: true });
  }

  async getRelayStatuses(): Promise<RelayRecord[]> {
    const { pubkey } = this.requireVault();
    return this.db.relays.where("pubkey").equals(pubkey).toArray();
  }

  async getBlossomStatuses(): Promise<BlossomServerRecord[]> {
    const { pubkey } = this.requireVault();
    return this.db.blossom_servers.where("pubkey").equals(pubkey).toArray();
  }

  async getSyncQueue(): Promise<SyncQueueItem[]> {
    const { pubkey } = this.requireVault();
    const items = await this.db.sync_queue.where("pubkey").equals(pubkey).toArray();
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async getUploadQueue(): Promise<UploadQueueItem[]> {
    const { pubkey } = this.requireVault();
    const items = await this.db.upload_queue.where("pubkey").equals(pubkey).toArray();
    return items.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  // -------------------------------------------------------------------------
  // Internal Helpers
  // -------------------------------------------------------------------------

  private async prepareBlobForVisibility(
    plaintext: Uint8Array,
    visibility: Visibility,
  ) {
    if (visibility === "public") {
      const hash = await sha256Hex(plaintext);
      return {
        uploadBytes: plaintext,
        blobSha256: hash,
        plaintextSha256: hash,
        encryption: { alg: "none" as const },
      };
    }

    const encrypted = await encryptBlobEnvelope(plaintext);
    return {
      uploadBytes: encrypted.ciphertext,
      blobSha256: encrypted.blobSha256,
      plaintextSha256: encrypted.plaintextSha256,
      encryption: encrypted.encryption,
    };
  }

  private async mutateFileMetadata(
    fileId: string,
    updater: (current: FileRecord) => FileRecord,
  ): Promise<OperationHandle<FileRecord>> {
    const vault = this.requireVault();
    const existing = await this.db.files.get(fileId);
    if (!existing || existing.pubkey !== vault.pubkey) {
      throw new Error(`File not found: ${fileId}`);
    }

    const next = updater(existing);
    const payload: FilePayload = {
      type: "file",
      id: next.id,
      name: next.name,
      parentId: next.parentId,
      currentVersionId: next.currentVersionId,
      mimeType: next.mimeType,
      size: next.size,
      visibility: next.visibility,
      tags: next.tags,
      status: next.status,
      revision: existing.revision + 1,
      parentVersionId: next.parentVersionId,
      createdAt: existing.createdAt,
      updatedAt: Date.now(),
      trashedAt: next.trashedAt,
    };

    const event = await signFileEvent(this.signer, vault.fmk, payload);
    const updated: FileRecord = {
      ...payload,
      pubkey: vault.pubkey,
      eventId: event.id,
    };
    await this.db.files.put(updated);

    const syncHandle = await this.relaySync.enqueueAndPublish(vault.pubkey, event);
    return {
      opId: syncHandle.opId,
      status: syncHandle.status,
      result: updated,
    };
  }

  private computeDeletionState(op: DeletionOperation): DeletionState {
    const relayStates = Object.values(op.relayStatus);
    const blossomStates: BlossomDeletionStatus[] = Object.values(op.blossomStatus).flatMap(
      (serverMap) => Object.values(serverMap),
    );

    const hasBlocked =
      relayStates.some((s) => s === "REJECTED") ||
      blossomStates.some((s) => s === "FAILED");

    const allRelaysDone =
      relayStates.length === 0 ||
      relayStates.every((s) => s === "CONFIRMED_ABSENT");

    const allBlossomDone =
      blossomStates.length === 0 ||
      blossomStates.every((s) => s === "CONFIRMED_404" || s === "SKIPPED_REFERENCED");

    if (allRelaysDone && allBlossomDone) {
      return "FULLY_RESOLVED";
    }

    const someProgress =
      relayStates.some((s) => s === "ACKED" || s === "CONFIRMED_ABSENT") ||
      blossomStates.some(
        (s) => s === "DELETED" || s === "CONFIRMED_404" || s === "SKIPPED_REFERENCED",
      );

    if (hasBlocked && !someProgress) {
      return "BLOCKED";
    }

    return someProgress ? "PARTIALLY_RESOLVED" : "SHADOW";
  }
}
