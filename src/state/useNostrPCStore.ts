import { create } from "zustand";
import { bytesToHex, hexToBytes } from "../core/crypto";
import {
  DEFAULT_BLOSSOM_SERVERS,
  DEFAULT_RELAYS,
  NostrPCFS,
} from "../core/filesystem";
import type { UnlockedVault } from "../core/identity/vault";
import {
  BLOSSOM_SERVER_LIST_KIND,
  NOSTR_DELETION_KIND,
  RELAY_LIST_KIND,
  type BlossomServerRecord,
  type ConflictRecord,
  type DeletionOperation,
  type FileRecord,
  type FolderRecord,
  type RelayDeletionStatus,
  type RelayRecord,
  type VersionRecord,
  type Visibility,
} from "../core/types";
import { db } from "../storage/database/db";
import {
  clearSavedNip46Session,
  loadSavedNip46Session,
  LocalKeySigner,
  Nip07Signer,
  Nip46Signer,
  type NostrConnectSession,
  type NostrSigner,
} from "../nostr/signer";
import { createZipArchive, type ZipEntry } from "../core/export/zip";
import {
  NostrToolsRelayTransport,
  parseRelayListEvent,
  RelaySyncEngine,
} from "../nostr/relays";
import {
  BlossomClient,
  BlossomReplicationManager,
  parseBlossomServerListEvent,
  type BlobDescriptor,
} from "../blossom";
import {
  extractMediaItems,
  extractNotesFromEvents,
  extractRepostsFromEvents,
  KIND_CONTACTS,
  KIND_FILE_METADATA,
  KIND_GENERIC_REPOST,
  KIND_LONG_FORM,
  KIND_PICTURE,
  KIND_REPOST,
  KIND_TEXT_NOTE,
  KIND_VIDEO_HORIZONTAL,
  KIND_VIDEO_VERTICAL,
  parseLegacyKind3Relays,
  type NostrMediaItem,
  type NostrNoteItem,
  type NostrRepostItem,
} from "../nostr/social/feed";
import {
  fetchContactsAndProfiles,
  resolvePubkeyInput,
  type ContactProfile,
} from "../nostr/social/contacts";
import {
  createDocChatEvent,
  createShareGrantEvent,
  decodeDocChatEvent,
  decodeShareGrantEvent,
  DOC_CHAT_TAG_PREFIX,
  SHARE_TAG,
  type DocChatMessage,
  type SharedFileItem,
  type ShareGrantPayload,
} from "../core/sharing/sharing";
import {
  createGroupChatEvent,
  createGroupDocRevisionEvent,
  createGroupInviteEvent,
  decodeGroupChatEvent,
  decodeGroupDocRevisionEvent,
  decodeGroupInviteEvent,
  generateGroupKeyBase64,
  GROUP_CHAT_TAG_PREFIX,
  GROUP_DOC_TAG_PREFIX,
  GROUP_INVITE_TAG,
  type GroupChatMessage,
  type GroupDocItem,
  type GroupDocRevision,
  type GroupInvitePayload,
} from "../core/sharing/groupDocs";
import {
  base64ToBytes,
  bytesToBase64,
  decryptBlobEnvelope,
  encryptBlobEnvelope,
  sha256Hex,
} from "../core/crypto";
import { NOSTRPC_EVENT_KIND } from "../core/types";
import { generateSecretKey } from "nostr-tools";

export type ActiveView =
  | "explorer"
  | "public_drive"
  | "shared"
  | "notes"
  | "replies"
  | "reposts"
  | "media"
  | "trash"
  | "shadow"
  | "network"
  | "conflicts";

const DEMO_SK_STORAGE_KEY = "nostrpc_demo_sk_hex";

function getDismissedSet(storageKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return new Set();
    return new Set(JSON.parse(raw) as string[]);
  } catch {
    return new Set();
  }
}

function addDismissedId(storageKey: string, id: string): void {
  try {
    const set = getDismissedSet(storageKey);
    set.add(id);
    localStorage.setItem(storageKey, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

interface NostrPCStore {
  // Engine instances (kept outside React render tree)
  fs: NostrPCFS | null;
  signer: NostrSigner | null;
  transport: NostrToolsRelayTransport | null;
  relaySync: RelaySyncEngine | null;
  blossomClient: BlossomClient | null;
  blossomManager: BlossomReplicationManager | null;

  // Session state
  vault: UnlockedVault | null;
  authMode: "nip07" | "nip46" | "demo" | null;
  activeView: ActiveView;
  currentFolderId: string | null;

  // Materialized data
  allFolders: FolderRecord[];
  folders: FolderRecord[];
  files: FileRecord[];
  publicFolders: FolderRecord[];
  publicFiles: FileRecord[];
  trashFolders: FolderRecord[];
  trashFiles: FileRecord[];
  selectedFileId: string | null;
  selectedFileVersions: VersionRecord[];
  relays: RelayRecord[];
  blossomServers: BlossomServerRecord[];
  deletions: DeletionOperation[];
  conflicts: ConflictRecord[];

  // Existing Nostr Notes, Replies, Reposts & Media
  nostrNotes: NostrNoteItem[];
  nostrReposts: NostrRepostItem[];
  nostrMedia: NostrMediaItem[];
  loadingFeed: boolean;
  lastFeedReport: Array<{ url: string; count: number; error?: string }>;

  // v0.4/v0.5 Contacts, Shared Collaboration & Multi-Person Group Docs
  contacts: ContactProfile[];
  loadingContacts: boolean;
  sharedFiles: SharedFileItem[];
  groupDocs: GroupDocItem[];
  loadingShared: boolean;

  // UI feedback
  busyMessage: string | null;
  error: string | null;
  toast: string | null;

  // Auth actions
  loginWithNip07: () => Promise<void>;
  loginWithBunker: (bunkerUri: string) => Promise<void>;
  loginWithNostrConnect: (session: NostrConnectSession, signal?: AbortSignal) => Promise<void>;
  reconnectSavedBunker: (options?: { silent?: boolean }) => Promise<boolean>;
  refreshBunkerConnection: () => Promise<void>;
  loginWithLocalDemo: () => Promise<void>;
  logout: () => void;
  showToast: (msg: string) => void;

  // Navigation & refresh
  setActiveView: (view: ActiveView) => void;
  openFolder: (folderId: string) => Promise<void>;
  selectFile: (fileId: string | null) => Promise<void>;
  refreshAll: () => Promise<void>;
  syncNow: () => Promise<void>;

  // Nostr Notes & Media actions
  loadNostrNotesAndMedia: () => Promise<void>;
  loadOlderNotes: () => Promise<number>;
  publishNostrNote: (content: string) => Promise<void>;
  editNostrNote: (
    note: NostrNoteItem,
    newContent: string,
    retireOldViaShadow: boolean,
  ) => Promise<void>;
  deleteNostrNote: (note: NostrNoteItem) => Promise<void>;
  deleteNostrRepost: (repost: NostrRepostItem) => Promise<void>;
  saveNoteToDocuments: (note: NostrNoteItem, visibility: Visibility) => Promise<void>;

  // v0.4 Contacts, Sharing & Document Chat
  loadContacts: () => Promise<void>;
  loadSharedFiles: () => Promise<void>;
  shareFileWithUser: (
    file: FileRecord,
    recipientInput: string,
    permission: "read" | "edit",
  ) => Promise<SharedFileItem | null>;
  downloadSharedFileBytes: (item: SharedFileItem) => Promise<Uint8Array<ArrayBuffer>>;
  saveSharedDocumentUpdate: (
    item: SharedFileItem,
    newText: string,
  ) => Promise<SharedFileItem | null>;
  fetchDocChat: (fileId: string, peerPubkey: string) => Promise<DocChatMessage[]>;
  sendDocChat: (fileId: string, peerPubkey: string, text: string) => Promise<DocChatMessage | null>;
  publishDriveFileToNostr: (
    file: FileRecord,
    options?: { caption?: string; overrideText?: string },
  ) => Promise<void>;

  // v0.5 Multi-Person Group Docs & Group Chat
  loadGroupDocs: () => Promise<void>;
  shareAsGroupDoc: (
    file: FileRecord,
    recipientInput: string,
    permission: "read" | "edit",
  ) => Promise<GroupDocItem | null>;
  addGroupDocMember: (
    groupDoc: GroupDocItem,
    newMemberInput: string,
  ) => Promise<GroupDocItem | null>;
  fetchLatestGroupDocRevision: (groupDoc: GroupDocItem) => Promise<GroupDocRevision | null>;
  fetchGroupDocHistory: (groupDoc: GroupDocItem) => Promise<GroupDocRevision[]>;
  saveGroupDocRevision: (
    groupDoc: GroupDocItem,
    newContent: string,
    nextRevision: number,
  ) => Promise<GroupDocRevision | null>;
  fetchGroupChat: (groupDoc: GroupDocItem) => Promise<GroupChatMessage[]>;
  sendGroupChat: (groupDoc: GroupDocItem, text: string) => Promise<GroupChatMessage | null>;
  deleteGroupDoc: (groupDoc: GroupDocItem) => Promise<void>;
  deleteSharedFile: (item: SharedFileItem) => Promise<void>;
  saveGroupDocToDrive: (
    groupDoc: GroupDocItem,
    content: string,
    revisionNumber: number,
  ) => Promise<void>;
  removeGroupDocMember: (
    groupDoc: GroupDocItem,
    memberPubkey: string,
    currentContent: string,
    currentRevision: number,
  ) => Promise<GroupDocItem | null>;
  exportDriveAsZip: () => Promise<void>;

  // Filesystem mutations
  createFolder: (name: string, visibility: Visibility, parentFolderId?: string) => Promise<void>;
  renameFolder: (folderId: string, newName: string) => Promise<void>;
  uploadFile: (
    file: File,
    visibility: Visibility,
    tags: string[],
    parentFolderId?: string,
  ) => Promise<void>;
  uploadFiles: (
    files: File[],
    visibility: Visibility,
    tags: string[],
    parentFolderId?: string,
  ) => Promise<void>;
  uploadNewVersion: (fileId: string, file: File) => Promise<void>;
  downloadFile: (file: FileRecord, versionId?: string) => Promise<void>;
  renameFile: (fileId: string, newName: string) => Promise<void>;
  moveFile: (fileId: string, newParentId: string) => Promise<void>;
  duplicateFile: (fileId: string) => Promise<FileRecord | null>;
  restoreVersion: (fileId: string, versionId: string) => Promise<void>;

  // Trash & Shadow Files
  trashFile: (fileId: string) => Promise<void>;
  restoreFromTrash: (fileId: string) => Promise<void>;
  permanentlyDeleteFile: (fileId: string, mode: "all" | "metadata_only") => Promise<void>;
  trashFolder: (folderId: string) => Promise<void>;
  restoreFolderFromTrash: (folderId: string) => Promise<void>;
  permanentlyDeleteFolder: (folderId: string) => Promise<void>;
  monitorDeletion: (opId: string) => Promise<void>;
  retryDeletion: (opId: string) => Promise<void>;
  archiveDeletion: (opId: string) => Promise<void>;

  // Network & Conflicts
  addRelay: (url: string) => Promise<void>;
  addBlossomServer: (url: string) => Promise<void>;
  resolveConflict: (conflictId: string) => Promise<void>;
  clearMessages: () => void;
}

export const useNostrPCStore = create<NostrPCStore>((set, get) => {
  const showToast = (msg: string) => {
    set({ toast: msg });
    setTimeout(() => {
      if (get().toast === msg) {
        set({ toast: null });
      }
    }, 3500);
  };

  const bootWithSigner = async (
    mode: "nip07" | "nip46" | "demo",
    signer: NostrSigner,
    toastMessage?: string,
  ) => {
    const transport = new NostrToolsRelayTransport();
    const relaySync = new RelaySyncEngine(db, transport);
    const blossomClient = new BlossomClient();
    const blossomManager = new BlossomReplicationManager(db, blossomClient);
    const fs = new NostrPCFS(db, signer, relaySync, blossomManager);

    const vault = await fs.unlockVault({
      defaultRelays: DEFAULT_RELAYS,
      defaultBlossomServers: DEFAULT_BLOSSOM_SERVERS,
    });

    set({
      fs,
      signer,
      transport,
      relaySync,
      blossomClient,
      blossomManager,
      vault,
      authMode: mode,
      currentFolderId: vault.rootFolderId,
      activeView: "explorer",
      selectedFileId: null,
      selectedFileVersions: [],
    });

    await get().refreshAll();
    showToast(toastMessage ?? (mode === "nip46" ? "Connected via NIP-46 Bunker" : "Vault unlocked"));

    // Load existing Nostr notes, NIP-65 relays, BUD-03 servers, contacts, shared/group docs & media in background
    void get().loadNostrNotesAndMedia();
    void get().loadContacts();
    void get().loadSharedFiles();
    void get().loadGroupDocs();
  };

  const bootEngine = async (mode: "nip07" | "nip46" | "demo", bunkerUri?: string) => {
    set({
      busyMessage:
        mode === "nip46"
          ? "Connecting to NIP-46 Bunker signer..."
          : "Unlocking NostrPC vault...",
      error: null,
    });
    try {
      let signer: NostrSigner;
      if (mode === "nip07") {
        signer = new Nip07Signer();
      } else if (mode === "nip46") {
        signer = await Nip46Signer.connect(bunkerUri ?? "", {
          onAuthUrl: () => {
            set({ busyMessage: "Approve connection in your NIP-46 signer window..." });
          },
        });
        set({ busyMessage: "Unlocking NostrPC vault via Bunker..." });
      } else {
        let skHex = sessionStorage.getItem(DEMO_SK_STORAGE_KEY);
        let skBytes: Uint8Array;
        if (skHex) {
          skBytes = hexToBytes(skHex);
        } else {
          skBytes = generateSecretKey();
          sessionStorage.setItem(DEMO_SK_STORAGE_KEY, bytesToHex(skBytes));
        }
        signer = new LocalKeySigner(skBytes);
      }

      await bootWithSigner(mode, signer);
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      set({ busyMessage: null });
    }
  };

  return {
    fs: null,
    signer: null,
    transport: null,
    relaySync: null,
    blossomClient: null,
    blossomManager: null,

    vault: null,
    authMode: null,
    activeView: "explorer",
    currentFolderId: null,

    allFolders: [],
    folders: [],
    files: [],
    publicFolders: [],
    publicFiles: [],
    trashFolders: [],
    trashFiles: [],
    selectedFileId: null,
    selectedFileVersions: [],
    relays: [],
    blossomServers: [],
    deletions: [],
    conflicts: [],

    nostrNotes: [],
    nostrReposts: [],
    nostrMedia: [],
    loadingFeed: false,
    lastFeedReport: [],

    contacts: [],
    loadingContacts: false,
    sharedFiles: [],
    groupDocs: [],
    loadingShared: false,

    busyMessage: null,
    error: null,
    toast: null,

    showToast,

    loginWithNip07: () => bootEngine("nip07"),
    loginWithBunker: (bunkerUri) => bootEngine("nip46", bunkerUri),
    loginWithNostrConnect: async (session, signal) => {
      set({ error: null });
      try {
        const signer = await Nip46Signer.fromNostrConnect(session, {
          signal,
          onAuthUrl: () => {
            set({ busyMessage: "Approve connection in your NIP-46 signer window..." });
          },
        });
        if (signal?.aborted) {
          await signer.close();
          return;
        }
        set({ busyMessage: "Unlocking NostrPC vault via Nostr Connect..." });
        await bootWithSigner("nip46", signer, "Connected via Nostr Connect");
      } catch (err) {
        if (signal?.aborted) return;
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },
    reconnectSavedBunker: async (options) => {
      const saved = loadSavedNip46Session();
      if (!saved) return false;
      set({
        busyMessage: "Reconnecting to saved NIP-46 Bunker...",
        error: null,
      });
      try {
        const signer = await Nip46Signer.reconnectSaved(saved, {
          timeoutMs: options?.silent ? 12_000 : 25_000,
          onAuthUrl: () => {
            set({ busyMessage: "Approve reconnection in your NIP-46 signer..." });
          },
        });
        set({ busyMessage: "Unlocking NostrPC vault via Bunker..." });
        await bootWithSigner("nip46", signer, "Reconnected to NIP-46 Bunker");
        return true;
      } catch (err) {
        if (!options?.silent) {
          set({
            error:
              err instanceof Error
                ? `Could not reconnect to saved bunker (${err.message}). Use the Nostr Connect URL to refresh the connection.`
                : "Could not reconnect to saved bunker. Use the Nostr Connect URL to refresh the connection.",
          });
        }
        return false;
      } finally {
        set({ busyMessage: null });
      }
    },
    refreshBunkerConnection: async () => {
      const currentSigner = get().signer;
      if (!(currentSigner instanceof Nip46Signer)) return;
      set({ busyMessage: "Refreshing NIP-46 Bunker connection...", error: null });
      try {
        await currentSigner.refreshConnection();
        showToast("NIP-46 Bunker connection refreshed");
      } catch (err) {
        set({
          error:
            err instanceof Error
              ? `Bunker refresh failed: ${err.message}`
              : "Bunker refresh failed",
        });
      } finally {
        set({ busyMessage: null });
      }
    },
    loginWithLocalDemo: () => bootEngine("demo"),

    logout: () => {
      const currentSigner = get().signer;
      if (currentSigner instanceof Nip46Signer) {
        void currentSigner.close();
      }
      clearSavedNip46Session();
      get().fs?.lockVault();
      get().transport?.close();
      set({
        fs: null,
        signer: null,
        transport: null,
        relaySync: null,
        blossomClient: null,
        blossomManager: null,
        vault: null,
        authMode: null,
        currentFolderId: null,
        allFolders: [],
        folders: [],
        files: [],
        publicFolders: [],
        publicFiles: [],
        trashFolders: [],
        trashFiles: [],
        selectedFileId: null,
        selectedFileVersions: [],
        relays: [],
        blossomServers: [],
        deletions: [],
        conflicts: [],
        nostrNotes: [],
        nostrReposts: [],
        nostrMedia: [],
        loadingFeed: false,
        lastFeedReport: [],
        contacts: [],
        loadingContacts: false,
        sharedFiles: [],
        groupDocs: [],
        loadingShared: false,
        error: null,
        toast: null,
      });
    },

    setActiveView: (view) => set({ activeView: view }),

    openFolder: async (folderId) => {
      set({ currentFolderId: folderId, activeView: "explorer", selectedFileId: null, selectedFileVersions: [] });
      await get().refreshAll();
    },

    selectFile: async (fileId) => {
      const { fs } = get();
      if (!fileId || !fs) {
        set({ selectedFileId: null, selectedFileVersions: [] });
        return;
      }
      const versions = await fs.getVersions(fileId);
      set({ selectedFileId: fileId, selectedFileVersions: versions });
    },

    refreshAll: async () => {
      const { fs, currentFolderId, vault, selectedFileId } = get();
      if (!fs || !vault) return;

      const folderToLoad = currentFolderId ?? vault.rootFolderId;
      const [allFolders, listing, publicItems, trash, relays, blossomServers, deletions, conflicts] =
        await Promise.all([
          fs.getAllFolders(),
          fs.listFolder(folderToLoad),
          fs.listPublicItems(),
          fs.listTrash(),
          fs.getRelayStatuses(),
          fs.getBlossomStatuses(),
          fs.getDeletionOperations(),
          fs.getConflicts(),
        ]);

      let selectedFileVersions: VersionRecord[] = [];
      let nextSelectedFileId = selectedFileId;
      if (selectedFileId) {
        const stillExists =
          listing.files.some((f) => f.id === selectedFileId) ||
          publicItems.files.some((f) => f.id === selectedFileId);
        if (stillExists) {
          selectedFileVersions = await fs.getVersions(selectedFileId);
        } else {
          nextSelectedFileId = null;
        }
      }

      set({
        currentFolderId: folderToLoad,
        allFolders,
        folders: listing.folders,
        files: listing.files,
        publicFolders: publicItems.folders,
        publicFiles: publicItems.files,
        trashFolders: trash.folders,
        trashFiles: trash.files,
        relays,
        blossomServers,
        deletions,
        conflicts,
        selectedFileId: nextSelectedFileId,
        selectedFileVersions,
      });
    },

    syncNow: async () => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Synchronizing with relays & Blossom...", error: null });
      try {
        const res = await fs.syncAll();
        await get().refreshAll();
        showToast(
          `Synced ${res.syncedEvents} record(s)` +
            (res.newConflicts > 0 ? ` · ${res.newConflicts} conflict(s) detected` : ""),
        );
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    createFolder: async (name, visibility, parentFolderId) => {
      const { fs, currentFolderId, vault } = get();
      const targetParentId = parentFolderId ?? currentFolderId ?? vault?.rootFolderId;
      if (!fs || !targetParentId) return;
      set({ busyMessage: `Creating folder "${name}"...`, error: null });
      try {
        await fs.createFolder(targetParentId, name, visibility);
        await get().refreshAll();
        showToast(`Created folder "${name}"`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    renameFolder: async (folderId, newName) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Renaming folder...", error: null });
      try {
        await fs.renameFolder(folderId, newName);
        await get().refreshAll();
        showToast(`Renamed folder to "${newName}"`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    uploadFile: async (file, visibility, tags, parentFolderId) => {
      const { fs, currentFolderId, vault } = get();
      const targetParentId = parentFolderId ?? currentFolderId ?? vault?.rootFolderId;
      if (!fs || !targetParentId) return;
      set({
        busyMessage:
          visibility === "public"
            ? `Uploading "${file.name}" to Blossom...`
            : `Encrypting & uploading "${file.name}"...`,
        error: null,
      });
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const handle = await fs.createFile(
          targetParentId,
          {
            name: file.name,
            bytes,
            mimeType: file.type || "application/octet-stream",
          },
          { visibility, tags },
        );
        await get().refreshAll();
        if (handle.result) {
          await get().selectFile(handle.result.id);
        }
        showToast(`Uploaded "${file.name}" (${visibility})`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    uploadFiles: async (filesToUpload, visibility, tags, parentFolderId) => {
      if (filesToUpload.length === 0) return;
      if (filesToUpload.length === 1) {
        await get().uploadFile(filesToUpload[0], visibility, tags, parentFolderId);
        return;
      }
      const { fs, currentFolderId, vault } = get();
      const targetParentId = parentFolderId ?? currentFolderId ?? vault?.rootFolderId;
      if (!fs || !targetParentId) return;

      let uploadedCount = 0;
      let lastFileId: string | null = null;
      const errors: string[] = [];

      try {
        for (let i = 0; i < filesToUpload.length; i++) {
          const file = filesToUpload[i];
          set({
            busyMessage:
              visibility === "public"
                ? `Uploading ${i + 1}/${filesToUpload.length}: ${file.name}…`
                : `Encrypting & uploading ${i + 1}/${filesToUpload.length}: ${file.name}…`,
            error: null,
          });
          try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            const handle = await fs.createFile(
              targetParentId,
              {
                name: file.name,
                bytes,
                mimeType: file.type || "application/octet-stream",
              },
              { visibility, tags },
            );
            uploadedCount++;
            if (handle.result) {
              lastFileId = handle.result.id;
            }
          } catch (err) {
            errors.push(`${file.name}: ${err instanceof Error ? err.message : String(err)}`);
          }
        }

        await get().refreshAll();
        if (lastFileId) {
          await get().selectFile(lastFileId);
        }
        if (errors.length > 0) {
          set({
            error: `Uploaded ${uploadedCount}/${filesToUpload.length} files. Failed: ${errors.join("; ")}`,
          });
        } else {
          showToast(`Uploaded ${uploadedCount} files (${visibility})`);
        }
      } finally {
        set({ busyMessage: null });
      }
    },

    uploadNewVersion: async (fileId, file) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: `Uploading new version of "${file.name}"...`, error: null });
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const handle = await fs.updateFile(fileId, {
          bytes,
          mimeType: file.type || undefined,
        });
        await get().refreshAll();
        await get().selectFile(fileId);
        showToast(`Saved version v${handle.result?.revision ?? ""}`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    downloadFile: async (file, versionId) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: `Downloading & verifying "${file.name}"...`, error: null });
      try {
        const bytes = await fs.downloadFile(file.id, versionId);
        const blob = new Blob([bytes], { type: file.mimeType });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast(`Downloaded "${file.name}" (SHA-256 verified)`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    renameFile: async (fileId, newName) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Renaming file...", error: null });
      try {
        await fs.renameFile(fileId, newName);
        await get().refreshAll();
        showToast(`Renamed to "${newName}"`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    moveFile: async (fileId, newParentId) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Moving file...", error: null });
      try {
        await fs.moveFile(fileId, newParentId);
        await get().refreshAll();
        showToast("File moved");
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    duplicateFile: async (fileId) => {
      const { fs } = get();
      if (!fs) return null;
      set({ busyMessage: "Creating copy...", error: null });
      try {
        const handle = await fs.duplicateFile(fileId);
        const copy = handle.result ?? null;
        await get().refreshAll();
        if (copy) {
          await get().selectFile(copy.id);
          showToast(`Created copy "${copy.name}"`);
        }
        return copy;
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
        return null;
      } finally {
        set({ busyMessage: null });
      }
    },

    restoreVersion: async (fileId, versionId) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Restoring historical version...", error: null });
      try {
        await fs.restoreVersion(fileId, versionId);
        await get().refreshAll();
        await get().selectFile(fileId);
        showToast("Restored selected version");
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    trashFile: async (fileId) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Moving to Trash...", error: null });
      try {
        await fs.trashFile(fileId);
        await get().refreshAll();
        showToast("Moved to Trash");
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    restoreFromTrash: async (fileId) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Restoring file...", error: null });
      try {
        await fs.restoreFromTrash(fileId);
        await get().refreshAll();
        showToast("Restored from Trash");
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    permanentlyDeleteFile: async (fileId, mode) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Issuing NIP-09 & Blossom deletion requests...", error: null });
      try {
        await fs.permanentlyDeleteFile(fileId, mode);
        await get().refreshAll();
        set({ activeView: "shadow" });
        showToast("Deletion queued in Shadow Files");
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    trashFolder: async (folderId) => {
      const { fs, currentFolderId, allFolders, vault } = get();
      if (!fs || !vault) return;
      set({ busyMessage: "Moving folder to Trash...", error: null });
      try {
        const target = allFolders.find((f) => f.id === folderId);
        await fs.trashFolder(folderId);
        if (currentFolderId === folderId) {
          set({ currentFolderId: target?.parentId ?? vault.rootFolderId });
        }
        await get().refreshAll();
        showToast(`Moved "${target?.name ?? "folder"}" to Trash`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    restoreFolderFromTrash: async (folderId) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Restoring folder...", error: null });
      try {
        await fs.restoreFolderFromTrash(folderId);
        await get().refreshAll();
        showToast("Folder restored from Trash");
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    permanentlyDeleteFolder: async (folderId) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Permanently deleting folder...", error: null });
      try {
        await fs.permanentlyDeleteFolder(folderId);
        await get().refreshAll();
        showToast("Folder permanently deleted");
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    monitorDeletion: async (opId) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Verifying deletion across relays & Blossom...", error: null });
      try {
        const op = await fs.monitorDeletion(opId);
        await get().refreshAll();
        showToast(`Shadow File status: ${op.state}`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    retryDeletion: async (opId) => {
      const { fs } = get();
      if (!fs) return;
      set({ busyMessage: "Retrying deletion requests...", error: null });
      try {
        await fs.retryDeletion(opId);
        await get().refreshAll();
        showToast("Retried deletion requests");
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    archiveDeletion: async (opId) => {
      const { fs } = get();
      if (!fs) return;
      await fs.archiveDeletion(opId);
      await get().refreshAll();
      showToast("Deletion record archived");
    },

    addRelay: async (url) => {
      const { relaySync, vault } = get();
      if (!relaySync || !vault) return;
      try {
        await relaySync.configureRelays(vault.pubkey, [url]);
        await get().refreshAll();
        showToast(`Added relay ${url}`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      }
    },

    addBlossomServer: async (url) => {
      const { blossomManager, vault } = get();
      if (!blossomManager || !vault) return;
      try {
        await blossomManager.configureServers(vault.pubkey, [url]);
        await get().refreshAll();
        showToast(`Added Blossom server ${url}`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      }
    },

    resolveConflict: async (conflictId) => {
      const { fs } = get();
      if (!fs) return;
      await fs.resolveConflict(conflictId);
      await get().refreshAll();
      showToast("Conflict marked resolved");
    },

    loadNostrNotesAndMedia: async () => {
      const { vault, signer, transport, relaySync, blossomClient, blossomManager } = get();
      if (!vault || !signer || !transport || !relaySync || !blossomClient || !blossomManager) return;

      set({ loadingFeed: true });
      try {
        const discoveredRelayUrls = new Set<string>();

        // 0. Check NIP-07 extension's configured relays (window.nostr.getRelays)
        if (signer.getRelays) {
          const extRelays = await signer.getRelays();
          for (const url of Object.keys(extRelays)) {
            if (url.startsWith("wss://") || url.startsWith("ws://")) {
              discoveredRelayUrls.add(url);
            }
          }
        }

        // 1. Discover user's NIP-65 relays (Kind 10002), legacy Kind 3 relays,
        //    and BUD-03 Blossom servers (Kind 10063) across indexers + current relays.
        const indexerRelays = [
          "wss://purplepag.es",
          "wss://indexer.coracle.social",
          "wss://relay.nostr.band",
          "wss://relay.damus.io",
          "wss://nos.lol",
          "wss://relay.primal.net",
          "wss://relay.snort.social",
        ];
        const configFilter = {
          authors: [vault.pubkey],
          kinds: [RELAY_LIST_KIND, BLOSSOM_SERVER_LIST_KIND, KIND_CONTACTS],
          limit: 10,
        };
        const configEvents = [];
        const localConfigRes = await relaySync.fetchEvents(vault.pubkey, configFilter);
        configEvents.push(...localConfigRes.events);

        await Promise.all(
          indexerRelays.map(async (url) => {
            try {
              const evs = await transport.queryRelay(url, configFilter, 5000);
              configEvents.push(...evs);
            } catch {
              // Indexer unreachable
            }
          }),
        );

        const latestNip65 = configEvents
          .filter((e) => e.kind === RELAY_LIST_KIND)
          .sort((a, b) => b.created_at - a.created_at)[0];

        if (latestNip65) {
          for (const r of parseRelayListEvent(latestNip65)) {
            discoveredRelayUrls.add(r.url);
          }
        }

        const latestKind3 = configEvents
          .filter((e) => e.kind === KIND_CONTACTS)
          .sort((a, b) => b.created_at - a.created_at)[0];

        if (latestKind3) {
          for (const url of parseLegacyKind3Relays(latestKind3)) {
            discoveredRelayUrls.add(url);
          }
        }

        if (discoveredRelayUrls.size > 0) {
          await relaySync.configureRelays(vault.pubkey, Array.from(discoveredRelayUrls));
        }

        const latestBud03 = configEvents
          .filter((e) => e.kind === BLOSSOM_SERVER_LIST_KIND)
          .sort((a, b) => b.created_at - a.created_at)[0];

        if (latestBud03) {
          const discoveredBlossom = parseBlossomServerListEvent(latestBud03);
          if (discoveredBlossom.length > 0) {
            await blossomManager.configureServers(vault.pubkey, discoveredBlossom);
          }
        }

        // 2. Query all configured relays + high-retention public archive relays.
        //    Split Kind 1 from newer media kinds so strict relays never reject Kind 1.
        const ARCHIVE_RELAYS = [
          "wss://relay.damus.io",
          "wss://nos.lol",
          "wss://relay.primal.net",
          "wss://relay.snort.social",
          "wss://nostr.bitcoiner.social",
          "wss://nostr.mom",
          "wss://relay.nostr.bg",
        ];
        const configuredRead = (await relaySync.getReadRelays(vault.pubkey)).map(
          (r) => r.url,
        );
        const queryRelays = Array.from(new Set([...configuredRead, ...ARCHIVE_RELAYS]));

        const byId = new Map<string, import("nostr-tools").VerifiedEvent>();
        const presence = new Map<string, string[]>();
        const report: Array<{ url: string; count: number; error?: string }> = [];

        await Promise.all(
          queryRelays.map(async (url) => {
            try {
              const [notesEvs, repostEvs, mediaEvs] = await Promise.all([
                transport.queryRelay(
                  url,
                  { authors: [vault.pubkey], kinds: [KIND_TEXT_NOTE], limit: 200 },
                  8000,
                ),
                transport
                  .queryRelay(
                    url,
                    {
                      authors: [vault.pubkey],
                      kinds: [KIND_REPOST, KIND_GENERIC_REPOST],
                      limit: 100,
                    },
                    6000,
                  )
                  .catch(() => []),
                transport
                  .queryRelay(
                    url,
                    {
                      authors: [vault.pubkey],
                      kinds: [
                        KIND_LONG_FORM,
                        KIND_FILE_METADATA,
                        KIND_PICTURE,
                        KIND_VIDEO_HORIZONTAL,
                        KIND_VIDEO_VERTICAL,
                      ],
                      limit: 100,
                    },
                    6000,
                  )
                  .catch(() => []),
              ]);

              const combined = [...notesEvs, ...repostEvs, ...mediaEvs];
              report.push({ url, count: combined.length });
              for (const ev of combined) {
                if (!byId.has(ev.id)) byId.set(ev.id, ev);
                const list = presence.get(ev.id) ?? [];
                if (!list.includes(url)) {
                  list.push(url);
                  presence.set(ev.id, list);
                }
              }
            } catch (err) {
              report.push({
                url,
                count: 0,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          }),
        );

        const allEvents = Array.from(byId.values());

        // 3. Also query BUD-02 Blossom /list/<pubkey> across enabled servers
        const servers = await blossomManager.getEnabledServers(vault.pubkey);
        const blossomDescriptors: BlobDescriptor[] = [];
        await Promise.all(
          servers.map(async (s) => {
            try {
              const list = await blossomClient.listBlobs(s.url, vault.pubkey);
              blossomDescriptors.push(...list);
            } catch {
              // Not all Blossom servers enable public /list/<pubkey>
            }
          }),
        );

        const nostrNotes = extractNotesFromEvents(allEvents, presence);
        const nostrReposts = extractRepostsFromEvents(allEvents, presence);
        const nostrMedia = extractMediaItems(allEvents, blossomDescriptors);

        set({
          nostrNotes,
          nostrReposts,
          nostrMedia,
          lastFeedReport: report.sort((a, b) => b.count - a.count),
        });
        await get().refreshAll();
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ loadingFeed: false });
      }
    },

    loadOlderNotes: async () => {
      const { vault, transport, relaySync, nostrNotes, nostrMedia } = get();
      if (!vault || !transport || !relaySync) return 0;

      const oldestMs = nostrNotes.reduce(
        (min, n) => Math.min(min, n.createdAt),
        Date.now(),
      );
      const untilSec = Math.floor(oldestMs / 1000) - 1;

      set({ loadingFeed: true });
      try {
        const ARCHIVE_RELAYS = [
          "wss://relay.damus.io",
          "wss://nos.lol",
          "wss://relay.primal.net",
          "wss://relay.snort.social",
          "wss://nostr.bitcoiner.social",
          "wss://nostr.mom",
          "wss://relay.nostr.bg",
        ];
        const configuredRead = (await relaySync.getReadRelays(vault.pubkey)).map(
          (r) => r.url,
        );
        const queryRelays = Array.from(new Set([...configuredRead, ...ARCHIVE_RELAYS]));

        const byId = new Map<string, import("nostr-tools").VerifiedEvent>();
        const presence = new Map<string, string[]>();
        const report: Array<{ url: string; count: number; error?: string }> = [];

        await Promise.all(
          queryRelays.map(async (url) => {
            try {
              const evs = await transport.queryRelay(
                url,
                {
                  authors: [vault.pubkey],
                  kinds: [KIND_TEXT_NOTE],
                  until: untilSec,
                  limit: 200,
                },
                8000,
              );
              report.push({ url, count: evs.length });
              for (const ev of evs) {
                if (!byId.has(ev.id)) byId.set(ev.id, ev);
                const list = presence.get(ev.id) ?? [];
                if (!list.includes(url)) {
                  list.push(url);
                  presence.set(ev.id, list);
                }
              }
            } catch (err) {
              report.push({
                url,
                count: 0,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          }),
        );

        const olderEvents = Array.from(byId.values());
        const olderNotes = extractNotesFromEvents(olderEvents, presence);
        const olderMedia = extractMediaItems(olderEvents);

        const existingNoteIds = new Set(nostrNotes.map((n) => n.id));
        const newNotes = olderNotes.filter((n) => !existingNoteIds.has(n.id));

        const existingMediaUrls = new Set(nostrMedia.map((m) => m.url));
        const newMedia = olderMedia.filter((m) => !existingMediaUrls.has(m.url));

        set({
          nostrNotes: [...nostrNotes, ...newNotes].sort((a, b) => b.createdAt - a.createdAt),
          nostrMedia: [...nostrMedia, ...newMedia].sort((a, b) => b.createdAt - a.createdAt),
          lastFeedReport: report.sort((a, b) => b.count - a.count),
        });

        showToast(
          newNotes.length > 0
            ? `Loaded ${newNotes.length} older note(s) from ${queryRelays.length} relay(s)`
            : `No older notes before ${new Date(untilSec * 1000).toLocaleDateString()} across ${queryRelays.length} relay(s)`,
        );
        return newNotes.length;
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
        return 0;
      } finally {
        set({ loadingFeed: false });
      }
    },

    publishNostrNote: async (content) => {
      const { vault, signer, relaySync, nostrNotes } = get();
      const trimmed = content.trim();
      if (!vault || !signer || !relaySync || !trimmed) return;

      set({ busyMessage: "Publishing Kind 1 note to relays...", error: null });
      try {
        const event = await signer.signEvent({
          kind: KIND_TEXT_NOTE,
          created_at: Math.floor(Date.now() / 1000),
          tags: [],
          content: trimmed,
        });
        const handle = await relaySync.enqueueAndPublish(vault.pubkey, event);
        const ackedRelays = Object.entries(handle.result?.relayLedger ?? {})
          .filter(([, e]) => e.state === "ACKED")
          .map(([url]) => url);

        const [createdNote] = extractNotesFromEvents(
          [event],
          new Map([[event.id, ackedRelays]]),
        );
        if (createdNote) {
          set({
            nostrNotes: [
              createdNote,
              ...nostrNotes.filter((n) => n.id !== createdNote.id),
            ],
          });
        }
        showToast(`Note published to ${ackedRelays.length} relay(s)`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    editNostrNote: async (note, newContent, retireOldViaShadow) => {
      const { vault, signer, relaySync } = get();
      const trimmed = newContent.trim();
      if (!vault || !signer || !relaySync || !trimmed) return;

      set({ busyMessage: `Saving updated "${note.filename}"...`, error: null });
      try {
        // 1. Publish replacement note FIRST so a failed publish never destroys the old copy
        const newEvent = await signer.signEvent({
          kind: KIND_TEXT_NOTE,
          created_at: Math.floor(Date.now() / 1000),
          tags: [],
          content: trimmed,
        });
        const handle = await relaySync.enqueueAndPublish(vault.pubkey, newEvent);
        const ackedRelays = Object.entries(handle.result?.relayLedger ?? {})
          .filter(([, e]) => e.state === "ACKED")
          .map(([url]) => url);

        const [replacementNote] = extractNotesFromEvents(
          [newEvent],
          new Map([[newEvent.id, ackedRelays]]),
        );

        // Immediately add the newly published replacement note to local state
        if (replacementNote) {
          set((state) => ({
            nostrNotes: [
              replacementNote,
              ...state.nostrNotes.filter((n) => n.id !== replacementNote.id),
            ],
          }));
        }

        // 2. Optionally send NIP-09 deletion request for old note & track it in Shadow Files
        if (retireOldViaShadow) {
          await get().deleteNostrNote(note);
        }
        showToast(
          retireOldViaShadow
            ? "Updated note published · old version moved to Shadow Files"
            : "Updated note published",
        );
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    deleteNostrNote: async (note) => {
      const { vault, signer, relaySync, nostrNotes } = get();
      if (!vault || !signer || !relaySync) return;

      set({ busyMessage: `Sending NIP-09 deletion for "${note.filename}"...`, error: null });
      try {
        const delEvent = await signer.signEvent({
          kind: NOSTR_DELETION_KIND,
          created_at: Math.floor(Date.now() / 1000),
          tags: [
            ["e", note.id],
            ["k", String(note.kind)],
          ],
          content: `NostrPC deletion request for ${note.filename}`,
        });

        const syncHandle = await relaySync.enqueueAndPublish(vault.pubkey, delEvent);
        const relayStatus: Record<string, RelayDeletionStatus> = {};
        for (const [url, entry] of Object.entries(syncHandle.result?.relayLedger ?? {})) {
          relayStatus[url] =
            entry.state === "ACKED"
              ? "ACKED"
              : entry.state === "REJECTED"
                ? "REJECTED"
                : "PENDING";
        }

        const now = Date.now();
        const op: DeletionOperation = {
          opId: crypto.randomUUID(),
          pubkey: vault.pubkey,
          fileId: note.id,
          fileName: note.filename,
          mode: "metadata_only",
          state: "SHADOW",
          targetEventIds: [note.id],
          targetCoordinates: [],
          targetBlobHashes: [],
          deletionEventId: delEvent.id,
          relayStatus,
          blossomStatus: {},
          createdAt: now,
          updatedAt: now,
        };

        await db.deletion_queue.put(op);
        set({ nostrNotes: nostrNotes.filter((n) => n.id !== note.id) });
        await get().refreshAll();
        showToast(`"${note.filename}" marked for deletion (Shadow File)`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    deleteNostrRepost: async (repost) => {
      const { vault, signer, relaySync, nostrReposts } = get();
      if (!vault || !signer || !relaySync) return;

      set({ busyMessage: `Sending NIP-09 deletion for "${repost.filename}"...`, error: null });
      try {
        const delEvent = await signer.signEvent({
          kind: NOSTR_DELETION_KIND,
          created_at: Math.floor(Date.now() / 1000),
          tags: [
            ["e", repost.id],
            ["k", String(repost.kind)],
          ],
          content: `NostrPC deletion request for ${repost.filename}`,
        });

        const syncHandle = await relaySync.enqueueAndPublish(vault.pubkey, delEvent);
        const relayStatus: Record<string, RelayDeletionStatus> = {};
        for (const [url, entry] of Object.entries(syncHandle.result?.relayLedger ?? {})) {
          relayStatus[url] =
            entry.state === "ACKED"
              ? "ACKED"
              : entry.state === "REJECTED"
                ? "REJECTED"
                : "PENDING";
        }

        const now = Date.now();
        await db.deletion_queue.put({
          opId: crypto.randomUUID(),
          pubkey: vault.pubkey,
          fileId: repost.id,
          fileName: repost.filename,
          mode: "metadata_only",
          state: "SHADOW",
          targetEventIds: [repost.id],
          targetCoordinates: [],
          targetBlobHashes: [],
          deletionEventId: delEvent.id,
          relayStatus,
          blossomStatus: {},
          createdAt: now,
          updatedAt: now,
        });

        set({ nostrReposts: nostrReposts.filter((r) => r.id !== repost.id) });
        await get().refreshAll();
        showToast(`"${repost.filename}" marked for deletion (Shadow File)`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    saveNoteToDocuments: async (note, visibility) => {
      const { fs, allFolders, vault } = get();
      if (!fs || !vault) return;

      const docsFolder =
        allFolders.find((f) => f.name === "Documents" && f.parentId === vault.rootFolderId) ??
        allFolders.find((f) => f.id === vault.rootFolderId);

      if (!docsFolder) return;

      const dateSlug = new Date(note.createdAt).toISOString().slice(0, 10);
      const baseTitle = (note.title || `note-${note.id.slice(0, 8)}`)
        .toLowerCase()
        .replace(/[^a-z0-9-_]+/g, "-")
        .slice(0, 40);
      const filename = `${dateSlug}-${baseTitle}.md`;

      const markdown = [
        note.title ? `# ${note.title}\n` : "",
        `> Archived from Nostr (Kind ${note.kind}) · Event \`${note.id}\` · ${new Date(
          note.createdAt,
        ).toLocaleString()}\n`,
        note.content,
      ]
        .filter(Boolean)
        .join("\n");

      set({ busyMessage: `Saving "${filename}" to Documents/...`, error: null });
      try {
        await fs.createFile(
          docsFolder.id,
          {
            name: filename,
            bytes: new TextEncoder().encode(markdown),
            mimeType: "text/markdown",
          },
          { visibility, tags: ["nostr-note"] },
        );
        await get().refreshAll();
        showToast(`Saved "${filename}" to Documents (${visibility})`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    loadContacts: async () => {
      const { vault, transport, relaySync } = get();
      if (!vault || !transport || !relaySync) return;
      set({ loadingContacts: true });
      try {
        const relays = (await relaySync.getReadRelays(vault.pubkey)).map((r) => r.url);
        const contacts = await fetchContactsAndProfiles(vault.pubkey, transport, relays);
        set({ contacts });
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ loadingContacts: false });
      }
    },

    loadSharedFiles: async () => {
      const { vault, signer, relaySync } = get();
      if (!vault || !signer || !relaySync) return;
      set({ loadingShared: true });
      try {
        const [incomingRes, outgoingRes] = await Promise.all([
          relaySync.fetchEvents(vault.pubkey, {
            kinds: [NOSTRPC_EVENT_KIND],
            "#p": [vault.pubkey],
            "#t": [SHARE_TAG],
            limit: 100,
          }),
          relaySync.fetchEvents(vault.pubkey, {
            authors: [vault.pubkey],
            kinds: [NOSTRPC_EVENT_KIND],
            "#t": [SHARE_TAG],
            limit: 100,
          }),
        ]);

        const seenEventIds = new Set<string>();
        const combined = [...incomingRes.events, ...outgoingRes.events].filter((ev) => {
          if (seenEventIds.has(ev.id)) return false;
          seenEventIds.add(ev.id);
          return true;
        });

        const latestByKey = new Map<string, SharedFileItem>();
        for (const ev of combined) {
          const decoded = await decodeShareGrantEvent(signer, vault.pubkey, ev);
          if (!decoded) continue;
          const key = `${decoded.fileId}:${decoded.recipientPubkey}`;
          const prev = latestByKey.get(key);
          if (
            !prev ||
            decoded.revision > prev.revision ||
            (decoded.revision === prev.revision && decoded.updatedAt > prev.updatedAt)
          ) {
            latestByKey.set(key, decoded);
          }
        }

        const dismissed = getDismissedSet(`nostrpc_dismissed_shared_${vault.pubkey}`);
        const sharedFiles = Array.from(latestByKey.values())
          .filter((item) => !dismissed.has(`${item.fileId}:${item.recipientPubkey}`))
          .sort((a, b) => b.updatedAt - a.updatedAt);
        set({ sharedFiles });
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ loadingShared: false });
      }
    },

    shareFileWithUser: async (file, recipientInput, permission) => {
      const { vault, signer, fs, relaySync, blossomManager } = get();
      if (!vault || !signer || !fs || !relaySync || !blossomManager) return null;

      set({ busyMessage: `Encrypting share key for "${file.name}"...`, error: null });
      try {
        const recipientPubkey = resolvePubkeyInput(recipientInput);
        if (recipientPubkey === vault.pubkey) {
          throw new Error("You cannot share a file with yourself");
        }

        const versions = await fs.getVersions(file.id);
        const currentVer = versions.find((v) => v.id === file.currentVersionId) ?? versions[0];
        if (!currentVer) {
          throw new Error("Could not find an active version for this file");
        }

        const enabledServers = (await blossomManager.getEnabledServers(vault.pubkey)).map(
          (s) => s.url,
        );
        const blossomServers = Array.from(
          new Set([...currentVer.blossomServers, ...enabledServers]),
        );

        let inlineBlobBase64: string | undefined;
        if (currentVer.blobSize <= 40 * 1024) {
          const cachedBlob = await db.blobs.get(currentVer.blobSha256);
          if (cachedBlob?.cachedData) {
            inlineBlobBase64 = bytesToBase64(new Uint8Array(cachedBlob.cachedData));
          }
        }

        const payload: ShareGrantPayload = {
          type: "share_grant",
          fileId: file.id,
          fileName: file.name,
          mimeType: file.mimeType,
          ownerPubkey: vault.pubkey,
          recipientPubkey,
          permission,
          versionId: currentVer.id,
          revision: currentVer.revision,
          blobSha256: currentVer.blobSha256,
          plaintextSha256: currentVer.plaintextSha256,
          plaintextSize: currentVer.plaintextSize,
          encryption: currentVer.encryption,
          blossomServers,
          inlineBlobBase64,
          updatedBy: vault.pubkey,
          updatedAt: Date.now(),
        };

        const event = await createShareGrantEvent(signer, payload, recipientPubkey);
        await relaySync.enqueueAndPublish(vault.pubkey, event);

        const sharedItem: SharedFileItem = {
          ...payload,
          eventId: event.id,
          peerPubkey: recipientPubkey,
          direction: "outgoing",
        };

        set((state) => ({
          sharedFiles: [
            sharedItem,
            ...state.sharedFiles.filter(
              (s) => !(s.fileId === sharedItem.fileId && s.recipientPubkey === sharedItem.recipientPubkey),
            ),
          ],
        }));

        showToast(`Shared "${file.name}" (${permission})`);
        return sharedItem;
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
        return null;
      } finally {
        set({ busyMessage: null });
      }
    },

    downloadSharedFileBytes: async (item) => {
      const { vault, blossomManager } = get();
      if (!vault || !blossomManager) {
        throw new Error("Vault is locked");
      }
      const myServers = (await blossomManager.getEnabledServers(vault.pubkey)).map(
        (s) => s.url,
      );
      const candidateServers = Array.from(new Set([...item.blossomServers, ...myServers]));

      let blobBytes: Uint8Array;
      try {
        blobBytes = await blossomManager.downloadVerified(
          item.blobSha256,
          candidateServers,
        );
      } catch (err) {
        if (item.inlineBlobBase64) {
          blobBytes = base64ToBytes(item.inlineBlobBase64);
        } else {
          throw err;
        }
      }

      return decryptBlobEnvelope(
        blobBytes,
        item.blobSha256,
        item.plaintextSha256,
        item.encryption,
      );
    },

    saveSharedDocumentUpdate: async (item, newText) => {
      const { vault, signer, relaySync, blossomManager } = get();
      if (!vault || !signer || !relaySync || !blossomManager) return null;

      if (item.permission !== "edit" && item.ownerPubkey !== vault.pubkey) {
        set({ error: "You have read-only permission on this shared document" });
        return null;
      }

      set({ busyMessage: `Encrypting & saving shared "${item.fileName}"...`, error: null });
      try {
        const plaintext = new TextEncoder().encode(newText);
        const encrypted = await encryptBlobEnvelope(plaintext);
        const newVersionId = crypto.randomUUID();

        const uploadHandle = await blossomManager.uploadAndReplicate({
          pubkey: vault.pubkey,
          signer,
          fileId: item.fileId,
          versionId: newVersionId,
          bytes: encrypted.ciphertext,
          expectedSha256: encrypted.blobSha256,
          contentType: "application/octet-stream",
        });

        const verifiedServers = Object.entries(uploadHandle.result?.serverLedger ?? {})
          .filter(([, e]) => e.status === "VERIFIED")
          .map(([url]) => url);

        const inlineBlobBase64 =
          encrypted.ciphertext.byteLength <= 40 * 1024
            ? bytesToBase64(encrypted.ciphertext)
            : undefined;

        if (verifiedServers.length === 0 && !inlineBlobBase64) {
          throw new Error(
            "Could not upload to any configured Blossom server. Add a writable Blossom server in Relays & Blossom.",
          );
        }

        const updatedPayload: ShareGrantPayload = {
          ...item,
          versionId: newVersionId,
          revision: item.revision + 1,
          blobSha256: encrypted.blobSha256,
          plaintextSha256: encrypted.plaintextSha256,
          plaintextSize: plaintext.byteLength,
          encryption: encrypted.encryption,
          blossomServers: Array.from(new Set([...verifiedServers, ...item.blossomServers])),
          inlineBlobBase64,
          updatedBy: vault.pubkey,
          updatedAt: Date.now(),
        };

        const event = await createShareGrantEvent(signer, updatedPayload, item.peerPubkey);
        await relaySync.enqueueAndPublish(vault.pubkey, event);

        const updatedItem: SharedFileItem = {
          ...updatedPayload,
          eventId: event.id,
          peerPubkey: item.peerPubkey,
          direction: item.direction,
        };

        set((state) => ({
          sharedFiles: [
            updatedItem,
            ...state.sharedFiles.filter(
              (s) => !(s.fileId === updatedItem.fileId && s.recipientPubkey === updatedItem.recipientPubkey),
            ),
          ],
        }));

        showToast(`Saved shared "${item.fileName}" (rev ${updatedItem.revision})`);
        return updatedItem;
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
        return null;
      } finally {
        set({ busyMessage: null });
      }
    },

    fetchDocChat: async (fileId, peerPubkey) => {
      const { vault, signer, relaySync } = get();
      if (!vault || !signer || !relaySync) return [];

      const res = await relaySync.fetchEvents(vault.pubkey, {
        kinds: [NOSTRPC_EVENT_KIND],
        "#t": [`${DOC_CHAT_TAG_PREFIX}${fileId}`],
        limit: 100,
      });

      const messages: DocChatMessage[] = [];
      for (const ev of res.events) {
        const decoded = await decodeDocChatEvent(signer, vault.pubkey, peerPubkey, ev);
        if (decoded) messages.push(decoded);
      }

      return messages.sort((a, b) => a.createdAt - b.createdAt);
    },

    sendDocChat: async (fileId, peerPubkey, text) => {
      const { vault, signer, relaySync } = get();
      const trimmed = text.trim();
      if (!vault || !signer || !relaySync || !trimmed) return null;

      try {
        const event = await createDocChatEvent(signer, fileId, peerPubkey, trimmed);
        await relaySync.enqueueAndPublish(vault.pubkey, event);
        return {
          id: event.id,
          fileId,
          senderPubkey: vault.pubkey,
          text: trimmed,
          createdAt: Date.now(),
        };
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
        return null;
      }
    },

    publishDriveFileToNostr: async (file, options) => {
      const { vault, signer, fs, relaySync, blossomManager } = get();
      if (!vault || !signer || !fs || !relaySync || !blossomManager) return;

      const isTextDraft =
        file.mimeType.startsWith("text/") ||
        file.name.endsWith(".md") ||
        file.name.endsWith(".txt");

      set({
        busyMessage: isTextDraft
          ? `Publishing draft "${file.name}" to Nostr...`
          : `Publishing "${file.name}" via Blossom to Nostr...`,
        error: null,
      });

      try {
        if (isTextDraft) {
          const text =
            options?.overrideText ??
            new TextDecoder().decode(await fs.downloadFile(file.id));
          const trimmed = text.trim();
          if (!trimmed) {
            throw new Error("Cannot publish an empty draft");
          }

          const event = await signer.signEvent({
            kind: KIND_TEXT_NOTE,
            created_at: Math.floor(Date.now() / 1000),
            tags: [],
            content: trimmed,
          });
          const handle = await relaySync.enqueueAndPublish(vault.pubkey, event);
          const acked = Object.entries(handle.result?.relayLedger ?? {})
            .filter(([, e]) => e.state === "ACKED")
            .map(([url]) => url);

          const [createdNote] = extractNotesFromEvents(
            [event],
            new Map([[event.id, acked]]),
          );
          if (createdNote) {
            set((state) => ({
              nostrNotes: [
                createdNote,
                ...state.nostrNotes.filter((n) => n.id !== createdNote.id),
              ],
            }));
          }
          showToast(`Published "${file.name}" to Nostr (${acked.length} relay(s))`);
          return;
        }

        // Media / binary file: ensure a public unencrypted copy exists on user's Blossom server
        const versions = await fs.getVersions(file.id);
        const currentVer = versions.find((v) => v.id === file.currentVersionId) ?? versions[0];
        let publicUrl: string | null = null;
        let plaintextHash = currentVer?.plaintextSha256 ?? "";

        if (
          file.visibility === "public" &&
          currentVer &&
          currentVer.blossomServers.length > 0
        ) {
          publicUrl = `${currentVer.blossomServers[0].replace(/\/+$/, "")}/${currentVer.blobSha256}`;
        } else {
          const plaintextBytes = await fs.downloadFile(file.id);
          plaintextHash = await sha256Hex(plaintextBytes);
          const uploadHandle = await blossomManager.uploadAndReplicate({
            pubkey: vault.pubkey,
            signer,
            fileId: file.id,
            versionId: `pub-${crypto.randomUUID()}`,
            bytes: plaintextBytes,
            expectedSha256: plaintextHash,
            contentType: file.mimeType || "application/octet-stream",
          });

          const verifiedServer = Object.entries(uploadHandle.result?.serverLedger ?? {}).find(
            ([, entry]) => entry.status === "VERIFIED",
          )?.[0];

          if (!verifiedServer) {
            throw new Error(
              "Could not upload public copy to any configured Blossom server. Check Relays & Blossom.",
            );
          }
          publicUrl = `${verifiedServer.replace(/\/+$/, "")}/${plaintextHash}`;
        }

        const caption = options?.caption?.trim();
        const content = caption ? `${caption}\n\n${publicUrl}` : publicUrl;

        const imetaTag = ["imeta", `url ${publicUrl}`];
        if (file.mimeType) imetaTag.push(`m ${file.mimeType}`);
        if (plaintextHash) imetaTag.push(`x ${plaintextHash}`);

        const event = await signer.signEvent({
          kind: KIND_TEXT_NOTE,
          created_at: Math.floor(Date.now() / 1000),
          tags: [imetaTag],
          content,
        });

        const handle = await relaySync.enqueueAndPublish(vault.pubkey, event);
        const acked = Object.entries(handle.result?.relayLedger ?? {})
          .filter(([, e]) => e.state === "ACKED")
          .map(([url]) => url);

        const [createdNote] = extractNotesFromEvents(
          [event],
          new Map([[event.id, acked]]),
        );
        const createdMedia = extractMediaItems([event]);

        set((state) => ({
          nostrNotes: createdNote
            ? [createdNote, ...state.nostrNotes.filter((n) => n.id !== createdNote.id)]
            : state.nostrNotes,
          nostrMedia:
            createdMedia.length > 0
              ? [
                  ...createdMedia,
                  ...state.nostrMedia.filter((m) => m.url !== createdMedia[0].url),
                ]
              : state.nostrMedia,
        }));

        showToast(`Posted "${file.name}" to Nostr (${acked.length} relay(s))`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    loadGroupDocs: async () => {
      const { vault, signer, relaySync } = get();
      if (!vault || !signer || !relaySync) return;
      set({ loadingShared: true });
      try {
        const [incoming, outgoing] = await Promise.all([
          relaySync.fetchEvents(vault.pubkey, {
            kinds: [NOSTRPC_EVENT_KIND],
            "#p": [vault.pubkey],
            "#t": [GROUP_INVITE_TAG],
            limit: 100,
          }),
          relaySync.fetchEvents(vault.pubkey, {
            authors: [vault.pubkey],
            kinds: [NOSTRPC_EVENT_KIND],
            "#t": [GROUP_INVITE_TAG],
            limit: 100,
          }),
        ]);

        const seen = new Set<string>();
        const combined = [...incoming.events, ...outgoing.events].filter((ev) => {
          if (seen.has(ev.id)) return false;
          seen.add(ev.id);
          return true;
        });

        const byGroupId = new Map<string, GroupDocItem>();
        for (const ev of combined) {
          const decoded = await decodeGroupInviteEvent(signer, vault.pubkey, ev);
          if (!decoded) continue;
          const prev = byGroupId.get(decoded.groupId);
          const decodedEpoch = decoded.keyEpoch ?? 1;
          const prevEpoch = prev?.keyEpoch ?? 1;

          if (!prev || decodedEpoch > prevEpoch) {
            // Higher keyEpoch (key rotation) authoritatively replaces key and member list
            byGroupId.set(decoded.groupId, { ...decoded, keyEpoch: decodedEpoch });
          } else if (
            decodedEpoch === prevEpoch &&
            (decoded.updatedAt > prev.updatedAt || decoded.members.length > prev.members.length)
          ) {
            const mergedMembers = Array.from(
              new Set([...prev.members, ...decoded.members]),
            );
            byGroupId.set(decoded.groupId, {
              ...decoded,
              keyEpoch: decodedEpoch,
              members: mergedMembers,
            });
          }
        }

        const dismissedGroups = getDismissedSet(`nostrpc_dismissed_groups_${vault.pubkey}`);
        set({
          groupDocs: Array.from(byGroupId.values())
            .filter((g) => !dismissedGroups.has(g.groupId))
            .sort((a, b) => b.updatedAt - a.updatedAt),
        });
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ loadingShared: false });
      }
    },

    shareAsGroupDoc: async (file, recipientInput, permission) => {
      const { vault, signer, fs, relaySync, groupDocs } = get();
      if (!vault || !signer || !fs || !relaySync) return null;

      // If this Drive file already has an active Group Doc, just add the new member to IT!
      const existing = groupDocs.find(
        (g) => g.fileId === file.id && g.ownerPubkey === vault.pubkey,
      );
      if (existing) {
        return get().addGroupDocMember(existing, recipientInput);
      }

      set({ busyMessage: `Creating encrypted group doc for "${file.name}"...`, error: null });
      try {
        const recipientPubkey = resolvePubkeyInput(recipientInput);
        if (recipientPubkey === vault.pubkey) {
          throw new Error("You cannot share a group doc with yourself");
        }

        const initialText = new TextDecoder().decode(await fs.downloadFile(file.id));
        const groupId = crypto.randomUUID();
        const groupKeyBase64 = generateGroupKeyBase64();
        const now = Date.now();
        const members = [vault.pubkey, recipientPubkey];

        // 1. Publish initial rev 1 encrypted with the shared DocGroupKey
        const rev1Event = await createGroupDocRevisionEvent(signer, groupKeyBase64, {
          type: "group_doc_rev",
          groupId,
          revision: 1,
          content: initialText,
          updatedBy: vault.pubkey,
          updatedAt: now,
        });
        await relaySync.enqueueAndPublish(vault.pubkey, rev1Event);

        // 2. Publish NIP-44 wrapped GroupInvitePayload for BOTH owner (self) and recipient
        const invitePayload: GroupInvitePayload = {
          type: "group_invite",
          groupId,
          fileId: file.id,
          fileName: file.name,
          mimeType: file.mimeType,
          ownerPubkey: vault.pubkey,
          groupKeyBase64,
          members,
          permission,
          createdAt: now,
          updatedAt: now,
        };

        const [selfInviteEv, peerInviteEv] = await Promise.all([
          createGroupInviteEvent(signer, invitePayload, vault.pubkey),
          createGroupInviteEvent(signer, invitePayload, recipientPubkey),
        ]);

        await Promise.all([
          relaySync.enqueueAndPublish(vault.pubkey, selfInviteEv),
          relaySync.enqueueAndPublish(vault.pubkey, peerInviteEv),
        ]);

        const created: GroupDocItem = { ...invitePayload, eventId: selfInviteEv.id };
        set((state) => ({
          groupDocs: [created, ...state.groupDocs.filter((g) => g.groupId !== groupId)],
        }));

        showToast(`Created Group Doc "${file.name}" (2 members)`);
        return created;
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
        return null;
      } finally {
        set({ busyMessage: null });
      }
    },

    addGroupDocMember: async (groupDoc, newMemberInput) => {
      const { vault, signer, relaySync } = get();
      if (!vault || !signer || !relaySync) return null;

      set({ busyMessage: `Adding collaborator to "${groupDoc.fileName}"...`, error: null });
      try {
        const newMemberPubkey = resolvePubkeyInput(newMemberInput);
        if (groupDoc.members.includes(newMemberPubkey)) {
          showToast("User is already a member of this group doc");
          return groupDoc;
        }

        const updatedMembers = [...groupDoc.members, newMemberPubkey];
        const updatedPayload: GroupInvitePayload = {
          ...groupDoc,
          members: updatedMembers,
          updatedAt: Date.now(),
        };

        // Wrap and publish updated invite to the new member + existing members
        await Promise.all(
          updatedMembers.map(async (pk) => {
            const ev = await createGroupInviteEvent(signer, updatedPayload, pk);
            await relaySync.enqueueAndPublish(vault.pubkey, ev);
          }),
        );

        const updated: GroupDocItem = { ...groupDoc, ...updatedPayload };
        set((state) => ({
          groupDocs: [
            updated,
            ...state.groupDocs.filter((g) => g.groupId !== updated.groupId),
          ],
        }));

        showToast(`Added collaborator (${updatedMembers.length} total members)`);
        return updated;
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
        return null;
      } finally {
        set({ busyMessage: null });
      }
    },

    fetchGroupDocHistory: async (groupDoc) => {
      const { vault, relaySync } = get();
      if (!vault || !relaySync) return [];

      const res = await relaySync.fetchEvents(vault.pubkey, {
        kinds: [NOSTRPC_EVENT_KIND],
        "#t": [`${GROUP_DOC_TAG_PREFIX}${groupDoc.groupId}`],
        limit: 100,
      });

      const byId = new Map<string, GroupDocRevision>();
      for (const ev of res.events) {
        if (byId.has(ev.id)) continue;
        const decoded = await decodeGroupDocRevisionEvent(groupDoc.groupKeyBase64, ev);
        if (!decoded) continue;
        byId.set(ev.id, decoded);
      }

      return Array.from(byId.values()).sort((a, b) => {
        if (b.revision !== a.revision) return b.revision - a.revision;
        return b.updatedAt - a.updatedAt;
      });
    },

    fetchLatestGroupDocRevision: async (groupDoc) => {
      const history = await get().fetchGroupDocHistory(groupDoc);
      return history[0] ?? null;
    },

    saveGroupDocRevision: async (groupDoc, newContent, nextRevision) => {
      const { vault, signer, relaySync } = get();
      if (!vault || !signer || !relaySync) return null;

      if (groupDoc.permission !== "edit" && groupDoc.ownerPubkey !== vault.pubkey) {
        set({ error: "You have read-only access to this group document" });
        return null;
      }

      set({ busyMessage: `Saving "${groupDoc.fileName}" (rev ${nextRevision})...`, error: null });
      try {
        const now = Date.now();
        const payload = {
          type: "group_doc_rev" as const,
          groupId: groupDoc.groupId,
          revision: nextRevision,
          content: newContent,
          updatedBy: vault.pubkey,
          updatedAt: now,
        };
        const ev = await createGroupDocRevisionEvent(
          signer,
          groupDoc.groupKeyBase64,
          payload,
        );
        await relaySync.enqueueAndPublish(vault.pubkey, ev);
        showToast(`Saved "${groupDoc.fileName}" (rev ${nextRevision})`);
        return { ...payload, eventId: ev.id };
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
        return null;
      } finally {
        set({ busyMessage: null });
      }
    },

    fetchGroupChat: async (groupDoc) => {
      const { vault, relaySync } = get();
      if (!vault || !relaySync) return [];

      const res = await relaySync.fetchEvents(vault.pubkey, {
        kinds: [NOSTRPC_EVENT_KIND],
        "#t": [`${GROUP_CHAT_TAG_PREFIX}${groupDoc.groupId}`],
        limit: 100,
      });

      const messages: GroupChatMessage[] = [];
      for (const ev of res.events) {
        const decoded = await decodeGroupChatEvent(groupDoc.groupKeyBase64, ev);
        if (decoded) messages.push(decoded);
      }
      return messages.sort((a, b) => a.createdAt - b.createdAt);
    },

    sendGroupChat: async (groupDoc, text) => {
      const { vault, signer, relaySync } = get();
      const trimmed = text.trim();
      if (!vault || !signer || !relaySync || !trimmed) return null;

      try {
        const ev = await createGroupChatEvent(
          signer,
          groupDoc.groupId,
          groupDoc.groupKeyBase64,
          trimmed,
        );
        await relaySync.enqueueAndPublish(vault.pubkey, ev);
        return {
          id: ev.id,
          groupId: groupDoc.groupId,
          senderPubkey: vault.pubkey,
          text: trimmed,
          createdAt: Date.now(),
        };
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
        return null;
      }
    },

    deleteGroupDoc: async (groupDoc) => {
      const { vault, signer, relaySync } = get();
      if (!vault || !signer || !relaySync) return;

      const isOwner = groupDoc.ownerPubkey === vault.pubkey;
      set({
        busyMessage: isOwner
          ? `Deleting group doc "${groupDoc.fileName}" (NIP-09)...`
          : `Leaving group doc "${groupDoc.fileName}"...`,
        error: null,
      });

      try {
        let deletedCount = 0;

        // Only the owner issues NIP-09 deletions for the group doc events.
        // Collaborators leaving should NEVER delete shared revisions other members rely on!
        if (isOwner) {
          const [myInvites, myRevs, myChats] = await Promise.all([
            relaySync.fetchEvents(vault.pubkey, {
              authors: [vault.pubkey],
              kinds: [NOSTRPC_EVENT_KIND],
              "#t": [GROUP_INVITE_TAG],
              limit: 100,
            }),
            relaySync.fetchEvents(vault.pubkey, {
              authors: [vault.pubkey],
              kinds: [NOSTRPC_EVENT_KIND],
              "#t": [`${GROUP_DOC_TAG_PREFIX}${groupDoc.groupId}`],
              limit: 100,
            }),
            relaySync.fetchEvents(vault.pubkey, {
              authors: [vault.pubkey],
              kinds: [NOSTRPC_EVENT_KIND],
              "#t": [`${GROUP_CHAT_TAG_PREFIX}${groupDoc.groupId}`],
              limit: 100,
            }),
          ]);

          const eventIdsToDelete = new Set<string>();
          for (const ev of myInvites.events) {
            const dTag = ev.tags.find((t) => t[0] === "d")?.[1] ?? "";
            if (dTag.includes(groupDoc.groupId)) {
              eventIdsToDelete.add(ev.id);
            }
          }
          for (const ev of myRevs.events) eventIdsToDelete.add(ev.id);
          for (const ev of myChats.events) eventIdsToDelete.add(ev.id);
          deletedCount = eventIdsToDelete.size;

          if (eventIdsToDelete.size > 0) {
            const delEvent = await signer.signEvent({
              kind: 5,
              created_at: Math.floor(Date.now() / 1000),
              tags: [
                ...Array.from(eventIdsToDelete).map((id) => ["e", id]),
                ["k", String(NOSTRPC_EVENT_KIND)],
              ],
              content: "NostrPC group document deleted by owner",
            });
            await relaySync.enqueueAndPublish(vault.pubkey, delEvent);
          }
        }

        addDismissedId(`nostrpc_dismissed_groups_${vault.pubkey}`, groupDoc.groupId);
        set((state) => ({
          groupDocs: state.groupDocs.filter((g) => g.groupId !== groupDoc.groupId),
        }));

        showToast(
          isOwner
            ? `Deleted "${groupDoc.fileName}" (NIP-09 sent for ${deletedCount} event(s)). Original Drive file untouched.`
            : `Left "${groupDoc.fileName}". Other members' document & history remain intact.`,
        );
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    deleteSharedFile: async (item) => {
      const { vault, signer, relaySync } = get();
      if (!vault || !signer || !relaySync) return;

      const isOwner = item.ownerPubkey === vault.pubkey;
      set({ busyMessage: `Removing shared file "${item.fileName}"...`, error: null });
      try {
        // Send NIP-09 Kind 5 for our own share grant event(s) for this file + recipient
        const myGrants = await relaySync.fetchEvents(vault.pubkey, {
          authors: [vault.pubkey],
          kinds: [NOSTRPC_EVENT_KIND],
          "#t": [SHARE_TAG],
          limit: 100,
        });

        const matchingIds = myGrants.events
          .filter((ev) => {
            const dTag = ev.tags.find((t) => t[0] === "d")?.[1] ?? "";
            return dTag.includes(item.fileId) && dTag.includes(item.recipientPubkey);
          })
          .map((ev) => ev.id);

        if (matchingIds.length > 0) {
          const delEvent = await signer.signEvent({
            kind: 5,
            created_at: Math.floor(Date.now() / 1000),
            tags: [
              ...matchingIds.map((id) => ["e", id]),
              ["k", String(NOSTRPC_EVENT_KIND)],
            ],
            content: "NostrPC shared file removed",
          });
          await relaySync.enqueueAndPublish(vault.pubkey, delEvent);
        }

        const key = `${item.fileId}:${item.recipientPubkey}`;
        addDismissedId(`nostrpc_dismissed_shared_${vault.pubkey}`, key);
        set((state) => ({
          sharedFiles: state.sharedFiles.filter(
            (s) => `${s.fileId}:${s.recipientPubkey}` !== key,
          ),
        }));

        showToast(
          isOwner
            ? `Unshared "${item.fileName}" (NIP-09 sent). Original Drive file untouched.`
            : `Removed "${item.fileName}" from Shared Docs.`,
        );
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    saveGroupDocToDrive: async (groupDoc, content, revisionNumber) => {
      const { fs, vault, allFolders } = get();
      if (!fs || !vault) return;

      const docsFolder =
        allFolders.find(
          (f) => f.name === "Documents" && f.parentId === vault.rootFolderId,
        ) ?? allFolders.find((f) => f.id === vault.rootFolderId);
      if (!docsFolder) return;

      const dotIdx = groupDoc.fileName.lastIndexOf(".");
      const hasExt = dotIdx > 0 && dotIdx < groupDoc.fileName.length - 1;
      const base = hasExt ? groupDoc.fileName.slice(0, dotIdx) : groupDoc.fileName;
      const ext = hasExt ? groupDoc.fileName.slice(dotIdx) : ".md";
      const snapshotName = `${base} (Group Rev ${revisionNumber})${ext}`;

      set({
        busyMessage: `Saving "${snapshotName}" to My Drive (encrypted on Blossom)...`,
        error: null,
      });
      try {
        await fs.createFile(
          docsFolder.id,
          {
            name: snapshotName,
            bytes: new TextEncoder().encode(content),
            mimeType: groupDoc.mimeType || "text/markdown",
          },
          { visibility: "private", tags: ["group-snapshot"] },
        );
        await get().refreshAll();
        showToast(`Saved "${snapshotName}" to Documents/ (private)`);
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    removeGroupDocMember: async (
      groupDoc,
      memberPubkey,
      currentContent,
      currentRevision,
    ) => {
      const { vault, signer, relaySync } = get();
      if (!vault || !signer || !relaySync) return null;

      if (groupDoc.ownerPubkey !== vault.pubkey) {
        set({ error: "Only the group document owner can remove members and rotate the key." });
        return null;
      }
      if (memberPubkey === groupDoc.ownerPubkey) {
        set({ error: "You cannot remove the owner from the group document." });
        return null;
      }

      set({
        busyMessage: "Removing member & rotating AES-256-GCM DocGroupKey...",
        error: null,
      });
      try {
        const remainingMembers = groupDoc.members.filter((pk) => pk !== memberPubkey);
        const newKey = generateGroupKeyBase64();
        const nextEpoch = (groupDoc.keyEpoch ?? 1) + 1;
        const now = Date.now();

        const rotatedPayload: GroupInvitePayload = {
          type: "group_invite",
          groupId: groupDoc.groupId,
          fileId: groupDoc.fileId,
          fileName: groupDoc.fileName,
          mimeType: groupDoc.mimeType,
          ownerPubkey: groupDoc.ownerPubkey,
          groupKeyBase64: newKey,
          keyEpoch: nextEpoch,
          members: remainingMembers,
          permission: groupDoc.permission,
          createdAt: groupDoc.createdAt,
          updatedAt: now,
        };

        // 1. Send the rotated key ONLY to the remaining members
        await Promise.all(
          remainingMembers.map(async (pk) => {
            const ev = await createGroupInviteEvent(signer, rotatedPayload, pk);
            await relaySync.enqueueAndPublish(vault.pubkey, ev);
          }),
        );

        // 2. Re-encrypt and publish the current document under the rotated key
        const revEvent = await createGroupDocRevisionEvent(signer, newKey, {
          type: "group_doc_rev",
          groupId: groupDoc.groupId,
          revision: currentRevision + 1,
          content: currentContent,
          updatedBy: vault.pubkey,
          updatedAt: now + 1,
        });
        await relaySync.enqueueAndPublish(vault.pubkey, revEvent);

        const updated: GroupDocItem = { ...groupDoc, ...rotatedPayload };
        set((state) => ({
          groupDocs: [
            updated,
            ...state.groupDocs.filter((g) => g.groupId !== updated.groupId),
          ],
        }));

        showToast(
          `Member removed & DocGroupKey rotated to epoch ${nextEpoch} (${remainingMembers.length} member(s) remaining)`,
        );
        return updated;
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
        return null;
      } finally {
        set({ busyMessage: null });
      }
    },

    exportDriveAsZip: async () => {
      const { fs, vault, allFolders } = get();
      if (!fs || !vault) return;

      set({ busyMessage: "Exporting My Drive to portable .zip backup...", error: null });
      try {
        const folderById = new Map(allFolders.map((f) => [f.id, f]));
        const resolveFolderPath = (folderId: string): string => {
          const parts: string[] = [];
          let curr = folderById.get(folderId);
          let guard = 0;
          while (curr && curr.parentId !== null && guard < 32) {
            parts.unshift(curr.name.replace(/[/\\]/g, "_"));
            curr = folderById.get(curr.parentId);
            guard++;
          }
          return parts.join("/");
        };

        const activeFiles = await db.files
          .where("pubkey")
          .equals(vault.pubkey)
          .filter((f) => f.status === "active")
          .toArray();

        const entries: ZipEntry[] = [];
        const manifestFiles: Array<{
          id: string;
          path: string;
          mimeType: string;
          size: number;
          visibility: Visibility;
          tags: string[];
          updatedAt: number;
          exported: boolean;
          error?: string;
        }> = [];

        for (let i = 0; i < activeFiles.length; i++) {
          const file = activeFiles[i];
          set({
            busyMessage: `Exporting (${i + 1}/${activeFiles.length}): ${file.name}...`,
          });
          const folderPath = resolveFolderPath(file.parentId);
          const safeName = file.name.replace(/[/\\]/g, "_");
          const zipPath = folderPath ? `${folderPath}/${safeName}` : safeName;

          try {
            const bytes = await fs.downloadFile(file.id);
            entries.push({
              path: zipPath,
              data: bytes,
              modifiedAt: new Date(file.updatedAt),
            });
            manifestFiles.push({
              id: file.id,
              path: zipPath,
              mimeType: file.mimeType,
              size: bytes.byteLength,
              visibility: file.visibility,
              tags: file.tags,
              updatedAt: file.updatedAt,
              exported: true,
            });
          } catch (err) {
            manifestFiles.push({
              id: file.id,
              path: zipPath,
              mimeType: file.mimeType,
              size: file.size,
              visibility: file.visibility,
              tags: file.tags,
              updatedAt: file.updatedAt,
              exported: false,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        }

        const manifest = {
          app: "NostrPC",
          specVersion: "0.6",
          exportedAt: new Date().toISOString(),
          pubkey: vault.pubkey,
          folderCount: allFolders.length,
          fileCount: activeFiles.length,
          exportedCount: entries.length,
          files: manifestFiles,
        };
        entries.push({
          path: "nostrpc-manifest.json",
          data: new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
          modifiedAt: new Date(),
        });

        const zipBytes = createZipArchive(entries);
        const blob = new Blob([zipBytes], { type: "application/zip" });
        const url = URL.createObjectURL(blob);
        const dateSlug = new Date().toISOString().slice(0, 10);
        const a = document.createElement("a");
        a.href = url;
        a.download = `nostrpc-drive-backup-${dateSlug}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);

        showToast(
          `Exported ${entries.length - 1} file(s) + manifest to nostrpc-drive-backup-${dateSlug}.zip`,
        );
      } catch (err) {
        set({ error: err instanceof Error ? err.message : String(err) });
      } finally {
        set({ busyMessage: null });
      }
    },

    clearMessages: () => set({ error: null, toast: null }),
  };
});
