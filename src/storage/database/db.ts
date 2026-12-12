import Dexie, { type EntityTable } from "dexie";
import type {
  BlobRecord,
  BlossomServerRecord,
  ConflictRecord,
  DeletionOperation,
  FileRecord,
  FolderRecord,
  IdentityRecord,
  RelayRecord,
  SettingRecord,
  SyncQueueItem,
  UploadQueueItem,
  VersionRecord,
} from "../../core/types";

/**
 * Local-first IndexedDB database for NostrPC (Spec v0.3, Section 5).
 */
export class NostrPCDatabase extends Dexie {
  identities!: EntityTable<IdentityRecord, "pubkey">;
  folders!: EntityTable<FolderRecord, "id">;
  files!: EntityTable<FileRecord, "id">;
  versions!: EntityTable<VersionRecord, "id">;
  blobs!: EntityTable<BlobRecord, "sha256">;
  relays!: EntityTable<RelayRecord, "url">;
  blossom_servers!: EntityTable<BlossomServerRecord, "url">;
  sync_queue!: EntityTable<SyncQueueItem, "opId">;
  upload_queue!: EntityTable<UploadQueueItem, "opId">;
  deletion_queue!: EntityTable<DeletionOperation, "opId">;
  conflicts!: EntityTable<ConflictRecord, "id">;
  settings!: EntityTable<SettingRecord, "key">;

  constructor(name = "nostrpc_v1") {
    super(name);

    this.version(1).stores({
      identities: "pubkey, lastActiveAt",
      folders: "id, pubkey, parentId, status, updatedAt",
      files: "id, pubkey, parentId, status, updatedAt, *tags",
      versions: "id, pubkey, fileId, blobSha256, revision, createdAt",
      blobs: "sha256, cachedAt",
      relays: "url, pubkey, enabled, status",
      blossom_servers: "url, pubkey, enabled, status",
      sync_queue: "opId, pubkey, status, nextRetryAt, eventId",
      upload_queue: "opId, pubkey, status, sha256, nextRetryAt",
      deletion_queue: "opId, pubkey, fileId, state, updatedAt",
      conflicts: "id, pubkey, entityId, entityType, resolved",
      settings: "key",
    });
  }
}

export function createDatabase(name?: string): NostrPCDatabase {
  return new NostrPCDatabase(name);
}

export const db = new NostrPCDatabase();
