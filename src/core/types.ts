/**
 * Core domain and protocol types for NostrPC (Spec v0.3).
 */

export type Visibility = "private" | "shared" | "public";
export type EntityStatus = "active" | "trashed" | "deleted";

// ---------------------------------------------------------------------------
// Nostr Event Kinds & Tag Namespaces
// ---------------------------------------------------------------------------

export const NOSTRPC_EVENT_KIND = 30078 as const;
export const NOSTR_DELETION_KIND = 5 as const;
export const BLOSSOM_SERVER_LIST_KIND = 10063 as const; // BUD-03
export const RELAY_LIST_KIND = 10002 as const; // NIP-65
export const BLOSSOM_AUTH_KIND = 24242 as const; // BUD-02

export const NOSTRPC_TAG_PREFIX = "nostrpc";
export const VAULT_D_TAG = `${NOSTRPC_TAG_PREFIX}:vault:v1`;

export function folderDTag(folderId: string): string {
  return `${NOSTRPC_TAG_PREFIX}:folder:${folderId}`;
}

export function fileDTag(fileId: string): string {
  return `${NOSTRPC_TAG_PREFIX}:file:${fileId}`;
}

export function versionDTag(versionId: string): string {
  return `${NOSTRPC_TAG_PREFIX}:version:${versionId}`;
}

// ---------------------------------------------------------------------------
// Encrypted Event Content Envelopes
// ---------------------------------------------------------------------------

export interface EncryptedContentEnvelope {
  v: 1;
  enc: "fmk-aes-256-gcm";
  iv: string; // Base64 12-byte IV
  ct: string; // Base64 AES-256-GCM ciphertext + auth tag
}

export interface PlaintextContentEnvelope<T = unknown> {
  v: 1;
  enc: "none";
  data: T;
}

export type ContentEnvelope<T = unknown> =
  | EncryptedContentEnvelope
  | PlaintextContentEnvelope<T>;

// ---------------------------------------------------------------------------
// Protocol Payloads (serialized into Nostr events)
// ---------------------------------------------------------------------------

export interface VaultPayload {
  schemaVersion: 1;
  fmk: string; // Base64-encoded 32-byte AES-256-GCM master key
  rootFolderId: string;
  createdAt: number;
  defaultReplication: number;
}

export interface FolderPayload {
  type: "folder";
  id: string;
  name: string;
  parentId: string | null;
  visibility: Visibility;
  status: "active" | "trashed";
  revision: number;
  parentEventId: string | null;
  createdAt: number;
  updatedAt: number;
  trashedAt?: number;
}

export interface FilePayload {
  type: "file";
  id: string;
  name: string;
  parentId: string;
  currentVersionId: string;
  mimeType: string;
  size: number;
  visibility: Visibility;
  tags: string[];
  status: "active" | "trashed";
  revision: number;
  parentVersionId: string | null;
  createdAt: number;
  updatedAt: number;
  trashedAt?: number;
}

export interface BlobEncryptionInfo {
  alg: "none" | "AES-256-GCM";
  key?: string; // Base64 32-byte CEK
  iv?: string; // Base64 12-byte IV
}

export interface VersionPayload {
  type: "version";
  id: string;
  fileId: string;
  parentVersionId: string | null;
  revision: number;
  blobSha256: string;
  plaintextSha256: string;
  plaintextSize: number;
  blobSize: number;
  mimeType: string;
  encryption: BlobEncryptionInfo;
  blossomServers: string[];
  createdAt: number;
}

// ---------------------------------------------------------------------------
// Local IndexedDB Records (materialized state)
// ---------------------------------------------------------------------------

export interface IdentityRecord {
  pubkey: string;
  rootFolderId: string;
  vaultEventId: string | null;
  defaultReplication: number;
  lastActiveAt: number;
}

export interface FolderRecord extends FolderPayload {
  pubkey: string;
  eventId: string | null;
}

export interface FileRecord extends FilePayload {
  pubkey: string;
  eventId: string | null;
}

export interface VersionRecord extends VersionPayload {
  pubkey: string;
  eventId: string | null;
  status: "active" | "deleted";
}

export type BlobServerStatus = "PENDING" | "VERIFIED" | "FAILED" | "DELETED";

export interface BlobServerLedgerEntry {
  status: BlobServerStatus;
  updatedAt: number;
  error?: string;
}

export interface BlobRecord {
  sha256: string;
  size: number;
  servers: Record<string, BlobServerLedgerEntry>;
  cachedData?: ArrayBuffer;
  cachedAt?: number;
}

export type RelayConnectionStatus = "connected" | "connecting" | "delayed" | "offline";

export interface RelayRecord {
  url: string;
  pubkey: string;
  enabled: boolean;
  read: boolean;
  write: boolean;
  status: RelayConnectionStatus;
  lastSeenAt?: number;
  lastError?: string;
}

export interface BlossomServerRecord {
  url: string;
  pubkey: string;
  enabled: boolean;
  status: "online" | "degraded" | "offline" | "unknown";
  lastCheckedAt?: number;
  lastError?: string;
}

export type RelayAckState = "PENDING" | "ACKED" | "REJECTED" | "TIMEOUT" | "OFFLINE";

export interface SyncQueueItem {
  opId: string;
  pubkey: string;
  eventId: string;
  eventJson: string; // Serialized signed Nostr event
  status: "queued" | "running" | "partial" | "completed" | "failed";
  relayLedger: Record<string, { state: RelayAckState; message?: string; updatedAt: number }>;
  attempts: number;
  nextRetryAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface UploadQueueItem {
  opId: string;
  pubkey: string;
  sha256: string;
  fileId: string;
  versionId: string;
  targetServers: string[];
  serverLedger: Record<string, BlobServerLedgerEntry>;
  status: "queued" | "running" | "partial" | "completed" | "failed";
  attempts: number;
  nextRetryAt: number;
  createdAt: number;
  updatedAt: number;
}

export type DeletionState =
  | "DELETE_REQUESTED"
  | "SHADOW"
  | "MONITORING"
  | "PARTIALLY_RESOLVED"
  | "BLOCKED"
  | "FULLY_RESOLVED"
  | "ARCHIVED";

export type RelayDeletionStatus =
  | "PENDING"
  | "ACKED"
  | "CONFIRMED_ABSENT"
  | "STILL_AVAILABLE"
  | "REJECTED";

export type BlossomDeletionStatus =
  | "PENDING"
  | "DELETED"
  | "CONFIRMED_404"
  | "STILL_AVAILABLE"
  | "SKIPPED_REFERENCED"
  | "FAILED";

export interface DeletionOperation {
  opId: string;
  pubkey: string;
  fileId: string;
  fileName: string;
  mode: "all" | "metadata_only";
  state: DeletionState;
  targetEventIds: string[];
  targetCoordinates: string[];
  targetBlobHashes: string[];
  deletionEventId: string | null;
  relayStatus: Record<string, RelayDeletionStatus>;
  blossomStatus: Record<string, Record<string, BlossomDeletionStatus>>; // hash -> serverUrl -> status
  createdAt: number;
  updatedAt: number;
}

export interface ConflictRecord {
  id: string;
  pubkey: string;
  entityType: "file" | "folder";
  entityId: string;
  reason: "version_divergence" | "folder_cycle";
  localRef: string;
  remoteRef: string;
  resolved: boolean;
  createdAt: number;
}

export interface SettingRecord {
  key: string;
  value: unknown;
}

// ---------------------------------------------------------------------------
// Core Operation Handle
// ---------------------------------------------------------------------------

export interface OperationHandle<T = void> {
  opId: string;
  status: "queued" | "running" | "partial" | "completed" | "failed";
  result?: T;
  error?: string;
}
