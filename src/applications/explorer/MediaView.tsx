import { useState } from "react";
import { Film, History, Image as ImageIcon, Music, RefreshCw } from "lucide-react";
import type { NostrMediaItem } from "../../nostr/social/feed";
import { useNostrPCStore } from "../../state/useNostrPCStore";

interface MediaViewProps {
  onOpenMedia?: (item: NostrMediaItem) => void;
}

export function MediaView({ onOpenMedia }: MediaViewProps) {
  const { nostrMedia, loadingFeed, loadNostrNotesAndMedia, loadOlderNotes } =
    useNostrPCStore();
  const [filter, setFilter] = useState<"all" | "image" | "video" | "audio">("all");

  const filtered = nostrMedia.filter((m) =>
    filter === "all" ? true : m.mediaKind === filter,
  );

  return (
    <div className="p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5 text-xs">
            {(["all", "image", "video", "audio"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilter(tab)}
                className={`px-2.5 py-1 rounded-md capitalize transition cursor-pointer ${
                  filter === tab
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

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
            Load Older Media
          </button>
        </div>

        <span className="text-xs text-slate-500">{filtered.length} file(s)</span>
      </div>

      {loadingFeed && nostrMedia.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-10 text-center text-sm text-slate-400">
          Scanning relays & Blossom servers for media files...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
          No media files found. Click <strong>Load Older Media</strong> or add your relays /
          Blossom servers in <strong>Relays & Blossom</strong>.
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenMedia?.(item)}
              className="group rounded-xl border border-slate-800 bg-slate-900/60 hover:border-indigo-500/50 hover:bg-slate-800/60 overflow-hidden flex flex-col text-left transition cursor-pointer"
            >
              <div className="aspect-square bg-slate-950 flex items-center justify-center overflow-hidden relative">
                {item.mediaKind === "image" ? (
                  <img
                    src={item.url}
                    alt={item.filename}
                    loading="lazy"
                    className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
                  />
                ) : item.mediaKind === "video" ? (
                  <div className="flex flex-col items-center gap-1.5 text-indigo-400">
                    <Film className="h-9 w-9" />
                    <span className="text-[10px] uppercase tracking-wider text-slate-400">
                      Video
                    </span>
                  </div>
                ) : item.mediaKind === "audio" ? (
                  <div className="flex flex-col items-center gap-1.5 text-emerald-400">
                    <Music className="h-9 w-9" />
                    <span className="text-[10px] uppercase tracking-wider text-slate-400">
                      Audio
                    </span>
                  </div>
                ) : (
                  <ImageIcon className="h-8 w-8 text-slate-600" />
                )}

                <span className="absolute top-2 right-2 rounded bg-black/70 px-1.5 py-0.5 text-[9px] uppercase text-slate-200">
                  {item.source}
                </span>
              </div>

              <div className="p-2.5">
                <div className="text-xs font-medium text-slate-200 truncate">
                  {item.filename}
                </div>
                <div className="mt-0.5 text-[10px] text-slate-500">
                  {item.createdAt > 0
                    ? new Date(item.createdAt).toLocaleDateString()
                    : "Blossom"}
                </div>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
