import { useState } from "react";
import {
  FileText,
  Lock,
  LogOut,
  MessageSquare,
  RefreshCw,
  Trash2,
  Users,
} from "lucide-react";
import type { GroupDocItem } from "../../core/sharing/groupDocs";
import type { SharedFileItem } from "../../core/sharing/sharing";
import { formatShortPubkey } from "../../nostr/social/contacts";
import { useNostrPCStore } from "../../state/useNostrPCStore";

interface SharedWithMeViewProps {
  onOpenSharedDoc?: (item: SharedFileItem) => void;
  onOpenGroupDoc?: (groupDoc: GroupDocItem) => void;
}

export function SharedWithMeView({
  onOpenSharedDoc,
  onOpenGroupDoc,
}: SharedWithMeViewProps) {
  const {
    vault,
    groupDocs,
    sharedFiles,
    loadingShared,
    loadSharedFiles,
    loadGroupDocs,
    deleteGroupDoc,
    deleteSharedFile,
  } = useNostrPCStore();

  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const totalCount = groupDocs.length + sharedFiles.length;

  return (
    <div className="p-5 space-y-5 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-slate-100 flex items-center gap-2">
            <Users className="h-5 w-5 text-indigo-400" />
            Shared & Group Documents ({totalCount})
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            End-to-end encrypted collaborative documents with auto-sync, version history, and
            side-by-side encrypted group chat.
          </p>
        </div>

        <button
          type="button"
          disabled={loadingShared}
          onClick={() => {
            void loadGroupDocs();
            void loadSharedFiles();
          }}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingShared ? "animate-spin" : ""}`} />
          Refresh Shared
        </button>
      </div>

      {totalCount === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
          No shared documents yet. Select any note in <strong>My Drive</strong> and click{" "}
          <strong>Share as Group Doc</strong> to start collaborating!
        </div>
      ) : (
        <div className="space-y-4">
          {/* Multi-Person Group Docs (v0.5) */}
          {groupDocs.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Group Docs (Multi-Person)
              </div>
              {groupDocs.map((doc) => {
                const isOwner = doc.ownerPubkey === vault?.pubkey;
                const key = `group:${doc.groupId}`;
                const isConfirming = confirmKey === key;
                return (
                  <div
                    key={doc.groupId}
                    className="rounded-xl border border-emerald-500/25 bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-10 w-10 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400 shrink-0">
                        <Users className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-100 truncate">
                            {doc.fileName}
                          </span>
                          <span className="rounded-full bg-emerald-500/20 border border-emerald-500/30 px-2 py-0.5 text-[10px] text-emerald-300">
                            {doc.members.length} members
                          </span>
                          <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 capitalize">
                            {isOwner ? "Owner" : doc.permission}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 flex items-center gap-2">
                          <Lock className="h-3 w-3 text-emerald-400" />
                          <span>Shared AES-256-GCM Group Key · Group Chat</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenGroupDoc?.(doc)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Open Group Doc & Chat
                      </button>

                      {isConfirming ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmKey(null);
                              void deleteGroupDoc(doc);
                            }}
                            className="rounded-lg bg-rose-600 hover:bg-rose-500 px-2.5 py-2 text-xs font-medium text-white cursor-pointer"
                          >
                            Confirm {isOwner ? "Delete" : "Leave"}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmKey(null)}
                            className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-2 text-xs text-slate-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmKey(key)}
                          title={
                            isOwner
                              ? "Send NIP-09 deletion for this group doc (your original Drive file stays safe)"
                              : "Leave this group doc without affecting the document for other members"
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-2 text-xs text-rose-300 cursor-pointer"
                        >
                          {isOwner ? (
                            <Trash2 className="h-3.5 w-3.5" />
                          ) : (
                            <LogOut className="h-3.5 w-3.5" />
                          )}
                          {isOwner ? "Delete" : "Leave"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Direct 1-to-1 Shared Docs (v0.4) */}
          {sharedFiles.length > 0 && (
            <div className="space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Direct 1-to-1 Shared Files
              </div>
              {sharedFiles.map((item) => {
                const isOwner = item.ownerPubkey === vault?.pubkey;
                const key = `direct:${item.fileId}:${item.recipientPubkey}`;
                const isConfirming = confirmKey === key;
                return (
                  <div
                    key={`${item.fileId}:${item.recipientPubkey}`}
                    className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="h-10 w-10 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400 shrink-0">
                        <FileText className="h-5 w-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-semibold text-slate-100 truncate">
                            {item.fileName}
                          </span>
                          <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 capitalize">
                            {item.direction === "incoming" ? "Shared with me" : "Shared by me"}
                          </span>
                          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-300 capitalize">
                            {item.permission}
                          </span>
                        </div>
                        <div className="mt-0.5 text-xs text-slate-500 flex items-center gap-2">
                          <Lock className="h-3 w-3 text-emerald-400" />
                          <span className="font-mono">
                            Peer: {formatShortPubkey(item.peerPubkey)}
                          </span>
                          <span>·</span>
                          <span>rev {item.revision}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenSharedDoc?.(item)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white cursor-pointer"
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                        Open & Chat
                      </button>

                      {isConfirming ? (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmKey(null);
                              void deleteSharedFile(item);
                            }}
                            className="rounded-lg bg-rose-600 hover:bg-rose-500 px-2.5 py-2 text-xs font-medium text-white cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmKey(null)}
                            className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-2 text-xs text-slate-300 cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmKey(key)}
                          title={
                            isOwner
                              ? "Unshare and send NIP-09 deletion request (original Drive file stays safe)"
                              : "Remove from your Shared Docs list"
                          }
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-2 text-xs text-rose-300 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {isOwner ? "Delete" : "Remove"}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
