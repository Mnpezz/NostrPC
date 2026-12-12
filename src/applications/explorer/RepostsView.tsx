import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  Ghost,
  RefreshCw,
  Repeat2,
  SearchCheck,
  Trash2,
} from "lucide-react";
import type { DeletionOperation } from "../../core/types";
import { useNostrPCStore } from "../../state/useNostrPCStore";

export function RepostsView() {
  const {
    nostrReposts,
    deletions,
    loadingFeed,
    loadNostrNotesAndMedia,
    deleteNostrRepost,
    monitorDeletion,
    retryDeletion,
  } = useNostrPCStore();

  const [expandedShadows, setExpandedShadows] = useState<Record<string, boolean>>({});

  const deletionById = new Map<string, DeletionOperation>();
  for (const op of deletions) {
    deletionById.set(op.fileId, op);
    for (const eid of op.targetEventIds) {
      deletionById.set(eid, op);
    }
  }

  const rows = nostrReposts
    .map((r) => ({ repost: r, shadowOp: deletionById.get(r.id) ?? null }))
    .filter(
      ({ shadowOp }) =>
        !shadowOp || (shadowOp.state !== "FULLY_RESOLVED" && shadowOp.state !== "ARCHIVED"),
    );

  // Include in-progress Shadow repost deletions not currently in nostrReposts
  const seen = new Set(rows.map((r) => r.repost.id));
  const shadowOnly = deletions.filter(
    (op) =>
      op.fileName.includes("_repost-") &&
      op.state !== "FULLY_RESOLVED" &&
      op.state !== "ARCHIVED" &&
      !seen.has(op.fileId),
  );

  return (
    <div className="p-5 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          disabled={loadingFeed}
          onClick={() => void loadNostrNotesAndMedia()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingFeed ? "animate-spin" : ""}`} />
          Refresh Reposts
        </button>
        <span className="text-xs text-slate-500">
          {rows.length + shadowOnly.length} repost file(s)
        </span>
      </div>

      {rows.length === 0 && shadowOnly.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
          No reposts (Kind 6 / Kind 16) found on your relays.
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 overflow-hidden bg-slate-900/40 divide-y divide-slate-800/60">
          <div className="grid grid-cols-12 gap-2 px-4 py-2.5 bg-slate-900/80 text-[11px] uppercase tracking-wider text-slate-500 font-medium">
            <div className="col-span-4">File Name</div>
            <div className="col-span-5">Reposted Content</div>
            <div className="col-span-2">Date</div>
            <div className="col-span-1 text-right">Action</div>
          </div>

          {rows.map(({ repost, shadowOp }) => {
            const isShadow = Boolean(shadowOp);
            const isExpanded = Boolean(expandedShadows[repost.id]);
            return (
              <div key={repost.id} className={isShadow ? "bg-slate-950/60" : ""}>
                <div
                  onClick={() =>
                    isShadow &&
                    setExpandedShadows((p) => ({ ...p, [repost.id]: !p[repost.id] }))
                  }
                  className={`grid grid-cols-12 gap-2 items-center px-4 py-2.5 text-sm ${
                    isShadow ? "opacity-65 cursor-pointer" : "hover:bg-slate-800/50"
                  }`}
                >
                  <div className="col-span-4 flex items-center gap-2 min-w-0">
                    {isShadow ? (
                      <>
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                        )}
                        <Ghost className="h-4 w-4 text-purple-400 shrink-0" />
                        <span className="truncate text-slate-400 line-through">
                          {repost.filename}
                        </span>
                      </>
                    ) : (
                      <>
                        <Repeat2 className="h-4 w-4 text-emerald-400 shrink-0" />
                        <span className="truncate font-medium text-slate-200">
                          {repost.filename}
                        </span>
                      </>
                    )}
                  </div>

                  <div className="col-span-5 text-xs text-slate-400 truncate">
                    {isShadow ? (
                      <span className="rounded-full border border-purple-500/30 bg-purple-500/15 px-2 py-0.5 text-[11px] text-purple-200">
                        Marked for deletion
                      </span>
                    ) : (
                      repost.contentPreview
                    )}
                  </div>

                  <div className="col-span-2 text-xs text-slate-400">
                    {new Date(repost.createdAt).toLocaleDateString()}
                  </div>

                  <div className="col-span-1 flex justify-end">
                    {!isShadow && (
                      <button
                        type="button"
                        title="Delete repost (NIP-09 Shadow File)"
                        onClick={() => void deleteNostrRepost(repost)}
                        className="rounded p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {isShadow && shadowOp && isExpanded && (
                  <div className="px-10 pb-3 pt-1 bg-slate-950/80 border-t border-slate-800/60 space-y-2 text-xs">
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void monitorDeletion(shadowOp.opId)}
                        className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
                      >
                        <SearchCheck className="h-3 w-3" />
                        Verify Relays
                      </button>
                      <button
                        type="button"
                        onClick={() => void retryDeletion(shadowOp.opId)}
                        className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[11px] text-indigo-200 cursor-pointer"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Retry NIP-09
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {Object.entries(shadowOp.relayStatus).map(([url, status]) => (
                        <div
                          key={url}
                          className="flex items-center justify-between rounded border border-slate-800 bg-slate-900/70 px-2.5 py-1"
                        >
                          <span className="font-mono text-[11px] text-slate-400 truncate">
                            {url}
                          </span>
                          <span className="text-[10px] font-medium text-slate-200">
                            {status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {shadowOnly.map((op) => {
            const isExpanded = Boolean(expandedShadows[op.fileId]);
            return (
              <div key={op.opId} className="bg-slate-950/60">
                <div
                  onClick={() =>
                    setExpandedShadows((p) => ({ ...p, [op.fileId]: !p[op.fileId] }))
                  }
                  className="grid grid-cols-12 gap-2 items-center px-4 py-2.5 text-sm opacity-65 hover:opacity-90 cursor-pointer"
                >
                  <div className="col-span-4 flex items-center gap-2 min-w-0">
                    {isExpanded ? (
                      <ChevronDown className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                    ) : (
                      <ChevronRight className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                    )}
                    <Ghost className="h-4 w-4 text-purple-400 shrink-0" />
                    <span className="truncate text-slate-400 line-through">
                      {op.fileName}
                    </span>
                  </div>
                  <div className="col-span-5">
                    <span className="rounded-full border border-purple-500/30 bg-purple-500/15 px-2 py-0.5 text-[11px] text-purple-200">
                      Marked for deletion · {op.state}
                    </span>
                  </div>
                  <div className="col-span-2 text-xs text-slate-400">
                    {new Date(op.createdAt).toLocaleDateString()}
                  </div>
                  <div className="col-span-1 text-right text-[11px] text-purple-300">
                    {isExpanded ? "Hide" : "Relays"}
                  </div>
                </div>
                {isExpanded && (
                  <div className="px-10 pb-3 pt-1 bg-slate-950/80 border-t border-slate-800/60 space-y-2 text-xs">
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => void monitorDeletion(op.opId)}
                        className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
                      >
                        <SearchCheck className="h-3 w-3" />
                        Verify Relays
                      </button>
                      <button
                        type="button"
                        onClick={() => void retryDeletion(op.opId)}
                        className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[11px] text-indigo-200 cursor-pointer"
                      >
                        <RefreshCw className="h-3 w-3" />
                        Retry NIP-09
                      </button>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {Object.entries(op.relayStatus).map(([url, status]) => (
                        <div
                          key={url}
                          className="flex items-center justify-between rounded border border-slate-800 bg-slate-900/70 px-2.5 py-1"
                        >
                          <span className="font-mono text-[11px] text-slate-400 truncate">
                            {url}
                          </span>
                          <span className="text-[10px] font-medium text-slate-200">
                            {status}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
