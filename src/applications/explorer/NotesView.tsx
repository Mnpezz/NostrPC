import { useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FileText,
  Ghost,
  History,
  RefreshCw,
  Search,
  SearchCheck,
  Trash2,
} from "lucide-react";
import type { DeletionOperation } from "../../core/types";
import type { NostrNoteItem } from "../../nostr/social/feed";
import { useNostrPCStore } from "../../state/useNostrPCStore";

interface NotesViewProps {
  mode?: "notes" | "replies";
  onOpenNote?: (note: NostrNoteItem | null) => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function displayNoteName(filename: string): string {
  return filename.replace(/^\d{4}-\d{2}-\d{2}_/, "");
}

function summarizeRelayDeletion(op: DeletionOperation): string {
  const entries = Object.values(op.relayStatus);
  if (entries.length === 0) return "Pending";
  const confirmed = entries.filter((s) => s === "CONFIRMED_ABSENT").length;
  const acked = entries.filter((s) => s === "ACKED").length;
  if (confirmed > 0) return `${confirmed}/${entries.length} confirmed gone`;
  if (acked > 0) return `${acked}/${entries.length} acked`;
  return `0/${entries.length} pending`;
}

export function NotesView({ mode = "notes", onOpenNote }: NotesViewProps) {
  const {
    nostrNotes,
    deletions,
    loadingFeed,
    lastFeedReport,
    loadNostrNotesAndMedia,
    loadOlderNotes,
    deleteNostrNote,
    monitorDeletion,
    retryDeletion,
  } = useNostrPCStore();

  const [search, setSearch] = useState("");
  const [viewMode, setViewMode] = useState<"list" | "icons">("list");
  const [expandedShadows, setExpandedShadows] = useState<Record<string, boolean>>({});

  // Map note event IDs to any deletion operation targeting them
  const deletionByNoteId = new Map<string, DeletionOperation>();
  for (const op of deletions) {
    deletionByNoteId.set(op.fileId, op);
    for (const eid of op.targetEventIds) {
      deletionByNoteId.set(eid, op);
    }
  }

  // Merge active notes + any in-progress Shadow note deletions not currently returned by relays
  type DisplayEntry = {
    id: string;
    filename: string;
    preview: string;
    size: number;
    createdAt: number;
    note: NostrNoteItem | null;
    shadowOp: DeletionOperation | null;
  };

  const entries: DisplayEntry[] = [];
  const seenIds = new Set<string>();

  const scopedNotes = nostrNotes.filter((n) =>
    mode === "replies" ? n.isReply : !n.isReply,
  );

  for (const note of scopedNotes) {
    const op = deletionByNoteId.get(note.id) ?? null;
    // Once a deletion is FULLY_RESOLVED or ARCHIVED, hide it from the active folder
    if (op && (op.state === "FULLY_RESOLVED" || op.state === "ARCHIVED")) {
      continue;
    }
    seenIds.add(note.id);
    entries.push({
      id: note.id,
      filename: note.filename,
      preview: note.content.replace(/\s+/g, " ").slice(0, 80),
      size: note.size,
      createdAt: note.createdAt,
      note,
      shadowOp: op,
    });
  }

  // Include in-progress Shadow note deletions in Notes folder
  if (mode === "notes") {
    for (const op of deletions) {
      if (op.state === "FULLY_RESOLVED" || op.state === "ARCHIVED") continue;
      if (op.fileName.includes("_repost-")) continue;
      if (!op.fileName.endsWith(".txt") && !op.fileName.endsWith(".md")) continue;
      if (seenIds.has(op.fileId)) continue;
      seenIds.add(op.fileId);
      entries.push({
        id: op.fileId,
        filename: op.fileName,
        preview: "Marked for deletion — monitoring relays",
        size: 0,
        createdAt: op.createdAt,
        note: null,
        shadowOp: op,
      });
    }
  }

  entries.sort((a, b) => b.createdAt - a.createdAt);

  const filtered = entries.filter((entry) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      entry.filename.toLowerCase().includes(q) ||
      entry.preview.toLowerCase().includes(q) ||
      (entry.note?.content.toLowerCase().includes(q) ?? false)
    );
  });

  const toggleShadowExpand = (id: string) => {
    setExpandedShadows((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="p-5 space-y-4">
      {/* Folder Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onOpenNote?.(null)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-medium text-white cursor-pointer"
          >
            <FilePlus2 className="h-3.5 w-3.5" />
            New Note.txt
          </button>

          <button
            type="button"
            disabled={loadingFeed}
            onClick={() => void loadNostrNotesAndMedia()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingFeed ? "animate-spin" : ""}`} />
            Refresh
          </button>

          <button
            type="button"
            disabled={loadingFeed}
            onClick={() => void loadOlderNotes()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <History className="h-3.5 w-3.5" />
            Load Older Notes
          </button>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter *.txt..."
              className="w-48 rounded-lg border border-slate-800 bg-slate-900 pl-8 pr-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setViewMode("list")}
              className={`px-2 py-1 rounded cursor-pointer ${
                viewMode === "list"
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Details
            </button>
            <button
              type="button"
              onClick={() => setViewMode("icons")}
              className={`px-2 py-1 rounded cursor-pointer ${
                viewMode === "icons"
                  ? "bg-slate-800 text-slate-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Icons
            </button>
          </div>
        </div>
      </div>

      {/* Folder Content */}
      {loadingFeed && filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
          Discovering your relays and loading Notes/...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
          No note files found. Click <strong>New Note.txt</strong> to write one, or add
          your personal relays in <strong>Relays & Blossom</strong> and click Refresh.
        </div>
      ) : viewMode === "icons" ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3">
          {filtered.map((entry) => {
            const isShadow = Boolean(entry.shadowOp);
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => {
                  if (entry.note && !isShadow) {
                    onOpenNote?.(entry.note);
                  } else if (isShadow) {
                    setViewMode("list");
                    setExpandedShadows((prev) => ({ ...prev, [entry.id]: true }));
                  }
                }}
                className={`group rounded-xl border p-3 flex flex-col items-center text-center transition cursor-pointer ${
                  isShadow
                    ? "border-purple-500/30 bg-slate-900/30 opacity-60 hover:opacity-85"
                    : "border-slate-800/80 bg-slate-900/50 hover:bg-slate-800/70 hover:border-indigo-500/40"
                }`}
              >
                <div
                  className={`h-12 w-12 rounded-lg border flex items-center justify-center mb-2 ${
                    isShadow
                      ? "bg-purple-500/10 border-purple-500/30 text-purple-400"
                      : "bg-indigo-500/10 border-indigo-500/20 text-indigo-400"
                  }`}
                >
                  {isShadow ? (
                    <Ghost className="h-6 w-6" />
                  ) : (
                    <FileText className="h-6 w-6" />
                  )}
                </div>
                <span
                  className={`text-xs font-medium break-all line-clamp-2 ${
                    isShadow ? "text-slate-400 line-through" : "text-slate-200"
                  }`}
                >
                  {displayNoteName(entry.filename)}
                </span>
                <span className="mt-1 text-[10px] text-slate-500">
                  {isShadow && entry.shadowOp
                    ? `Deleting · ${summarizeRelayDeletion(entry.shadowOp)}`
                    : `${new Date(entry.createdAt).toLocaleDateString()} · ${formatBytes(entry.size)}`}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800 overflow-hidden bg-slate-900/40 divide-y divide-slate-800/60">
          <div className="hidden sm:grid sm:grid-cols-12 gap-2 px-4 py-2.5 bg-slate-900/80 text-[11px] uppercase tracking-wider text-slate-500 font-medium">
            <div className="col-span-4">Note</div>
            <div className="col-span-5">Preview / Status</div>
            <div className="col-span-2">Date</div>
            <div className="col-span-1 text-right">Action</div>
          </div>

          {filtered.map((entry) => {
            const isShadow = Boolean(entry.shadowOp);
            const isExpanded = Boolean(expandedShadows[entry.id]);
            const cleanName = displayNoteName(entry.filename);
            const formattedDate = new Date(entry.createdAt).toLocaleDateString();

            return (
              <div
                key={entry.id}
                className={isShadow ? "bg-slate-950/60" : "hover:bg-slate-800/50 transition"}
              >
                <div
                  onClick={() => {
                    if (isShadow) {
                      toggleShadowExpand(entry.id);
                    } else if (entry.note) {
                      onOpenNote?.(entry.note);
                    }
                  }}
                  className={`flex flex-col gap-1 sm:grid sm:grid-cols-12 sm:gap-2 sm:items-center px-3.5 sm:px-4 py-2.5 text-sm cursor-pointer ${
                    isShadow ? "opacity-65 hover:opacity-90" : ""
                  }`}
                >
                  {/* Top row on mobile / Col 1 on desktop: Icon + Clean Name (+ Date & Action on mobile) */}
                  <div className="sm:col-span-4 flex items-center justify-between gap-2 min-w-0">
                    <div className="flex items-center gap-2 min-w-0">
                      {isShadow ? (
                        <>
                          {isExpanded ? (
                            <ChevronDown className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 text-purple-400 shrink-0" />
                          )}
                          <Ghost className="h-4 w-4 text-purple-400 shrink-0" />
                          <span className="truncate text-slate-400 line-through">
                            {cleanName}
                          </span>
                        </>
                      ) : (
                        <>
                          <FileText className="h-4 w-4 text-indigo-400 shrink-0" />
                          <span className="truncate font-medium text-slate-200">
                            {cleanName}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex sm:hidden items-center gap-1.5 shrink-0">
                      <span className="text-[11px] text-slate-400 whitespace-nowrap">
                        {formattedDate}
                      </span>
                      {!isShadow && entry.note && (
                        <button
                          type="button"
                          title="Delete note (send NIP-09 & mark as Shadow File)"
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteNostrNote(entry.note!);
                          }}
                          className="rounded p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Preview / Status */}
                  <div className="sm:col-span-5 min-w-0 pl-6 sm:pl-0">
                    {isShadow && entry.shadowOp ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/30 bg-purple-500/15 px-2 py-0.5 text-[11px] text-purple-200">
                        Marked for deletion · {summarizeRelayDeletion(entry.shadowOp)}
                      </span>
                    ) : (
                      <span className="block text-xs text-slate-400 truncate">
                        {entry.preview}
                      </span>
                    )}
                  </div>

                  {/* Desktop Date */}
                  <div className="hidden sm:block sm:col-span-2 text-xs text-slate-400 whitespace-nowrap">
                    {formattedDate}
                  </div>

                  {/* Desktop Action (and mobile shadow Relay Status toggle) */}
                  <div
                    className={`${
                      isShadow ? "flex pl-6 sm:pl-0" : "hidden sm:flex"
                    } sm:col-span-1 items-center sm:justify-end gap-1`}
                  >
                    {isShadow && entry.shadowOp ? (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleShadowExpand(entry.id);
                        }}
                        className="rounded border border-purple-500/30 px-2 py-0.5 text-[11px] text-purple-300 hover:bg-purple-500/15 cursor-pointer"
                      >
                        {isExpanded ? "Hide Relays" : "Relay Status"}
                      </button>
                    ) : (
                      entry.note && (
                        <button
                          type="button"
                          title="Delete note (send NIP-09 & mark as Shadow File)"
                          onClick={(e) => {
                            e.stopPropagation();
                            void deleteNostrNote(entry.note!);
                          }}
                          className="rounded p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )
                    )}
                  </div>
                </div>

                {/* Inline Expanded Relay Deletion Status */}
                {isShadow && entry.shadowOp && isExpanded && (
                  <div className="px-10 pb-3 pt-1 bg-slate-950/80 border-t border-slate-800/60 space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-slate-400">
                        Shadow File stays greyed-out here until all monitored relays confirm
                        deletion ({entry.shadowOp.state}).
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void monitorDeletion(entry.shadowOp!.opId)}
                          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
                        >
                          <SearchCheck className="h-3 w-3" />
                          Verify Relays
                        </button>
                        <button
                          type="button"
                          onClick={() => void retryDeletion(entry.shadowOp!.opId)}
                          className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-2 py-1 text-[11px] text-indigo-200 cursor-pointer"
                        >
                          <RefreshCw className="h-3 w-3" />
                          Retry NIP-09
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {Object.entries(entry.shadowOp.relayStatus).map(([url, status]) => (
                        <div
                          key={url}
                          className="flex items-center justify-between gap-2 rounded-md border border-slate-800 bg-slate-900/70 px-2.5 py-1.5"
                        >
                          <span className="font-mono text-[11px] text-slate-400 truncate">
                            {url}
                          </span>
                          <span
                            className={`text-[10px] font-medium shrink-0 ${
                              status === "CONFIRMED_ABSENT"
                                ? "text-emerald-400"
                                : status === "STILL_AVAILABLE" || status === "REJECTED"
                                  ? "text-rose-400"
                                  : "text-amber-300"
                            }`}
                          >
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

      {entries.length > 0 && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            disabled={loadingFeed}
            onClick={() => void loadOlderNotes()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 hover:bg-slate-800 disabled:opacity-50 px-4 py-2 text-xs text-slate-300 cursor-pointer"
          >
            <History className="h-3.5 w-3.5" />
            {loadingFeed ? "Loading older posts..." : "Load Older Notes from Relays"}
          </button>
        </div>
      )}

      {lastFeedReport.length > 0 && (
        <div className="rounded-lg border border-slate-800/80 bg-slate-900/40 px-3 py-2 text-[11px] text-slate-500 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="font-medium text-slate-400">Last relay scan:</span>
          {lastFeedReport.map((r) => (
            <span key={r.url} className="font-mono">
              {r.url.replace(/^wss?:\/\//, "")}:{" "}
              <span
                className={
                  r.error
                    ? "text-rose-400"
                    : r.count > 0
                      ? "text-emerald-400"
                      : "text-slate-500"
                }
              >
                {r.error ? "err" : r.count}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export default NotesView;
