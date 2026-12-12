import { FileText, Lock, MessageSquare, RefreshCw, Users } from "lucide-react";
import type { SharedFileItem } from "../../core/sharing/sharing";
import { formatShortPubkey } from "../../nostr/social/contacts";
import { useNostrPCStore } from "../../state/useNostrPCStore";

interface SharedWithMeViewProps {
  onOpenSharedDoc?: (item: SharedFileItem) => void;
}

export function SharedWithMeView({ onOpenSharedDoc }: SharedWithMeViewProps) {
  const { sharedFiles, loadingShared, loadSharedFiles } = useNostrPCStore();

  return (
    <div className="p-5 space-y-4 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-slate-100 flex items-center gap-2">
            <Users className="h-5 w-5 text-indigo-400" />
            Shared Documents ({sharedFiles.length})
          </h2>
          <p className="mt-1 text-xs text-slate-400">
            End-to-end encrypted documents shared via NIP-44 key wrapping. Open any document to
            edit collaboratively with a side-by-side encrypted chat box.
          </p>
        </div>

        <button
          type="button"
          disabled={loadingShared}
          onClick={() => void loadSharedFiles()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingShared ? "animate-spin" : ""}`} />
          Refresh Shared
        </button>
      </div>

      {sharedFiles.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
          No shared documents yet. Select any file in <strong>My Drive</strong> and click{" "}
          <strong>Share with npub</strong> to collaborate with a friend!
        </div>
      ) : (
        <div className="space-y-2.5">
          {sharedFiles.map((item) => (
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

              <button
                type="button"
                onClick={() => onOpenSharedDoc?.(item)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 text-xs font-medium text-white cursor-pointer shrink-0"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Open & Chat
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
