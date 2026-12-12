# NostrPC Technical Implementation Specification

**Version:** 0.3  
**Status:** Draft — Ready for Alpha 0.1 Implementation  
**Scope:** Open Nostr Filesystem Protocol, Envelope Encryption, Multi-Relay Sync, Blossom Replication, Local-First IndexedDB Schema, Shadow Files Deletion Engine, and Core API.

---

## 1. Overview & Architectural Principles

NostrPC is a browser-based, local-first personal computing environment backed by **Nostr** (identity, metadata, synchronization) and **Blossom** (content-addressed blob storage).

### Core Layers

```
┌──────────────────────────────────────────────────────────┐
│  UI Shell (Alpha 0.1: Standalone Explorer → Later: OS)   │
├──────────────────────────────────────────────────────────┤
│  Application Layer (Explorer, Notes, Gallery, Settings)  │
├──────────────────────────────────────────────────────────┤
│  NostrPC Core Engine (Filesystem, Crypto, Sync, Queue)   │
├─────────────────────────┬────────────────────────────────┤
│  Nostr Adapter          │  Blossom Adapter               │
│  (NIP-07, Multi-Relay)  │  (BUD-02, BUD-03, Multi-Host)  │
├─────────────────────────┴────────────────────────────────┤
│  Local Persistence (IndexedDB via Dexie + Blob Cache)    │
└──────────────────────────────────────────────────────────┘
```

### Non-Negotiable Invariants

1. **Applications never talk to relays or Blossom directly.** All reads and writes go through the `NostrPCFS` Core API.
2. **Never overwrite file content.** Every edit creates a new immutable version record and a new content-addressed blob.
3. **Never assume relay parity.** Every relay is tracked independently in a per-relay ledger.
4. **Never trust a Blossom upload or download without SHA-256 verification.**
5. **Never delete a Blossom blob while any active file, trashed file, or retained version still references its hash.**
6. **Never encrypt large files directly with NIP-44.** Use per-version AES-256-GCM envelope encryption.
7. **Every pending operation survives a browser restart.** All mutations are written to IndexedDB queues before network I/O begins.
8. **Protocol portability.** Any compatible client can reconstruct the entire filesystem solely from Nostr relays and Blossom servers using the user's Nostr identity.

---

## 2. Cryptography & Privacy Architecture

### 2.1 Identity & Signing

- **Alpha 0.1:** NIP-07 browser extensions (`window.nostr.getPublicKey`, `signEvent`, `nip44.encrypt`, `nip44.decrypt`).
- **Later:** NIP-46 remote signers (Nostr Connect / Bunker).
- Raw `nsec` private keys are never stored in browser storage by default.

### 2.2 Solving the NIP-07 Decrypt Storm: Filesystem Master Key (FMK)

Calling `window.nostr.nip44.decrypt()` for hundreds of individual folder and file events causes severe UX friction, signer rate-limiting, and prompt spam.

Instead, NostrPC uses a **two-tier key hierarchy**:

1. **Filesystem Master Key (FMK):**
   - A randomly generated 256-bit symmetric key (`AES-256-GCM`) created when a user initializes their NostrPC vault.
   - Encrypted **once** using NIP-44 to the user's own `pubkey` (`nip44.encrypt(pubkey, base64(FMK))`) and stored in the root Vault event (`nostrpc:vault:v1`).
   - On login, NostrPC makes **one** NIP-07 `nip44.decrypt` call to unwrap the FMK into memory (`CryptoKey`, non-extractable after import where possible).
   - All private folder records, private file records, and private version records are encrypted/decrypted locally via the Web Crypto API at native speed using the FMK.

2. **Per-Version Content Encryption Key (CEK) — Envelope Encryption:**
   - Because NIP-44 has a ~64 KB plaintext limit, file bytes are **never** encrypted directly with NIP-44.
   - For every `private` or `shared` file version:
     1. Compute `plaintextSha256 = SHA-256(plaintextBytes)`.
     2. Generate a fresh random 256-bit `CEK` and 96-bit `IV`.
     3. Encrypt `plaintextBytes` with `AES-256-GCM(CEK, IV)` → `ciphertextBytes`.
     4. Compute `blobSha256 = SHA-256(ciphertextBytes)`.
     5. Upload `ciphertextBytes` to Blossom servers (Blossom indexes by `blobSha256`).
     6. Store `{ alg: "AES-256-GCM", key: base64(CEK), iv: base64(IV) }` inside the version metadata event (encrypted with the FMK for `private` files).

### 2.3 Visibility Modes

| Mode | Blob on Blossom | Metadata Event Content | Sharing Mechanism |
| :--- | :--- | :--- | :--- |
| `private` | Encrypted with per-version `CEK` | Encrypted with `FMK` (`AES-256-GCM`) | Owner only |
| `shared` | Encrypted with per-version `CEK` | Encrypted with a shared `FolderKey`/`FileKey` | `CEK` / `FileKey` wrapped via NIP-44 for each recipient `pubkey` in a share grant event |
| `public` | Plaintext bytes | Plaintext JSON | Publicly readable by anyone |

> **Note on Deduplication vs. Privacy:** Encrypting blobs with a fresh random `CEK` + `IV` intentionally produces distinct `blobSha256` hashes even for identical files. This prevents confirmation/fingerprinting attacks on public Blossom servers. Reference counting still applies when a file is copied or restored without re-encrypting.

### 2.4 Metadata Privacy

- Private events keep public Nostr tags minimal: only `["d", "<namespace>:<uuid>"]` and `["t", "nostrpc"]` (or an opaque app tag).
- Filenames, folder names, MIME types, sizes, parent folder IDs, and Blossom URLs live **inside** the encrypted `content` payload for private records.
- For maximum privacy, users are encouraged to configure at least one NIP-42 authenticated private relay alongside public relays.

---

## 3. Nostr Event Schemas (Protocol v0.3)

### 3.1 Event Kind Strategy

All NostrPC filesystem records use **NIP-78 (`Kind 30078`)** addressable application-specific events, **not** NIP-94 (`Kind 1063`), to avoid polluting social media feeds and triggering relay spam filters with private/internal file versions.

| Record Type | Kind | `d` Tag Format | Mutability |
| :--- | :--- | :--- | :--- |
| Root Vault Config | `30078` | `nostrpc:vault:v1` | Replaceable |
| Folder Record | `30078` | `nostrpc:folder:<folder-uuid>` | Replaceable |
| File Record (Current Pointer) | `30078` | `nostrpc:file:<file-uuid>` | Replaceable |
| Version Record | `30078` | `nostrpc:version:<version-uuid>` | Immutable (unique `d` per version) |
| Deletion Request | `5` | *(NIP-09)* | Immutable |
| Blossom Server List | `10063` | *(BUD-03 standard)* | Replaceable |
| Relay List | `10002` | *(NIP-65 standard)* | Replaceable |

Using `Kind 30078` with a unique `version-uuid` for versions guarantees:
- Relays do not overwrite older versions when a new version is published.
- NIP-09 deletion requests can target versions cleanly via both `e` and `a` tags.
- A single subscription filter `{ authors: [pubkey], kinds: [30078] }` can bootstrap the entire filesystem.

### 3.2 Encrypted Envelope Format (`content` field)

For `private` records encrypted with the FMK, the event's `content` string is a compact JSON envelope:

```json
{
  "v": 1,
  "enc": "fmk-aes-256-gcm",
  "iv": "<base64-12-bytes>",
  "ct": "<base64-ciphertext-with-tag>"
}
```

For `public` records, `content` is plaintext JSON with `"enc": "none"`:

```json
{
  "v": 1,
  "enc": "none",
  "data": { ... }
}
```

### 3.3 Root Vault Event (`nostrpc:vault:v1`)

The `content` of the vault event is encrypted with **NIP-44** to the owner's own `pubkey`:

```typescript
interface VaultPayload {
  schemaVersion: 1;
  fmk: string;            // Base64-encoded 32-byte AES-256-GCM master key
  rootFolderId: string;   // UUID of the root "NostrPC/" folder
  createdAt: number;      // Unix timestamp (ms)
  defaultReplication: number; // e.g., 3
}
```

### 3.4 Folder Record (`nostrpc:folder:<folder-uuid>`)

```typescript
interface FolderPayload {
  type: "folder";
  id: string;             // UUIDv4 (matches d-tag)
  name: string;           // e.g., "Documents"
  parentId: string | null; // null only for root folder
  visibility: "private" | "shared" | "public";
  status: "active" | "trashed";
  revision: number;       // Monotonic integer for conflict detection
  parentEventId: string | null; // Event ID of previous folder state
  createdAt: number;
  updatedAt: number;
  trashedAt?: number;
}
```

### 3.5 File Record (`nostrpc:file:<file-uuid>`)

```typescript
interface FilePayload {
  type: "file";
  id: string;             // Permanent UUIDv4 (survives rename/move/edit)
  name: string;           // e.g., "notes.md"
  parentId: string;       // Parent folder UUID
  currentVersionId: string; // UUID of active VersionPayload
  mimeType: string;
  size: number;           // Plaintext byte size
  visibility: "private" | "shared" | "public";
  tags: string[];         // Virtual folder tags
  status: "active" | "trashed";
  revision: number;       // Monotonic integer
  parentVersionId: string | null; // Previous currentVersionId for conflict detection
  createdAt: number;
  updatedAt: number;
  trashedAt?: number;
}
```

### 3.6 Immutable Version Record (`nostrpc:version:<version-uuid>`)

```typescript
interface VersionPayload {
  type: "version";
  id: string;             // Unique version UUIDv4
  fileId: string;         // Logical file UUID
  parentVersionId: string | null; // Prior version UUID (null for v1)
  revision: number;       // 1, 2, 3...
  blobSha256: string;     // SHA-256 of bytes stored on Blossom (ciphertext if private)
  plaintextSha256: string; // SHA-256 of original unencrypted bytes
  plaintextSize: number;
  blobSize: number;
  mimeType: string;
  encryption: {
    alg: "none" | "AES-256-GCM";
    key?: string;         // Base64 32-byte CEK (omitted if alg === "none")
    iv?: string;          // Base64 12-byte IV (omitted if alg === "none")
  };
  blossomServers: string[]; // Known server base URLs holding this blob
  createdAt: number;
}
```

---

## 4. Blossom Storage & Replication Protocol

NostrPC implements **BUD-01** (retrieval), **BUD-02** (upload/delete with `Kind 24242` auth), and **BUD-03** (`Kind 10063` server list).

### 4.1 Upload Sequence

1. Read file bytes locally.
2. If `visibility !== "public"`, encrypt locally with a fresh `CEK` + `IV` (`AES-256-GCM`).
3. Compute `blobSha256` via `crypto.subtle.digest("SHA-256", uploadBytes)`.
4. Persist local blob cache + create `upload_queue` entry in IndexedDB (status: `PENDING`).
5. Sign a Blossom `Kind 24242` upload authorization event (`t: "upload"`, `x: blobSha256`, `expiration: now + 300`).
6. Fan out `PUT <server>/upload` with `Authorization: Nostr <base64-event>` to all target Blossom servers in parallel.
7. For each server response:
   - Verify returned `sha256 === blobSha256`.
   - Record server status (`VERIFIED` | `FAILED`) in the local `blobs` storage ledger.
8. Once **at least 1** server verifies the upload (or configured quorum), publish the immutable Version event and updated File event to Nostr relays, while remaining failed server uploads stay queued for background retry.

### 4.2 Download Sequence

1. Check local IndexedDB blob cache first; verify `SHA-256(cachedBytes) === blobSha256`.
2. If not cached, iterate through verified servers in `version.blossomServers` (falling back to the user's BUD-03 server list):
   - `GET <server>/<blobSha256>`
   - Verify `SHA-256(downloadedBytes) === blobSha256`. If mismatch, discard and try next server.
3. Cache verified bytes in IndexedDB.
4. If `encryption.alg === "AES-256-GCM"`, decrypt locally with `CEK` + `IV` and verify `plaintextSha256`.

### 4.3 Reference Counting Before Deletion

Before issuing a BUD-02 `DELETE <server>/<blobSha256>`:
- Query IndexedDB `versions` where `blobSha256 === targetHash` and `status !== "deleted"`.
- If reference count > 0, **do not** send a Blossom delete request; mark the blob deletion step as `SKIPPED_REFERENCED`.

---

## 5. Local-First Persistence (IndexedDB / Dexie Schema)

Database name: `nostrpc_v1`

| Table | Primary Key | Indexes | Purpose |
| :--- | :--- | :--- | :--- |
| `identities` | `pubkey` | `lastActiveAt` | Known user accounts & vault metadata |
| `folders` | `id` | `pubkey, parentId, status, updatedAt` | Materialized folder tree |
| `files` | `id` | `pubkey, parentId, status, updatedAt, *tags` | Materialized active/trashed files |
| `versions` | `id` | `pubkey, fileId, blobSha256, revision, createdAt` | Immutable version history |
| `blobs` | `sha256` | `cachedAt` | Storage ledger (`servers: Record<url, BlobServerState>`) & optional cached `ArrayBuffer` |
| `relays` | `url` | `pubkey, enabled, status` | Configured relays & health metrics |
| `blossom_servers` | `url` | `pubkey, enabled, status` | Configured Blossom hosts (synced with BUD-03) |
| `sync_queue` | `opId` | `pubkey, status, nextRetryAt, eventId` | Outbound Nostr event queue & per-relay ack ledger |
| `upload_queue` | `opId` | `pubkey, status, sha256, nextRetryAt` | Outbound Blossom upload/replication queue |
| `deletion_queue` | `opId` | `pubkey, fileId, state, updatedAt` | Shadow Files deletion operations & dual monitors |
| `conflicts` | `id` | `pubkey, entityId, entityType, resolved` | Unresolved file/folder conflicts |
| `settings` | `key` | *(none)* | Desktop preferences, retention defaults, theme |

---

## 6. Synchronization & Conflict Resolution

### 6.1 Equal Multi-Relay Sync Engine

- Every outbound event is written to `sync_queue` with a per-relay ledger:
  ```typescript
  type RelayAckState = "PENDING" | "ACKED" | "REJECTED" | "TIMEOUT" | "OFFLINE";
  ```
- Events are published to all enabled relays concurrently.
- Failed relays are retried with exponential backoff (`5s → 15s → 60s → 5m`).
- Inbound sync subscribes to `{ authors: [pubkey], kinds: [30078, 5, 10063, 10002] }` across all relays, deduplicating by `event.id`.

### 6.2 File Version Conflict Detection

When an incoming File event (`E_in`) arrives for an existing local File (`F_local`):
1. If `E_in.currentVersionId === F_local.currentVersionId` and `E_in.revision === F_local.revision`: no-op.
2. If `E_in.parentVersionId === F_local.currentVersionId`: clean fast-forward → update `F_local`.
3. If `E_in.parentVersionId !== F_local.currentVersionId` and `F_local.currentVersionId` is not an ancestor of `E_in.currentVersionId` (true divergence from concurrent offline edits):
   - **Preserve both versions** in `versions`.
   - Keep the deterministically winning pointer (higher `revision`, tie-break by lexicographically larger `event.id`) as `currentVersionId`.
   - Insert a `ConflictRecord` into `conflicts` referencing both `localVersionId` and `remoteVersionId` so the user can inspect, restore, or save as a copy.

### 6.3 Folder Move Cycle Prevention

If Device A moves Folder X into Folder Y while Device B moves Folder Y into Folder X offline:
- Before applying any folder `parentId` update, walk ancestors up to `rootFolderId`.
- If a cycle is detected, deterministically keep the move with the newer `updatedAt` (tie-break by `event.id`), re-parent the losing folder to `rootFolderId` (or its previous valid parent), and record a `ConflictRecord` notifying the user.

---

## 7. Shadow Files & Deletion State Machine

Deleting a file permanently is a long-running, observable workflow across two independent networks.

### Lifecycle States

```
ACTIVE
  │ (user clicks Delete)
  ▼
TRASHED  ◄─── (user can Restore at any time; no network deletion yet)
  │ (user clicks Permanently Delete)
  ▼
DELETE_REQUESTED
  │ (Kind 5 + BUD-02 DELETE enqueued)
  ▼
SHADOW
  │ (monitors polling relays & Blossom servers)
  ▼
MONITORING
  ├── PARTIALLY_RESOLVED  (some relays/servers confirmed, others pending)
  ├── BLOCKED             (relay rejected Kind 5 or server returned 403/5xx)
  └── FULLY_RESOLVED      (all monitored relays & Blossom servers confirmed)
        │
        ▼
      ARCHIVED
```

### Dual Monitors

1. **Nostr Relay Deletion Monitor** (per relay, per target event):
   - Sends `Kind 5` referencing `e` (event IDs) and `a` (`30078:<pubkey>:<d-tag>`).
   - Tracks `OK` acknowledgment separately from verification.
   - Runs a verification `REQ` query after a short delay to confirm the relay no longer returns the deleted event (`STILL_AVAILABLE` vs `CONFIRMED_ABSENT`).
2. **Blossom Blob Deletion Monitor** (per server, per unreferenced `blobSha256`):
   - Sends BUD-02 `DELETE <server>/<sha256>` with `Kind 24242` (`t: "delete"`, `x: sha256`).
   - Verifies with `HEAD <server>/<sha256>` returning `404 Not Found`.

---

## 8. Core Filesystem API (`NostrPCFS`)

All UI components and future apps interact exclusively through this service. Mutations return an `OperationHandle` so the UI can display live progress and resume after reload.

```typescript
export interface OperationHandle<T = void> {
  opId: string;
  status: "queued" | "running" | "partial" | "completed" | "failed";
  result?: T;
  error?: string;
}

export interface NostrPCFS {
  // Identity & Vault
  unlockVault(): Promise<VaultState>;
  lockVault(): void;

  // Folders
  listFolder(folderId: string): Promise<{ folders: FolderRecord[]; files: FileRecord[] }>;
  createFolder(parentId: string, name: string, visibility?: Visibility): Promise<OperationHandle<FolderRecord>>;
  renameFolder(folderId: string, newName: string): Promise<OperationHandle<FolderRecord>>;
  moveFolder(folderId: string, newParentId: string): Promise<OperationHandle<FolderRecord>>;

  // Files & Versioning
  createFile(parentId: string, file: File, options: CreateFileOptions): Promise<OperationHandle<FileRecord>>;
  updateFile(fileId: string, content: Blob | File): Promise<OperationHandle<VersionRecord>>;
  downloadFile(fileId: string, versionId?: string): Promise<Blob>;
  renameFile(fileId: string, newName: string): Promise<OperationHandle<FileRecord>>;
  moveFile(fileId: string, newParentId: string): Promise<OperationHandle<FileRecord>>;
  getVersions(fileId: string): Promise<VersionRecord[]>;
  restoreVersion(fileId: string, versionId: string): Promise<OperationHandle<FileRecord>>;

  // Trash & Shadow Files
  trashFile(fileId: string): Promise<OperationHandle<FileRecord>>;
  restoreFromTrash(fileId: string): Promise<OperationHandle<FileRecord>>;
  permanentlyDeleteFile(fileId: string, mode: "all" | "metadata_only"): Promise<OperationHandle<DeletionOperation>>;
  getDeletionOperations(): Promise<DeletionOperation[]>;
  retryDeletion(opId: string): Promise<OperationHandle<DeletionOperation>>;

  // Sync & Storage Observability
  syncAll(): Promise<void>;
  getRelayStatuses(): Promise<RelayStatus[]>;
  getBlossomStatuses(): Promise<BlossomServerStatus[]>;
  getConflicts(): Promise<ConflictRecord[]>;
}
```

---

## 9. Alpha 0.1 Build Plan (Engine-First)

To validate the hardest distributed-systems pieces before investing in a full desktop window manager:

1. **Stage 1 — Project Scaffold & Core Crypto + DB:**
   - Vite + React + TypeScript + Tailwind CSS + Dexie + Zustand + `nostr-tools`.
   - Implement NIP-07 signer adapter (plus an optional ephemeral dev/test signer for automated tests), FMK vault bootstrap, AES-256-GCM envelope encryption, and Dexie schema.
2. **Stage 2 — Multi-Relay Sync & Blossom Replication:**
   - Implement the equal multi-relay sync queue with per-relay ack ledger.
   - Implement BUD-02 upload/download/delete + SHA-256 verification + multi-server replication queue.
3. **Stage 3 — Filesystem Engine & Shadow Files:**
   - Implement `NostrPCFS` (folders, files, immutable versions, conflict detection, folder-cycle protection, reference-counted deletion, Shadow Files monitors).
   - Unit tests covering crypto round-trips, conflict resolution, cycle detection, and ref-counted deletion.
4. **Stage 4 — Alpha 0.1 File Explorer UI:**
   - Clean, responsive File Explorer with NIP-07 login, folder navigation, drag-and-drop upload with privacy selector, version history drawer, Relay & Blossom status dashboard, and Shadow Files monitor.
   - Once Alpha 0.1 is rock-solid across two browsers, mount the Explorer inside the Windows-inspired Desktop Shell (Taskbar, Start Menu, Window Manager).
