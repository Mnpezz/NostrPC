import { useMemo, useState } from "react";
import { nip19 } from "nostr-tools";
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronRight,
  Copy,
  FilePlus2,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  LayoutGrid,
  Link2,
  List,
  Lock,
  LogOut,
  Menu,
  PanelLeft,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import type { FileRecord, FolderRecord } from "../../core/types";
import { useNostrPCStore } from "../../state/useNostrPCStore";
import { Sidebar } from "./Sidebar";
import { FileInspector } from "./FileInspector";
import { UploadModal } from "./UploadModal";
import { DriveMediaThumbnail } from "./DriveMediaPreview";
import { buildPublicPCShareUrl } from "../../desktop/PublicPCWindow";
import type { NostrMediaItem, NostrNoteItem } from "../../nostr/social/feed";
import type { GroupDocItem } from "../../core/sharing/groupDocs";
import type { SharedFileItem } from "../../core/sharing/sharing";
import { ShadowFilesView } from "./ShadowFilesView";
import { NetworkView } from "./NetworkView";
import { NotesView } from "./NotesView";
import { MediaView } from "./MediaView";
import { RepostsView } from "./RepostsView";
import { SharedWithMeView } from "./SharedWithMeView";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export interface ExplorerAppProps {
  embedded?: boolean;
  onOpenNote?: (note: NostrNoteItem | null) => void;
  onOpenMedia?: (item: NostrMediaItem) => void;
  onNewDriveNote?: (parentFolderId: string) => void;
  onEditDriveFile?: (file: FileRecord) => void;
  onOpenSharedDoc?: (item: SharedFileItem) => void;
  onOpenGroupDoc?: (groupDoc: GroupDocItem) => void;
}

export function ExplorerApp({
  embedded = false,
  onOpenNote,
  onOpenMedia,
  onNewDriveNote,
  onEditDriveFile,
  onOpenSharedDoc,
  onOpenGroupDoc,
}: ExplorerAppProps = {}) {
  const {
    vault,
    authMode,
    activeView,
    currentFolderId,
    allFolders,
    folders,
    files,
    publicFolders,
    publicFiles,
    trashFolders,
    trashFiles,
    selectedFileId,
    conflicts,
    busyMessage,
    error,
    toast,
    logout,
    openFolder,
    selectFile,
    syncNow,
    createFolder,
    uploadFiles,
    duplicateFile,
    exportDriveAsZip,
    restoreFromTrash,
    permanentlyDeleteFile,
    trashFolder,
    restoreFolderFromTrash,
    permanentlyDeleteFolder,
    resolveConflict,
    clearMessages,
  } = useNostrPCStore();

  const [sidebarOpen, setSidebarOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 768,
  );
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<File[]>([]);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [newFolderVisibility, setNewFolderVisibility] = useState<"private" | "public">("private");
  const [publicTargetFolderId, setPublicTargetFolderId] = useState<string>("");
  const [driveViewMode, setDriveViewMode] = useState<"list" | "grid">("list");
  const [driveSearch, setDriveSearch] = useState("");
  const [driveSort, setDriveSort] = useState<"name" | "newest" | "size">("name");
  const [copiedPublicPCLink, setCopiedPublicPCLink] = useState(false);
  const [confirmFolderAction, setConfirmFolderAction] = useState<{
    mode: "trash" | "permanent";
    folder: FolderRecord;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [copiedNpub, setCopiedNpub] = useState(false);

  const { filteredFolders, filteredFiles, filteredPublicFolders, filteredPublicFiles } =
    useMemo(() => {
      const q = driveSearch.trim().toLowerCase();
      const matchFolder = (f: FolderRecord) => !q || f.name.toLowerCase().includes(q);
      const matchFile = (f: FileRecord) =>
        !q ||
        f.name.toLowerCase().includes(q) ||
        f.tags.some((t) => t.toLowerCase().includes(q));

      const sortFolders = (list: FolderRecord[]) =>
        [...list].sort((a, b) =>
          driveSort === "newest"
            ? b.updatedAt - a.updatedAt
            : a.name.localeCompare(b.name),
        );

      const sortFiles = (list: FileRecord[]) =>
        [...list].sort((a, b) => {
          if (driveSort === "newest") return b.updatedAt - a.updatedAt;
          if (driveSort === "size") return b.size - a.size;
          return a.name.localeCompare(b.name);
        });

      return {
        filteredFolders: sortFolders(folders.filter(matchFolder)),
        filteredFiles: sortFiles(files.filter(matchFile)),
        filteredPublicFolders: sortFolders(publicFolders.filter(matchFolder)),
        filteredPublicFiles: sortFiles(publicFiles.filter(matchFile)),
      };
    }, [driveSearch, driveSort, files, folders, publicFiles, publicFolders]);

  const currentFolder = useMemo(
    () => allFolders.find((f) => f.id === currentFolderId) ?? null,
    [allFolders, currentFolderId],
  );

  const { folderPathMap, folderPathOptions } = useMemo(() => {
    const byId = new Map(allFolders.map((f) => [f.id, f]));
    const pathMap = new Map<string, string>();
    for (const f of allFolders) {
      const parts: string[] = [];
      let cursor: FolderRecord | undefined = f;
      const seen = new Set<string>();
      while (cursor && !seen.has(cursor.id)) {
        seen.add(cursor.id);
        parts.unshift(cursor.name);
        cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
      }
      pathMap.set(f.id, parts.join(" / "));
    }
    const options = allFolders
      .map((f) => ({
        id: f.id,
        label:
          f.visibility === "public"
            ? `${pathMap.get(f.id) ?? f.name} (Public)`
            : (pathMap.get(f.id) ?? f.name),
        isRoot: f.id === vault?.rootFolderId,
      }))
      .sort((a, b) => {
        if (a.isRoot !== b.isRoot) return a.isRoot ? -1 : 1;
        return a.label.localeCompare(b.label);
      })
      .map(({ id, label }) => ({ id, label }));
    return { folderPathMap: pathMap, folderPathOptions: options };
  }, [allFolders, vault?.rootFolderId]);

  const myNpub = useMemo(() => {
    if (!vault?.pubkey) return "";
    try {
      return nip19.npubEncode(vault.pubkey);
    } catch {
      return vault.pubkey;
    }
  }, [vault?.pubkey]);

  const breadcrumbs = useMemo(() => {
    const map = new Map(allFolders.map((f) => [f.id, f]));
    const chain: FolderRecord[] = [];
    let cursor = currentFolderId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const node = map.get(cursor);
      if (!node) break;
      chain.unshift(node);
      cursor = node.parentId;
    }
    return chain;
  }, [allFolders, currentFolderId]);

  const selectedFile =
    files.find((f) => f.id === selectedFileId) ??
    publicFiles.find((f) => f.id === selectedFileId) ??
    null;

  return (
    <div
      className={`${
        embedded ? "h-full w-full" : "h-[100dvh] w-screen"
      } flex flex-col bg-slate-950 text-slate-100 overflow-hidden`}
    >
      {/* Top Toolbar */}
      <header className="min-h-12 shrink-0 border-b border-slate-800 bg-slate-900/90 px-3 sm:px-4 py-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            aria-label={sidebarOpen ? "Hide sidebar menu" : "Open sidebar menu"}
            className="md:hidden inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-2.5 py-1.5 text-xs font-semibold text-indigo-200 transition cursor-pointer shrink-0"
          >
            <Menu className="h-4 w-4 text-indigo-300" />
            <span>Menu</span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen((v) => !v)}
            title={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            aria-label={sidebarOpen ? "Hide sidebar" : "Show sidebar"}
            className="hidden md:inline-flex items-center justify-center rounded-md border border-slate-800 bg-slate-900/70 p-1.5 text-slate-300 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer shrink-0"
          >
            <PanelLeft className="h-4 w-4" />
          </button>
          {!embedded && (
            <>
              <span className="font-semibold tracking-tight text-slate-100">NostrPC</span>
              <span className="text-slate-700">|</span>
            </>
          )}

          {/* Breadcrumbs */}
          {activeView === "explorer" ? (
            <nav className="flex items-center gap-1 text-sm overflow-x-auto">
              {breadcrumbs.map((crumb, idx) => (
                <div key={crumb.id} className="flex items-center gap-1 shrink-0">
                  {idx > 0 && <ChevronRight className="h-3.5 w-3.5 text-slate-600" />}
                  <button
                    type="button"
                    onClick={() => void openFolder(crumb.id)}
                    className={`px-1.5 py-0.5 rounded hover:bg-slate-800 transition cursor-pointer ${
                      idx === breadcrumbs.length - 1
                        ? "text-slate-100 font-medium"
                        : "text-slate-400"
                    }`}
                  >
                    {crumb.name}
                  </button>
                </div>
              ))}
            </nav>
          ) : (
            <span className="text-sm font-medium capitalize text-slate-300">
              {activeView === "public_drive"
                ? "Public Drive"
                : activeView === "shadow"
                  ? "Shadow Files"
                  : activeView === "network"
                    ? "Relays & Blossom"
                    : activeView === "notes"
                      ? "Nostr Notes"
                      : activeView === "media"
                        ? "Media Gallery"
                        : activeView}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
          {(activeView === "explorer" || activeView === "public_drive") && (
            <div className="inline-flex rounded-lg border border-slate-700/80 bg-slate-950 p-0.5">
              <button
                type="button"
                onClick={() => setDriveViewMode("list")}
                title="List view"
                className={`rounded-md p-1.5 cursor-pointer ${
                  driveViewMode === "list"
                    ? "bg-slate-800 text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDriveViewMode("grid")}
                title="Photo / Grid view"
                className={`rounded-md p-1.5 cursor-pointer ${
                  driveViewMode === "grid"
                    ? "bg-slate-800 text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {activeView === "public_drive" && (
            <>
              <button
                type="button"
                onClick={() => {
                  setNewFolderVisibility("public");
                  setPublicTargetFolderId(vault?.rootFolderId ?? "");
                  setCreatingFolder(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-1.5 text-xs font-medium text-sky-200 cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                New Public Folder
              </button>
              <button
                type="button"
                onClick={() => {
                  setDroppedFiles([]);
                  setUploadModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Files
              </button>
            </>
          )}
          {activeView === "explorer" && (
            <>
              {onNewDriveNote && currentFolderId && (
                <button
                  type="button"
                  onClick={() => onNewDriveNote(currentFolderId)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  New Note
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setNewFolderVisibility(
                    currentFolder?.visibility === "public" ? "public" : "private",
                  );
                  setCreatingFolder(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                New Folder
              </button>
              <button
                type="button"
                onClick={() => {
                  setDroppedFiles([]);
                  setUploadModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload Files
              </button>
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => void exportDriveAsZip()}
                title="Download a portable offline .zip backup of all files in My Drive"
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 disabled:opacity-50 px-3 py-1.5 text-xs font-medium text-slate-200 cursor-pointer"
              >
                <Archive className="h-3.5 w-3.5 text-amber-400" />
                Export .zip
              </button>
            </>
          )}

          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => void syncNow()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 disabled:opacity-50 px-3 py-1.5 text-xs font-medium text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busyMessage ? "animate-spin" : ""}`} />
            Sync
          </button>

          {vault && (
            <button
              type="button"
              onClick={async () => {
                let npub = vault.pubkey;
                try {
                  npub = nip19.npubEncode(vault.pubkey);
                } catch {
                  // fallback
                }
                try {
                  await navigator.clipboard.writeText(npub);
                  setCopiedNpub(true);
                  setTimeout(() => setCopiedNpub(false), 2000);
                } catch {
                  window.prompt("Copy your Nostr npub:", npub);
                }
              }}
              title="Click to copy your full npub"
              className="hidden md:flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950 hover:bg-slate-800 px-2.5 py-1 text-[11px] font-mono text-slate-300 transition cursor-pointer"
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  authMode === "nip07" ? "bg-emerald-400" : "bg-amber-400"
                }`}
              />
              <span>{copiedNpub ? "Copied npub!" : `${myNpub.slice(0, 12)}…`}</span>
              {copiedNpub ? (
                <Check className="h-3 w-3 text-emerald-400" />
              ) : (
                <Copy className="h-3 w-3 text-slate-500" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={logout}
            title="Lock vault & sign out"
            className="rounded-lg border border-slate-800 hover:bg-slate-800 p-1.5 text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Status / Error / Toast banner */}
      {(busyMessage || error || toast) && (
        <div
          className={`px-4 py-2 text-xs flex items-center justify-between border-b ${
            error
              ? "bg-rose-500/10 border-rose-500/30 text-rose-200"
              : busyMessage
                ? "bg-indigo-500/10 border-indigo-500/30 text-indigo-200"
                : "bg-emerald-500/10 border-emerald-500/30 text-emerald-200"
          }`}
        >
          <span>{error ?? busyMessage ?? toast}</span>
          {(error || toast) && (
            <button
              type="button"
              onClick={clearMessages}
              className="underline opacity-75 hover:opacity-100 cursor-pointer"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* Main Body */}
      <div className="flex-1 flex min-h-0 relative">
        {sidebarOpen && (
          <>
            <div
              onClick={() => setSidebarOpen(false)}
              className="md:hidden fixed inset-0 z-20 bg-black/50 backdrop-blur-[1px]"
            />
            <div className="absolute md:static inset-y-0 left-0 z-30 flex h-full">
              <Sidebar
                onNavigate={() => {
                  if (typeof window !== "undefined" && window.innerWidth < 768) {
                    setSidebarOpen(false);
                  }
                }}
              />
            </div>
          </>
        )}

        <main
          className={`flex-1 overflow-y-auto relative ${
            isDragging ? "ring-2 ring-inset ring-indigo-500 bg-indigo-500/5" : ""
          }`}
          onDragOver={(e) => {
            if (activeView !== "explorer" && activeView !== "public_drive") return;
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            if (activeView !== "explorer" && activeView !== "public_drive") return;
            e.preventDefault();
            setIsDragging(false);
            const dropped = Array.from(e.dataTransfer.files ?? []);
            if (dropped.length > 0) {
              setDroppedFiles(dropped);
              setUploadModalOpen(true);
            }
          }}
        >
          {activeView === "explorer" && (
            <div className="p-5 space-y-4">
              {currentFolder?.visibility === "public" && (
                <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3.5 py-2 text-xs text-sky-200 flex items-center gap-2">
                  <Globe className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                  <span>
                    <strong>Public Folder</strong> — visible on your Public PC. New uploads and
                    notes here default to Public (you can still switch individual items to Private).
                  </span>
                </div>
              )}

              {creatingFolder && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newFolderName.trim()) {
                      void createFolder(newFolderName.trim(), newFolderVisibility);
                    }
                    setNewFolderName("");
                    setNewFolderVisibility("private");
                    setCreatingFolder(false);
                  }}
                  className="flex flex-wrap items-center gap-2 rounded-lg border border-indigo-500/40 bg-slate-900 p-3 max-w-xl"
                >
                  <Folder
                    className={`h-4 w-4 shrink-0 ${
                      newFolderVisibility === "public" ? "text-sky-400" : "text-amber-400"
                    }`}
                  />
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Folder name..."
                    autoFocus
                    className="flex-1 min-w-36 bg-transparent text-sm text-slate-100 focus:outline-none"
                  />
                  <div className="inline-flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setNewFolderVisibility("private")}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 cursor-pointer ${
                        newFolderVisibility === "private"
                          ? "bg-slate-800 text-emerald-300 font-medium"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <Lock className="h-3 w-3" />
                      Private
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewFolderVisibility("public")}
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 cursor-pointer ${
                        newFolderVisibility === "public"
                          ? "bg-sky-600 text-white font-medium"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <Globe className="h-3 w-3" />
                      Public
                    </button>
                  </div>
                  <button
                    type="submit"
                    className="rounded bg-indigo-600 px-3 py-1 text-xs font-medium text-white cursor-pointer"
                  >
                    Create
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingFolder(false);
                      setNewFolderName("");
                      setNewFolderVisibility("private");
                    }}
                    className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-400 cursor-pointer"
                  >
                    Cancel
                  </button>
                </form>
              )}

              {(folders.length > 0 || files.length > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-44 max-w-xs">
                    <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={driveSearch}
                      onChange={(e) => setDriveSearch(e.target.value)}
                      placeholder="Search files & folders..."
                      className="w-full rounded-lg border border-slate-800 bg-slate-900/90 pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <span>Sort:</span>
                    <select
                      value={driveSort}
                      onChange={(e) =>
                        setDriveSort(e.target.value as "name" | "newest" | "size")
                      }
                      aria-label="Sort Drive items"
                      className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-indigo-500"
                    >
                      <option value="name">Name</option>
                      <option value="newest">Newest</option>
                      <option value="size">Largest</option>
                    </select>
                  </div>
                </div>
              )}

              {folders.length === 0 && files.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-12 text-center">
                  <p className="text-sm text-slate-300 font-medium">This folder is empty</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Drag and drop files here, or click Upload Files / New Folder above.
                  </p>
                </div>
              ) : filteredFolders.length === 0 && filteredFiles.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-xs text-slate-400">
                  No files or folders match &ldquo;{driveSearch}&rdquo;.
                </div>
              ) : driveViewMode === "grid" ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                  {filteredFolders.map((folder) => (
                    <div
                      key={folder.id}
                      onClick={() => void openFolder(folder.id)}
                      className="group relative rounded-xl border border-slate-800/80 bg-slate-900/50 hover:bg-slate-800/70 hover:border-indigo-500/40 overflow-hidden cursor-pointer transition"
                    >
                      <div className="aspect-square w-full bg-slate-950/70 flex flex-col items-center justify-center gap-1.5">
                        <Folder
                          className={`h-10 w-10 ${
                            folder.visibility === "public" ? "text-sky-400" : "text-amber-400"
                          }`}
                        />
                        {folder.visibility === "public" && (
                          <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                            <Globe className="h-2.5 w-2.5" />
                            Public
                          </span>
                        )}
                      </div>
                      <div className="p-2.5 flex items-center justify-between gap-1">
                        <span className="text-xs font-medium text-slate-200 truncate">
                          {folder.name}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmFolderAction({ mode: "trash", folder });
                          }}
                          title="Move folder to Trash"
                          className="rounded p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {filteredFiles.map((file) => {
                    const isSelected = file.id === selectedFileId;
                    return (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => void selectFile(file.id)}
                        className={`rounded-xl border overflow-hidden text-left transition cursor-pointer ${
                          isSelected
                            ? "border-indigo-500 ring-1 ring-indigo-500/60 bg-indigo-500/10"
                            : "border-slate-800/80 bg-slate-900/50 hover:border-indigo-500/40"
                        }`}
                      >
                        <DriveMediaThumbnail file={file} />
                        <div className="p-2 space-y-0.5">
                          <div className="text-xs font-medium text-slate-200 truncate">
                            {file.name}
                          </div>
                          <div className="text-[10px] text-slate-500 flex items-center justify-between gap-1">
                            <span className="capitalize">{file.visibility}</span>
                            <span>{formatBytes(file.size)}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-slate-800 overflow-hidden bg-slate-900/40">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-800 bg-slate-900/80 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="py-2.5 px-3 sm:px-4 font-medium">Name</th>
                        <th className="py-2.5 px-4 font-medium hidden sm:table-cell">Privacy</th>
                        <th className="py-2.5 px-3 sm:px-4 font-medium">Size</th>
                        <th className="py-2.5 px-4 font-medium hidden md:table-cell">Modified</th>
                        <th className="py-2.5 px-3 sm:px-4 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {filteredFolders.map((folder) => (
                        <tr
                          key={folder.id}
                          onDoubleClick={() => void openFolder(folder.id)}
                          onClick={() => void openFolder(folder.id)}
                          className="hover:bg-slate-800/50 transition cursor-pointer"
                        >
                          <td className="py-2.5 px-3 sm:px-4 flex items-center gap-2.5 font-medium text-slate-200">
                            <Folder
                              className={`h-4 w-4 shrink-0 ${
                                folder.visibility === "public" ? "text-sky-400" : "text-amber-400"
                              }`}
                            />
                            <span className="truncate">{folder.name}</span>
                            {folder.visibility === "public" && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 shrink-0">
                                <Globe className="h-2.5 w-2.5" />
                                Public
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-400 capitalize hidden sm:table-cell">
                            {folder.visibility}
                          </td>
                          <td className="py-2.5 px-3 sm:px-4 text-xs text-slate-500">—</td>
                          <td className="py-2.5 px-4 text-xs text-slate-400 hidden md:table-cell">
                            {new Date(folder.updatedAt).toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 sm:px-4 text-right">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setConfirmFolderAction({ mode: "trash", folder });
                              }}
                              title="Move folder to Trash"
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/70 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 px-2 py-1 text-[11px] text-slate-400 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              <span className="hidden sm:inline">Trash</span>
                            </button>
                          </td>
                        </tr>
                      ))}

                      {filteredFiles.map((file) => {
                        const isSelected = file.id === selectedFileId;
                        const VisIcon =
                          file.visibility === "private"
                            ? Lock
                            : file.visibility === "shared"
                              ? Users
                              : Globe;
                        return (
                          <tr
                            key={file.id}
                            onClick={() => void selectFile(file.id)}
                            className={`transition cursor-pointer ${
                              isSelected
                                ? "bg-indigo-500/15"
                                : "hover:bg-slate-800/50"
                            }`}
                          >
                            <td className="py-2.5 px-3 sm:px-4 flex items-center gap-2.5 text-slate-200 max-w-[180px] sm:max-w-none">
                              <FileText className="h-4 w-4 text-indigo-400 shrink-0" />
                              <span className="truncate">{file.name}</span>
                              {file.tags.length > 0 && (
                                <span className="hidden sm:inline text-[10px] text-slate-500">
                                  #{file.tags[0]}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-slate-400 hidden sm:table-cell">
                              <span className="inline-flex items-center gap-1 capitalize">
                                <VisIcon className="h-3 w-3" />
                                {file.visibility}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 sm:px-4 text-xs text-slate-400 whitespace-nowrap">
                              {formatBytes(file.size)}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-slate-400 hidden md:table-cell">
                              {new Date(file.updatedAt).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 sm:px-4 text-right">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void duplicateFile(file.id);
                                }}
                                title="Create an independent copy in this folder"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/70 hover:bg-slate-800 px-2 py-1 text-[11px] text-slate-300 cursor-pointer"
                              >
                                <Copy className="h-3 w-3" />
                                Copy
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeView === "public_drive" && (
            <div className="p-5 space-y-4">
              <div className="rounded-xl border border-sky-500/30 bg-sky-500/10 px-4 py-3 text-xs text-sky-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Globe className="h-4 w-4 text-sky-400 shrink-0" />
                  <span>
                    <strong>Public Drive (Blossom)</strong> — everything here is unencrypted on
                    Blossom and visible to anyone who opens your <strong>Public PC</strong>.
                  </span>
                </div>
                {vault?.pubkey && (
                  <button
                    type="button"
                    onClick={async () => {
                      const shareUrl = buildPublicPCShareUrl(vault.pubkey);
                      try {
                        await navigator.clipboard.writeText(shareUrl);
                        setCopiedPublicPCLink(true);
                        setTimeout(() => setCopiedPublicPCLink(false), 2000);
                      } catch {
                        window.prompt("Copy your Public PC link:", shareUrl);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-500/20 hover:bg-sky-500/30 px-2.5 py-1 text-xs font-medium text-sky-100 cursor-pointer shrink-0"
                  >
                    {copiedPublicPCLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-300" />
                        Copied Public PC Link!
                      </>
                    ) : (
                      <>
                        <Link2 className="h-3.5 w-3.5" />
                        Copy Public PC Link
                      </>
                    )}
                  </button>
                )}
              </div>

              {creatingFolder && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newFolderName.trim()) {
                      void createFolder(
                        newFolderName.trim(),
                        "public",
                        publicTargetFolderId || vault?.rootFolderId,
                      );
                    }
                    setNewFolderName("");
                    setNewFolderVisibility("private");
                    setCreatingFolder(false);
                  }}
                  className="rounded-lg border border-sky-500/40 bg-slate-900 p-3 max-w-xl space-y-2.5"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <Folder className="h-4 w-4 text-sky-400 shrink-0" />
                    <input
                      type="text"
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="Public folder name..."
                      autoFocus
                      className="flex-1 min-w-36 bg-transparent text-sm text-slate-100 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded bg-sky-600 hover:bg-sky-500 px-3 py-1 text-xs font-medium text-white cursor-pointer"
                    >
                      Create
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingFolder(false);
                        setNewFolderName("");
                      }}
                      className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-400 cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <label htmlFor="public-folder-parent" className="shrink-0">
                      Create in:
                    </label>
                    <select
                      id="public-folder-parent"
                      value={publicTargetFolderId || vault?.rootFolderId || ""}
                      onChange={(e) => setPublicTargetFolderId(e.target.value)}
                      className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
                    >
                      {folderPathOptions.map((opt) => (
                        <option key={opt.id} value={opt.id}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </form>
              )}

              {(publicFolders.length > 0 || publicFiles.length > 0) && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-44 max-w-xs">
                    <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-2" />
                    <input
                      type="text"
                      value={driveSearch}
                      onChange={(e) => setDriveSearch(e.target.value)}
                      placeholder="Search public files & folders..."
                      className="w-full rounded-lg border border-slate-800 bg-slate-900/90 pl-8 pr-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
                    />
                  </div>
                  <div className="flex items-center gap-1.5 text-xs text-slate-400">
                    <span>Sort:</span>
                    <select
                      value={driveSort}
                      onChange={(e) =>
                        setDriveSort(e.target.value as "name" | "newest" | "size")
                      }
                      aria-label="Sort Public Drive items"
                      className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-1 text-xs text-slate-200 focus:outline-none focus:border-sky-500"
                    >
                      <option value="name">Name</option>
                      <option value="newest">Newest</option>
                      <option value="size">Largest</option>
                    </select>
                  </div>
                </div>
              )}

              {publicFolders.length === 0 && publicFiles.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center space-y-2">
                  <Globe className="h-7 w-7 text-sky-400/70 mx-auto" />
                  <p className="text-sm text-slate-300 font-medium">
                    No public Blossom files or folders yet
                  </p>
                  <p className="text-xs text-slate-500 max-w-md mx-auto">
                    Click <strong>Upload Files</strong> or <strong>New Public Folder</strong>{" "}
                    above to publish files directly to Blossom and your Public PC.
                  </p>
                </div>
              ) : filteredPublicFolders.length === 0 && filteredPublicFiles.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-xs text-slate-400">
                  No public items match &ldquo;{driveSearch}&rdquo;.
                </div>
              ) : driveViewMode === "grid" ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
                  {filteredPublicFolders.map((folder) => (
                    <div
                      key={folder.id}
                      onClick={() => void openFolder(folder.id)}
                      className="rounded-xl border border-slate-800/80 bg-slate-900/50 hover:bg-slate-800/70 hover:border-sky-500/40 overflow-hidden cursor-pointer transition"
                    >
                      <div className="aspect-square w-full bg-slate-950/70 flex flex-col items-center justify-center gap-1.5">
                        <Folder className="h-10 w-10 text-sky-400" />
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                          <Globe className="h-2.5 w-2.5" />
                          Public
                        </span>
                      </div>
                      <div className="p-2.5 flex items-center justify-between gap-1">
                        <span className="text-xs font-medium text-slate-200 truncate">
                          {folder.name}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setConfirmFolderAction({ mode: "trash", folder });
                          }}
                          title="Move folder to Trash"
                          className="rounded p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer shrink-0"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  {filteredPublicFiles.map((file) => {
                    const isSelected = file.id === selectedFileId;
                    return (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => void selectFile(file.id)}
                        className={`rounded-xl border overflow-hidden text-left transition cursor-pointer ${
                          isSelected
                            ? "border-sky-500 ring-1 ring-sky-500/60 bg-sky-500/10"
                            : "border-slate-800/80 bg-slate-900/50 hover:border-sky-500/40"
                        }`}
                      >
                        <DriveMediaThumbnail file={file} />
                        <div className="p-2 space-y-0.5">
                          <div className="text-xs font-medium text-slate-200 truncate">
                            {file.name}
                          </div>
                          <div className="text-[10px] text-slate-500 flex items-center justify-between gap-1">
                            <span>Public</span>
                            <span>{formatBytes(file.size)}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-xl border border-slate-800 overflow-hidden bg-slate-900/40">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-800 bg-slate-900/80 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="py-2.5 px-3 sm:px-4 font-medium">Name</th>
                        <th className="py-2.5 px-3 sm:px-4 font-medium hidden sm:table-cell">
                          Location
                        </th>
                        <th className="py-2.5 px-3 sm:px-4 font-medium">Size</th>
                        <th className="py-2.5 px-4 font-medium hidden md:table-cell">Modified</th>
                        <th className="py-2.5 px-3 sm:px-4 font-medium text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {filteredPublicFolders.map((folder) => {
                        const parentLocation = folder.parentId
                          ? (folderPathMap.get(folder.parentId) ?? "My Drive")
                          : "My Drive";
                        return (
                          <tr
                            key={folder.id}
                            onClick={() => void openFolder(folder.id)}
                            className="hover:bg-slate-800/50 transition cursor-pointer"
                          >
                            <td className="py-2.5 px-3 sm:px-4 flex items-center gap-2.5 font-medium text-slate-200">
                              <Folder className="h-4 w-4 text-sky-400 shrink-0" />
                              <span className="truncate">{folder.name}</span>
                              <span className="inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300 shrink-0">
                                <Globe className="h-2.5 w-2.5" />
                                Public
                              </span>
                            </td>
                            <td className="py-2.5 px-3 sm:px-4 text-xs text-slate-400 hidden sm:table-cell truncate max-w-44">
                              {parentLocation}
                            </td>
                            <td className="py-2.5 px-3 sm:px-4 text-xs text-slate-500">—</td>
                            <td className="py-2.5 px-4 text-xs text-slate-400 hidden md:table-cell">
                              {new Date(folder.updatedAt).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 sm:px-4 text-right">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setConfirmFolderAction({ mode: "trash", folder });
                                }}
                                title="Move folder to Trash"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900/70 hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 px-2 py-1 text-[11px] text-slate-400 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                                <span className="hidden sm:inline">Trash</span>
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredPublicFiles.map((file) => {
                        const isSelected = file.id === selectedFileId;
                        const parentLocation = folderPathMap.get(file.parentId) ?? "My Drive";
                        return (
                          <tr
                            key={file.id}
                            onClick={() => void selectFile(file.id)}
                            className={`transition cursor-pointer ${
                              isSelected ? "bg-sky-500/15" : "hover:bg-slate-800/50"
                            }`}
                          >
                            <td className="py-2.5 px-3 sm:px-4 flex items-center gap-2.5 text-slate-200 max-w-[200px] sm:max-w-none">
                              <FileText className="h-4 w-4 text-sky-400 shrink-0" />
                              <span className="truncate">{file.name}</span>
                            </td>
                            <td className="py-2.5 px-3 sm:px-4 text-xs text-slate-400 hidden sm:table-cell truncate max-w-44">
                              {parentLocation}
                            </td>
                            <td className="py-2.5 px-3 sm:px-4 text-xs text-slate-400 whitespace-nowrap">
                              {formatBytes(file.size)}
                            </td>
                            <td className="py-2.5 px-4 text-xs text-slate-400 hidden md:table-cell">
                              {new Date(file.updatedAt).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 sm:px-4 text-right text-xs text-slate-600">
                              —
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {activeView === "trash" && (
            <div className="p-6 space-y-4 max-w-4xl">
              <div>
                <h2 className="text-lg font-semibold text-slate-100 flex items-center gap-2">
                  <Trash2 className="h-5 w-5 text-slate-400" />
                  Trash
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Trashed folders and files stay here until you explicitly restore or
                  permanently delete them.
                </p>
              </div>

              {trashFolders.length === 0 && trashFiles.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
                  Trash is empty.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {trashFolders.map((folder) => (
                    <div
                      key={folder.id}
                      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5">
                        <Folder
                          className={`h-4 w-4 shrink-0 ${
                            folder.visibility === "public" ? "text-sky-400" : "text-amber-400"
                          }`}
                        />
                        <div>
                          <div className="text-sm font-medium text-slate-200">{folder.name}</div>
                          <div className="text-xs text-slate-500">
                            Folder · {folder.visibility}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void restoreFolderFromTrash(folder.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmFolderAction({ mode: "permanent", folder })}
                          className="rounded-lg border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-3 py-1.5 text-xs text-rose-200 cursor-pointer"
                        >
                          Delete Forever
                        </button>
                      </div>
                    </div>
                  ))}
                  {trashFiles.map((file) => (
                    <div
                      key={file.id}
                      className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div>
                        <div className="text-sm font-medium text-slate-200">{file.name}</div>
                        <div className="text-xs text-slate-500">
                          {formatBytes(file.size)} · {file.visibility}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void restoreFromTrash(file.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Restore
                        </button>
                        <button
                          type="button"
                          onClick={() => void permanentlyDeleteFile(file.id, "metadata_only")}
                          className="rounded-lg border border-amber-500/30 bg-amber-500/10 hover:bg-amber-500/20 px-3 py-1.5 text-xs text-amber-200 cursor-pointer"
                        >
                          Delete Metadata Only
                        </button>
                        <button
                          type="button"
                          onClick={() => void permanentlyDeleteFile(file.id, "all")}
                          className="rounded-lg border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-3 py-1.5 text-xs text-rose-200 cursor-pointer"
                        >
                          Permanently Delete All
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeView === "shared" && (
            <SharedWithMeView
              onOpenSharedDoc={onOpenSharedDoc}
              onOpenGroupDoc={onOpenGroupDoc}
            />
          )}
          {activeView === "notes" && <NotesView mode="notes" onOpenNote={onOpenNote} />}
          {activeView === "replies" && <NotesView mode="replies" onOpenNote={onOpenNote} />}
          {activeView === "reposts" && <RepostsView />}
          {activeView === "media" && <MediaView onOpenMedia={onOpenMedia} />}
          {activeView === "shadow" && <ShadowFilesView />}
          {activeView === "network" && <NetworkView />}

          {activeView === "conflicts" && (
            <div className="p-6 space-y-4 max-w-4xl">
              <div>
                <h2 className="text-lg font-semibold text-slate-100 flex items-center gap-2">
                  <AlertTriangle className="h-5 w-5 text-amber-400" />
                  Sync Conflicts
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  When concurrent offline edits diverge, NostrPC preserves all versions so
                  nothing is silently overwritten.
                </p>
              </div>
              {conflicts.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
                  No unresolved conflicts.
                </div>
              ) : (
                <div className="space-y-3">
                  {conflicts.map((c) => (
                    <div
                      key={c.id}
                      className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 flex items-center justify-between gap-4"
                    >
                      <div className="text-xs space-y-1">
                        <div className="font-semibold text-amber-200">
                          {c.reason === "version_divergence"
                            ? "Concurrent File Edit Divergence"
                            : "Folder Move Cycle Prevented"}
                        </div>
                        <div className="text-slate-400 font-mono">
                          Entity: {c.entityType} {c.entityId.slice(0, 12)}… · Local:{" "}
                          {c.localRef.slice(0, 10)}… · Remote: {c.remoteRef.slice(0, 10)}…
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void resolveConflict(c.id)}
                        className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
                      >
                        Mark Resolved
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </main>

        {(activeView === "explorer" || activeView === "public_drive") && selectedFile && (
          <div className="absolute md:static inset-0 md:inset-auto z-20 flex justify-end bg-slate-950/95 md:bg-transparent">
            <FileInspector
              file={selectedFile}
              onEditFile={onEditDriveFile}
              onOpenSharedDoc={onOpenSharedDoc}
              onOpenGroupDoc={onOpenGroupDoc}
            />
          </div>
        )}
      </div>

      {uploadModalOpen && (
        <UploadModal
          initialFiles={droppedFiles}
          defaultVisibility={
            activeView === "public_drive" || currentFolder?.visibility === "public"
              ? "public"
              : "private"
          }
          folderOptions={activeView === "public_drive" ? folderPathOptions : undefined}
          defaultFolderId={vault?.rootFolderId}
          onClose={() => {
            setUploadModalOpen(false);
            setDroppedFiles([]);
          }}
          onUpload={uploadFiles}
        />
      )}

      {confirmFolderAction && (
        <div
          onClick={() => setConfirmFolderAction(null)}
          className="fixed inset-0 z-50 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-sm w-full rounded-xl border border-slate-700 bg-slate-900 p-5 shadow-2xl space-y-4"
          >
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
                <Trash2 className="h-4 w-4 text-rose-400 shrink-0" />
                {confirmFolderAction.mode === "trash"
                  ? "Move folder to Trash?"
                  : "Permanently delete folder?"}
              </h3>
              <p className="text-xs text-slate-400 leading-relaxed">
                {confirmFolderAction.mode === "trash" ? (
                  <>
                    Move <strong className="text-slate-200">{confirmFolderAction.folder.name}</strong>{" "}
                    and all subfolders and files inside it to Trash? You can restore them later
                    from Trash.
                  </>
                ) : (
                  <>
                    Permanently delete{" "}
                    <strong className="text-slate-200">{confirmFolderAction.folder.name}</strong>{" "}
                    and all files inside it? This issues NIP-09 and Blossom deletion requests and
                    cannot be undone.
                  </>
                )}
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmFolderAction(null)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const action = confirmFolderAction;
                  setConfirmFolderAction(null);
                  if (action.mode === "trash") {
                    void trashFolder(action.folder.id);
                  } else {
                    void permanentlyDeleteFolder(action.folder.id);
                  }
                }}
                className="rounded-lg bg-rose-600 hover:bg-rose-500 px-3.5 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                {confirmFolderAction.mode === "trash" ? "Move to Trash" : "Delete Forever"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
