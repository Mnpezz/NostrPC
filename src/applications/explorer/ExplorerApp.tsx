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
  Lock,
  LogOut,
  PanelLeft,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import type { FileRecord, FolderRecord } from "../../core/types";
import { useNostrPCStore } from "../../state/useNostrPCStore";
import { Sidebar } from "./Sidebar";
import { FileInspector } from "./FileInspector";
import { UploadModal } from "./UploadModal";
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
    uploadFile,
    duplicateFile,
    exportDriveAsZip,
    restoreFromTrash,
    permanentlyDeleteFile,
    resolveConflict,
    clearMessages,
  } = useNostrPCStore();

  const [sidebarOpen, setSidebarOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 768,
  );
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [droppedFile, setDroppedFile] = useState<File | null>(null);
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [copiedNpub, setCopiedNpub] = useState(false);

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

  const selectedFile = files.find((f) => f.id === selectedFileId) ?? null;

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
            className="rounded-md p-1.5 text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition cursor-pointer"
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
              {activeView === "shadow"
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
                onClick={() => setCreatingFolder(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 cursor-pointer"
              >
                <FolderPlus className="h-3.5 w-3.5" />
                New Folder
              </button>
              <button
                type="button"
                onClick={() => {
                  setDroppedFile(null);
                  setUploadModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload File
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
            <div
              onClick={(e) => {
                if (
                  typeof window !== "undefined" &&
                  window.innerWidth < 768 &&
                  (e.target as HTMLElement).closest("button")
                ) {
                  setSidebarOpen(false);
                }
              }}
              className="absolute md:static inset-y-0 left-0 z-30 flex h-full"
            >
              <Sidebar />
            </div>
          </>
        )}

        <main
          className={`flex-1 overflow-y-auto relative ${
            isDragging ? "ring-2 ring-inset ring-indigo-500 bg-indigo-500/5" : ""
          }`}
          onDragOver={(e) => {
            if (activeView !== "explorer") return;
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={(e) => {
            if (activeView !== "explorer") return;
            e.preventDefault();
            setIsDragging(false);
            const f = e.dataTransfer.files?.[0];
            if (f) {
              setDroppedFile(f);
              setUploadModalOpen(true);
            }
          }}
        >
          {activeView === "explorer" && (
            <div className="p-5 space-y-4">
              {creatingFolder && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newFolderName.trim()) {
                      void createFolder(newFolderName.trim(), "private");
                    }
                    setNewFolderName("");
                    setCreatingFolder(false);
                  }}
                  className="flex items-center gap-2 rounded-lg border border-indigo-500/40 bg-slate-900 p-3 max-w-md"
                >
                  <Folder className="h-4 w-4 text-amber-400 shrink-0" />
                  <input
                    type="text"
                    value={newFolderName}
                    onChange={(e) => setNewFolderName(e.target.value)}
                    placeholder="Folder name..."
                    autoFocus
                    className="flex-1 bg-transparent text-sm text-slate-100 focus:outline-none"
                  />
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
                    }}
                    className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-400 cursor-pointer"
                  >
                    Cancel
                  </button>
                </form>
              )}

              {folders.length === 0 && files.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-12 text-center">
                  <p className="text-sm text-slate-300 font-medium">This folder is empty</p>
                  <p className="mt-1 text-xs text-slate-500">
                    Drag and drop a file here, or click Upload File / New Folder above.
                  </p>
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
                      {folders.map((folder) => (
                        <tr
                          key={folder.id}
                          onDoubleClick={() => void openFolder(folder.id)}
                          onClick={() => void openFolder(folder.id)}
                          className="hover:bg-slate-800/50 transition cursor-pointer"
                        >
                          <td className="py-2.5 px-3 sm:px-4 flex items-center gap-2.5 font-medium text-slate-200">
                            <Folder className="h-4 w-4 text-amber-400 shrink-0" />
                            <span className="truncate">{folder.name}</span>
                          </td>
                          <td className="py-2.5 px-4 text-xs text-slate-400 capitalize hidden sm:table-cell">
                            {folder.visibility}
                          </td>
                          <td className="py-2.5 px-3 sm:px-4 text-xs text-slate-500">—</td>
                          <td className="py-2.5 px-4 text-xs text-slate-400 hidden md:table-cell">
                            {new Date(folder.updatedAt).toLocaleString()}
                          </td>
                          <td className="py-2.5 px-3 sm:px-4 text-right text-xs text-slate-600">—</td>
                        </tr>
                      ))}

                      {files.map((file) => {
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

          {activeView === "trash" && (
            <div className="p-6 space-y-4 max-w-4xl">
              <div>
                <h2 className="text-lg font-semibold text-slate-100 flex items-center gap-2">
                  <Trash2 className="h-5 w-5 text-slate-400" />
                  Trash
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Trashed files preserve all versions until you explicitly restore or
                  permanently delete them.
                </p>
              </div>

              {trashFiles.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
                  Trash is empty.
                </div>
              ) : (
                <div className="space-y-2.5">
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

        {activeView === "explorer" && selectedFile && (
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
          initialFile={droppedFile}
          onClose={() => {
            setUploadModalOpen(false);
            setDroppedFile(null);
          }}
          onUpload={uploadFile}
        />
      )}
    </div>
  );
}
