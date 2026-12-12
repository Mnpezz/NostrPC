import { ExternalLink, Music } from "lucide-react";
import type { NostrMediaItem } from "../nostr/social/feed";

export function MediaViewerWindow({ item }: { item: NostrMediaItem }) {
  return (
    <div className="flex-1 flex flex-col bg-slate-950 min-h-0">
      <div className="flex-1 min-h-0 flex items-center justify-center p-4 bg-black/40 overflow-hidden">
        {item.mediaKind === "image" ? (
          <img
            src={item.url}
            alt={item.filename}
            className="max-w-full max-h-full object-contain rounded"
          />
        ) : item.mediaKind === "video" ? (
          <video
            src={item.url}
            controls
            autoPlay
            className="max-w-full max-h-full rounded"
          />
        ) : item.mediaKind === "audio" ? (
          <div className="w-full max-w-md flex flex-col items-center gap-4 p-6 rounded-xl border border-slate-800 bg-slate-900">
            <Music className="h-12 w-12 text-indigo-400" />
            <div className="text-sm font-medium text-slate-200 truncate max-w-full">
              {item.filename}
            </div>
            <audio src={item.url} controls autoPlay className="w-full" />
          </div>
        ) : (
          <a
            href={item.url}
            target="_blank"
            rel="noreferrer"
            className="text-sm text-indigo-400 underline"
          >
            Open file in browser
          </a>
        )}
      </div>

      <div className="px-4 py-2.5 border-t border-slate-800 bg-slate-900/80 flex items-center justify-between gap-3 text-xs text-slate-400">
        <div className="min-w-0">
          <span className="font-medium text-slate-200">{item.filename}</span>
          <span className="mx-2 text-slate-600">·</span>
          <span className="uppercase text-[10px] rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
            {item.source}
          </span>
          {item.createdAt > 0 && (
            <span className="ml-2 text-slate-500">
              {new Date(item.createdAt).toLocaleString()}
            </span>
          )}
        </div>
        <a
          href={item.url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-slate-200 shrink-0"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Open URL
        </a>
      </div>
    </div>
  );
}
