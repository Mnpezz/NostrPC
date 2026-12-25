import {
  AlertTriangle,
  Folder,
  Ghost,
  Globe,
  HardDrive,
  Image as ImageIcon,
  MessageSquareReply,
  MessageSquareText,
  Radio,
  Repeat2,
  Trash2,
  Users,
} from "lucide-react";
import type { FolderRecord } from "../../core/types";
import { InfoTip } from "../../shared/InfoTip";
import { useNostrPCStore } from "../../state/useNostrPCStore";

function FolderTreeItem({
  folder,
  allFolders,
  depth,
  onNavigate,
}: {
  folder: FolderRecord;
  allFolders: FolderRecord[];
  depth: number;
  onNavigate?: () => void;
}) {
  const { currentFolderId, activeView, openFolder } = useNostrPCStore();
  const isSelected = activeView === "explorer" && currentFolderId === folder.id;
  const children = allFolders
    .filter((f) => f.parentId === folder.id)
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <div>
      <button
        type="button"
        onClick={() => {
          void openFolder(folder.id);
          onNavigate?.();
        }}
        style={{ paddingLeft: `${12 + depth * 14}px` }}
        className={`w-full flex items-center gap-2 pr-3 py-1.5 rounded-md text-left text-sm transition cursor-pointer ${
          isSelected
            ? "bg-indigo-500/20 text-indigo-200 font-medium"
            : "text-slate-300 hover:bg-slate-800/80"
        }`}
      >
        {depth === 0 ? (
          <HardDrive className="h-4 w-4 text-indigo-400 shrink-0" />
        ) : (
          <Folder
            className={`h-4 w-4 shrink-0 ${
              folder.visibility === "public" ? "text-sky-400" : "text-amber-400/90"
            }`}
          />
        )}
        <span className="truncate">{folder.name}</span>
      </button>
      {children.map((child) => (
        <FolderTreeItem
          key={child.id}
          folder={child}
          allFolders={allFolders}
          depth={depth + 1}
          onNavigate={onNavigate}
        />
      ))}
    </div>
  );
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const {
    vault,
    allFolders,
    publicFolders,
    publicFiles,
    activeView,
    setActiveView,
    trashFolders,
    trashFiles,
    deletions,
    conflicts,
    relays,
    nostrNotes,
    nostrReposts,
    nostrMedia,
    sharedFiles,
    groupDocs,
  } = useNostrPCStore();

  const navigateView = (view: typeof activeView) => {
    setActiveView(view);
    onNavigate?.();
  };

  const rootFolder = allFolders.find((f) => f.id === vault?.rootFolderId);
  const activeShadows = deletions.filter(
    (d) => d.state !== "ARCHIVED" && d.state !== "FULLY_RESOLVED",
  ).length;
  const connectedRelays = relays.filter((r) => r.status === "connected").length;
  const rootNotesCount = nostrNotes.filter((n) => !n.isReply).length;
  const repliesCount = nostrNotes.filter((n) => n.isReply).length;
  const totalSharedCount = groupDocs.length + sharedFiles.length;
  const totalPublicDriveCount = publicFolders.length + publicFiles.length;
  const totalTrashCount = trashFolders.length + trashFiles.length;

  return (
    <aside className="w-60 shrink-0 border-r border-slate-800 bg-slate-900/60 flex flex-col justify-between p-3 select-none">
      <div className="space-y-4 overflow-y-auto">
        <div>
          <div className="px-2 pb-1.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>My Drive (Encrypted)</span>
            <InfoTip
              title="My Drive (Encrypted)"
              description="Your private NostrPC cloud drive. Personal notes and uploaded files are encrypted locally with AES-256-GCM before storing on Blossom, with full version history."
            />
          </div>
          {rootFolder ? (
            <FolderTreeItem
              folder={rootFolder}
              allFolders={allFolders}
              depth={0}
              onNavigate={onNavigate}
            />
          ) : (
            <div className="px-2 py-1 text-xs text-slate-500">Loading tree...</div>
          )}

          <div
            onClick={() => navigateView("shared")}
            className={`mt-1 w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition cursor-pointer ${
              activeView === "shared"
                ? "bg-indigo-500/20 text-indigo-200 font-medium"
                : "text-slate-300 hover:bg-slate-800/80"
            }`}
          >
            <span className="flex items-center gap-2">
              <Users className="h-4 w-4 text-indigo-400" />
              Shared Docs
              <InfoTip
                title="Shared & Group Documents"
                description="Multi-person encrypted documents & group chats. Share a file with multiple people to collaborate in one shared room."
              />
            </span>
            {totalSharedCount > 0 && (
              <span className="text-xs rounded-full bg-indigo-500/20 text-indigo-300 px-2 py-0.5">
                {totalSharedCount}
              </span>
            )}
          </div>
        </div>

        <div className="border-t border-slate-800/80 pt-3 space-y-1">
          <div className="px-2 pb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <span>Nostr Library (Public)</span>
            <InfoTip
              title="Nostr Library (Public)"
              description="Your public Blossom Drive files and folders, plus virtual folders populated from your public Nostr posts, replies, reposts, and media."
            />
          </div>

          <div
            onClick={() => navigateView("public_drive")}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition cursor-pointer ${
              activeView === "public_drive"
                ? "bg-sky-500/20 text-sky-100 font-medium"
                : "text-slate-300 hover:bg-slate-800/80"
            }`}
          >
            <span className="flex items-center gap-2">
              <Globe className="h-4 w-4 text-sky-400" />
              Public Drive
              <InfoTip
                title="Public Drive (Blossom)"
                description="All public Blossom files and folders that visitors see when they open your Public PC."
              />
            </span>
            {totalPublicDriveCount > 0 && (
              <span className="text-xs rounded-full bg-sky-500/20 text-sky-300 px-2 py-0.5">
                {totalPublicDriveCount}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => navigateView("notes")}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition cursor-pointer ${
              activeView === "notes"
                ? "bg-indigo-500/20 text-indigo-200 font-medium"
                : "text-slate-300 hover:bg-slate-800/80"
            }`}
          >
            <span className="flex items-center gap-2">
              <MessageSquareText className="h-4 w-4 text-sky-400" />
              Notes
            </span>
            {rootNotesCount > 0 && (
              <span className="text-xs rounded-full bg-slate-800 px-2 py-0.5 text-slate-300">
                {rootNotesCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigateView("replies")}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition cursor-pointer ${
              activeView === "replies"
                ? "bg-indigo-500/20 text-indigo-200 font-medium"
                : "text-slate-300 hover:bg-slate-800/80"
            }`}
          >
            <span className="flex items-center gap-2">
              <MessageSquareReply className="h-4 w-4 text-indigo-400" />
              Replies
            </span>
            {repliesCount > 0 && (
              <span className="text-xs rounded-full bg-slate-800 px-2 py-0.5 text-slate-300">
                {repliesCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigateView("reposts")}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition cursor-pointer ${
              activeView === "reposts"
                ? "bg-indigo-500/20 text-indigo-200 font-medium"
                : "text-slate-300 hover:bg-slate-800/80"
            }`}
          >
            <span className="flex items-center gap-2">
              <Repeat2 className="h-4 w-4 text-emerald-400" />
              Reposts
            </span>
            {nostrReposts.length > 0 && (
              <span className="text-xs rounded-full bg-slate-800 px-2 py-0.5 text-slate-300">
                {nostrReposts.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => navigateView("media")}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition cursor-pointer ${
              activeView === "media"
                ? "bg-indigo-500/20 text-indigo-200 font-medium"
                : "text-slate-300 hover:bg-slate-800/80"
            }`}
          >
            <span className="flex items-center gap-2">
              <ImageIcon className="h-4 w-4 text-amber-400" />
              Media Gallery
            </span>
            {nostrMedia.length > 0 && (
              <span className="text-xs rounded-full bg-slate-800 px-2 py-0.5 text-slate-300">
                {nostrMedia.length}
              </span>
            )}
          </button>
        </div>

        <div className="border-t border-slate-800/80 pt-3 space-y-1">
          <div className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            System
          </div>

          <div
            onClick={() => navigateView("trash")}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition cursor-pointer ${
              activeView === "trash"
                ? "bg-indigo-500/20 text-indigo-200 font-medium"
                : "text-slate-300 hover:bg-slate-800/80"
            }`}
          >
            <span className="flex items-center gap-2">
              <Trash2 className="h-4 w-4 text-slate-400" />
              Trash
              <InfoTip
                title="Trash (Recycle Bin)"
                description="Soft-deleted files from My Drive. Nothing is deleted from relays or Blossom yet—you can restore them anytime or permanently delete them."
              />
            </span>
            {totalTrashCount > 0 && (
              <span className="text-xs rounded-full bg-slate-800 px-2 py-0.5 text-slate-300">
                {totalTrashCount}
              </span>
            )}
          </div>

          <div
            onClick={() => navigateView("shadow")}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition cursor-pointer ${
              activeView === "shadow"
                ? "bg-indigo-500/20 text-indigo-200 font-medium"
                : "text-slate-300 hover:bg-slate-800/80"
            }`}
          >
            <span className="flex items-center gap-2">
              <Ghost className="h-4 w-4 text-purple-400" />
              Shadow Files
              <InfoTip
                title="Shadow Files (Deletion Monitor)"
                description="Tracks NIP-09 relay deletions and Blossom blob deletions after you permanently delete a file or note. Shows which relays dropped it vs. which still retain it."
              />
            </span>
            {activeShadows > 0 && (
              <span className="text-xs rounded-full bg-purple-500/20 text-purple-300 px-2 py-0.5">
                {activeShadows}
              </span>
            )}
          </div>

          <div
            onClick={() => navigateView("network")}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition cursor-pointer ${
              activeView === "network"
                ? "bg-indigo-500/20 text-indigo-200 font-medium"
                : "text-slate-300 hover:bg-slate-800/80"
            }`}
          >
            <span className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-emerald-400" />
              Relays & Blossom
              <InfoTip
                title="Relays & Blossom"
                description="Manage the Nostr relays that sync your metadata/notes and the Blossom servers that store your encrypted file blobs."
              />
            </span>
            <span className="text-[11px] text-slate-400">
              {connectedRelays}/{relays.length}
            </span>
          </div>

          <div
            onClick={() => navigateView("conflicts")}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-md text-sm transition cursor-pointer ${
              activeView === "conflicts"
                ? "bg-indigo-500/20 text-indigo-200 font-medium"
                : "text-slate-300 hover:bg-slate-800/80"
            }`}
          >
            <span className="flex items-center gap-2">
              <AlertTriangle
                className={`h-4 w-4 ${
                  conflicts.length > 0 ? "text-amber-400" : "text-slate-500"
                }`}
              />
              Conflicts
              <InfoTip
                title="Sync Conflicts"
                description="When two devices edit the same file offline, NostrPC preserves both versions instead of overwriting and lists them here."
              />
            </span>
            {conflicts.length > 0 && (
              <span className="text-xs rounded-full bg-amber-500/20 text-amber-300 px-2 py-0.5">
                {conflicts.length}
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="border-t border-slate-800/80 pt-3 text-[11px] text-slate-500 px-2">
        NostrPC Protocol v0.3 · Local-First
      </div>
    </aside>
  );
}
