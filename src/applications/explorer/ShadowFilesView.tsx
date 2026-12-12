import { Archive, Ghost, RefreshCw, SearchCheck } from "lucide-react";
import { useNostrPCStore } from "../../state/useNostrPCStore";

function stateBadge(state: string) {
  switch (state) {
    case "FULLY_RESOLVED":
      return "bg-emerald-500/20 text-emerald-300 border-emerald-500/30";
    case "PARTIALLY_RESOLVED":
      return "bg-amber-500/20 text-amber-300 border-amber-500/30";
    case "BLOCKED":
      return "bg-rose-500/20 text-rose-300 border-rose-500/30";
    case "ARCHIVED":
      return "bg-slate-700/40 text-slate-400 border-slate-700";
    default:
      return "bg-purple-500/20 text-purple-300 border-purple-500/30";
  }
}

export function ShadowFilesView() {
  const { deletions, monitorDeletion, retryDeletion, archiveDeletion } =
    useNostrPCStore();

  return (
    <div className="p-6 space-y-5 max-w-4xl">
      <div>
        <h2 className="text-lg font-semibold text-slate-100 flex items-center gap-2">
          <Ghost className="h-5 w-5 text-purple-400" />
          Shadow Files — Deletion Monitor
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Tracks independent NIP-09 Nostr relay deletions and BUD-02 Blossom blob deletions.
          Acknowledging a deletion request is tracked separately from verifying absence.
        </p>
      </div>

      {deletions.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
          No Shadow Files yet. Permanently deleted files from Trash appear here so you can
          monitor relay and Blossom deletion status.
        </div>
      ) : (
        <div className="space-y-4">
          {deletions.map((op) => (
            <div
              key={op.opId}
              className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-100">
                      {op.fileName}
                    </span>
                    <span
                      className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${stateBadge(
                        op.state,
                      )}`}
                    >
                      {op.state}
                    </span>
                    <span className="text-[11px] text-slate-500">mode: {op.mode}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Updated {new Date(op.updatedAt).toLocaleString()}
                  </div>
                </div>

                {op.state !== "ARCHIVED" && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void monitorDeletion(op.opId)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
                    >
                      <SearchCheck className="h-3.5 w-3.5" />
                      Verify Status
                    </button>
                    <button
                      type="button"
                      onClick={() => void retryDeletion(op.opId)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-2.5 py-1.5 text-xs text-indigo-200 cursor-pointer"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Retry
                    </button>
                    <button
                      type="button"
                      onClick={() => void archiveDeletion(op.opId)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:text-slate-200 cursor-pointer"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      Archive
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {/* Nostr Relay Monitor */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <div className="font-medium text-slate-300 mb-2">
                    Nostr Relay Deletion (NIP-09)
                  </div>
                  <div className="space-y-1.5">
                    {Object.entries(op.relayStatus).map(([url, status]) => (
                      <div key={url} className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-slate-400 truncate">
                          {url}
                        </span>
                        <span className="text-[11px] font-medium text-slate-200 shrink-0">
                          {status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Blossom Blob Monitor */}
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                  <div className="font-medium text-slate-300 mb-2">
                    Blossom Blob Deletion (BUD-02)
                  </div>
                  {Object.keys(op.blossomStatus).length === 0 ? (
                    <div className="text-[11px] text-slate-500">
                      Metadata-only deletion (blobs untouched).
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {Object.entries(op.blossomStatus).map(([hash, servers]) => (
                        <div key={hash} className="space-y-1">
                          <div className="font-mono text-[10px] text-slate-500">
                            sha256: {hash.slice(0, 16)}…
                          </div>
                          {Object.entries(servers).map(([url, status]) => (
                            <div
                              key={url}
                              className="flex items-center justify-between gap-2 pl-2"
                            >
                              <span className="font-mono text-[11px] text-slate-400 truncate">
                                {url}
                              </span>
                              <span className="text-[11px] font-medium text-slate-200 shrink-0">
                                {status}
                              </span>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
