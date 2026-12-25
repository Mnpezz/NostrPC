import { useEffect, useMemo, useState } from "react";
import { nip19 } from "nostr-tools";
import {
  Check,
  ChevronRight,
  Download,
  Eye,
  FileText,
  Folder,
  Image as ImageIcon,
  LayoutGrid,
  Link2,
  List,
  Monitor,
  RefreshCw,
  X,
} from "lucide-react";
import {
  fetchPublicPC,
  formatShortPubkey,
  getProfileLabel,
  type PublicPCData,
} from "../nostr/social/contacts";
import { DEFAULT_BLOSSOM_SERVERS, DEFAULT_RELAYS } from "../core/filesystem";
import { NostrToolsRelayTransport } from "../nostr/relays";
import { BlossomClient } from "../blossom";
import type { FilePayload, FolderPayload } from "../core/types";
import type { NostrMediaItem } from "../nostr/social/feed";
import { useNostrPCStore } from "../state/useNostrPCStore";

interface PublicPCWindowProps {
  targetPubkey: string;
  onOpenMedia?: (item: NostrMediaItem) => void;
}

function isPublicImage(file: Pick<FilePayload, "mimeType" | "name">): boolean {
  return (
    file.mimeType.startsWith("image/") ||
    /\.(?:png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(file.name)
  );
}

function isPublicVideo(file: Pick<FilePayload, "mimeType" | "name">): boolean {
  return (
    file.mimeType.startsWith("video/") || /\.(?:mp4|webm|mov|m4v|ogv)$/i.test(file.name)
  );
}

export function buildPublicPCShareUrl(pubkey: string): string {
  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://nostrpc.vercel.app";
  let identifier = pubkey;
  try {
    identifier = nip19.npubEncode(pubkey);
  } catch {
    // keep hex fallback
  }
  return `${origin}/?pc=${encodeURIComponent(identifier)}`;
}

export function PublicPCWindow({ targetPubkey, onOpenMedia }: PublicPCWindowProps) {
  const { transport, relaySync, blossomClient, blossomServers, blossomManager, vault } =
    useNostrPCStore();

  const [data, setData] = useState<PublicPCData | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"drive" | "notes" | "media">("drive");
  const [driveMode, setDriveMode] = useState<"list" | "grid">("list");
  const [currentPublicFolderId, setCurrentPublicFolderId] = useState<string | null>(null);
  const [readingNoteId, setReadingNoteId] = useState<string | null>(null);
  const [previewFile, setPreviewFile] = useState<{ file: FilePayload; url: string } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    let tempTransport: NostrToolsRelayTransport | null = null;
    try {
      const effectiveTransport =
        transport ?? (tempTransport = new NostrToolsRelayTransport());
      const relays =
        relaySync && vault
          ? (await relaySync.getReadRelays(vault.pubkey)).map((r) => r.url)
          : DEFAULT_RELAYS;
      const effectiveBlossom = blossomClient ?? new BlossomClient();
      const bUrls =
        blossomServers.length > 0
          ? blossomServers.map((s) => s.url)
          : DEFAULT_BLOSSOM_SERVERS;

      const res = await fetchPublicPC(
        targetPubkey,
        effectiveTransport,
        relays,
        effectiveBlossom,
        bUrls,
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      tempTransport?.close();
      setLoading(false);
    }
  };

  useEffect(() => {
    setCurrentPublicFolderId(null);
    setReadingNoteId(null);
    setPreviewFile(null);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetPubkey]);

  const { folderBreadcrumbs, visibleFolders, visibleFiles } = useMemo(() => {
    const folders = data?.folders ?? [];
    const files = data?.files ?? [];
    const folderById = new Map(folders.map((f) => [f.id, f]));

    const chain: FolderPayload[] = [];
    let cursor = currentPublicFolderId;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor)) {
      seen.add(cursor);
      const node = folderById.get(cursor);
      if (!node) break;
      chain.unshift(node);
      cursor = node.parentId && folderById.has(node.parentId) ? node.parentId : null;
    }

    if (currentPublicFolderId && folderById.has(currentPublicFolderId)) {
      return {
        folderBreadcrumbs: chain,
        visibleFolders: folders.filter((f) => f.parentId === currentPublicFolderId),
        visibleFiles: files.filter((f) => f.parentId === currentPublicFolderId),
      };
    }

    // Root of Public Drive: show top-level public folders + any public files whose parent
    // is either root or a private (unlisted) folder so no public file is ever hidden.
    return {
      folderBreadcrumbs: [] as FolderPayload[],
      visibleFolders: folders.filter((f) => !f.parentId || !folderById.has(f.parentId)),
      visibleFiles: files.filter((f) => !f.parentId || !folderById.has(f.parentId)),
    };
  }, [data, currentPublicFolderId]);

  const getPublicFileUrl = (file: FilePayload): string | null => {
    if (!data) return null;
    const ver = data.versions.get(file.currentVersionId);
    if (!ver) return null;
    const server = (ver.blossomServers[0] ?? DEFAULT_BLOSSOM_SERVERS[0]).replace(/\/+$/, "");
    return `${server}/${ver.blobSha256}`;
  };

  const handleDownloadPublicFile = async (file: FilePayload) => {
    if (!data) return;
    const ver = data.versions.get(file.currentVersionId);
    if (!ver) {
      setError("Version metadata not found for this public file");
      return;
    }
    try {
      let bytes: Uint8Array;
      if (blossomManager) {
        bytes = await blossomManager.downloadVerified(ver.blobSha256, ver.blossomServers);
      } else {
        const directUrl = getPublicFileUrl(file);
        if (!directUrl) throw new Error("No Blossom server available for this file");
        const resp = await fetch(directUrl);
        if (!resp.ok) throw new Error(`Download failed (${resp.status})`);
        bytes = new Uint8Array(await resp.arrayBuffer());
      }
      const blob = new Blob([bytes as BlobPart], { type: file.mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = file.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopyShareLink = async () => {
    const shareUrl = buildPublicPCShareUrl(targetPubkey);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      window.prompt("Copy Public PC link:", shareUrl);
    }
  };

  const label = data ? getProfileLabel(data.profile) : formatShortPubkey(targetPubkey);
  const readingNote = data?.notes.find((n) => n.id === readingNoteId) ?? null;

  return (
    <div className="flex-1 flex flex-col bg-slate-950 text-slate-100 min-h-0">
      {/* Profile & Tab Header */}
      <div className="px-4 py-3 border-b border-slate-800 bg-slate-900/80 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          {data?.profile.picture ? (
            <img
              src={data.profile.picture}
              alt={label}
              className="h-9 w-9 rounded-full object-cover border border-slate-700"
            />
          ) : (
            <div className="h-9 w-9 rounded-full bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
              <Monitor className="h-4 w-4" />
            </div>
          )}
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-100 truncate">
              {label}&apos;s Public PC
            </div>
            <div className="text-[11px] font-mono text-slate-500 truncate">
              {data?.profile.nip05 || formatShortPubkey(targetPubkey)} · Read-only
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-slate-800 bg-slate-950 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTab("drive")}
              className={`px-2.5 py-1 rounded-md cursor-pointer ${
                tab === "drive" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Public Drive ({(data?.files.length ?? 0) + (data?.folders.length ?? 0)})
            </button>
            <button
              type="button"
              onClick={() => setTab("notes")}
              className={`px-2.5 py-1 rounded-md cursor-pointer ${
                tab === "notes" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Notes ({data?.notes.length ?? 0})
            </button>
            <button
              type="button"
              onClick={() => setTab("media")}
              className={`px-2.5 py-1 rounded-md cursor-pointer ${
                tab === "media" ? "bg-indigo-600 text-white" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              Media ({data?.media.length ?? 0})
            </button>
          </div>

          {tab === "drive" && (
            <div className="inline-flex rounded-lg border border-slate-800 bg-slate-950 p-0.5">
              <button
                type="button"
                onClick={() => setDriveMode("list")}
                title="List view"
                className={`rounded-md p-1.5 cursor-pointer ${
                  driveMode === "list"
                    ? "bg-slate-800 text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <List className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setDriveMode("grid")}
                title="Photo / Grid view"
                className={`rounded-md p-1.5 cursor-pointer ${
                  driveMode === "grid"
                    ? "bg-slate-800 text-slate-100"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleCopyShareLink()}
            title="Copy shareable Public PC link"
            className="inline-flex items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1.5 text-xs text-sky-200 cursor-pointer"
          >
            {copiedLink ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Copied!
              </>
            ) : (
              <>
                <Link2 className="h-3.5 w-3.5" />
                Share Link
              </>
            )}
          </button>

          <button
            type="button"
            disabled={loading}
            onClick={() => void load()}
            className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 p-1.5 text-slate-300 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/30 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Body */}
      <div className="flex-1 overflow-y-auto p-4">
        {loading && !data ? (
          <div className="p-10 text-center text-sm text-slate-400">
            Scanning relays for {label}&apos;s public files, notes, and media...
          </div>
        ) : tab === "drive" ? (
          data && data.folders.length === 0 && data.files.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-10 text-center text-sm text-slate-400">
              No public NostrPC Drive files shared by this user yet. Check their{" "}
              <button
                type="button"
                onClick={() => setTab("notes")}
                className="text-indigo-400 underline cursor-pointer"
              >
                Notes
              </button>{" "}
              or{" "}
              <button
                type="button"
                onClick={() => setTab("media")}
                className="text-indigo-400 underline cursor-pointer"
              >
                Media
              </button>{" "}
              tabs!
            </div>
          ) : (
            <div className="space-y-2">
              {folderBreadcrumbs.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 pb-1 text-xs text-slate-400">
                  <button
                    type="button"
                    onClick={() => setCurrentPublicFolderId(null)}
                    className="hover:text-indigo-300 cursor-pointer"
                  >
                    Public Drive
                  </button>
                  {folderBreadcrumbs.map((crumb) => (
                    <span key={crumb.id} className="inline-flex items-center gap-1">
                      <ChevronRight className="h-3.5 w-3.5 text-slate-600" />
                      <button
                        type="button"
                        onClick={() => setCurrentPublicFolderId(crumb.id)}
                        className="hover:text-indigo-300 text-slate-200 font-medium cursor-pointer"
                      >
                        {crumb.name}
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {visibleFolders.length === 0 && visibleFiles.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 p-8 text-center text-xs text-slate-400">
                  This public folder is empty.
                </div>
              ) : driveMode === "grid" ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                  {visibleFolders.map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => setCurrentPublicFolderId(folder.id)}
                      className="rounded-xl border border-slate-800 bg-slate-900/60 hover:border-sky-500/50 overflow-hidden text-left cursor-pointer transition"
                    >
                      <div className="aspect-square bg-slate-950/80 flex items-center justify-center">
                        <Folder className="h-10 w-10 text-sky-400" />
                      </div>
                      <div className="p-2 text-xs font-medium text-slate-200 truncate">
                        {folder.name}
                      </div>
                    </button>
                  ))}
                  {visibleFiles.map((file) => {
                    const directUrl = getPublicFileUrl(file);
                    const isImg = isPublicImage(file);
                    const isVid = isPublicVideo(file);
                    return (
                      <div
                        key={file.id}
                        className="rounded-xl border border-slate-800 bg-slate-900/60 hover:border-indigo-500/40 overflow-hidden flex flex-col"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (directUrl && (isImg || isVid)) {
                              setPreviewFile({ file, url: directUrl });
                            } else {
                              void handleDownloadPublicFile(file);
                            }
                          }}
                          className="aspect-square bg-slate-950 flex items-center justify-center overflow-hidden cursor-pointer"
                        >
                          {isImg && directUrl ? (
                            <img
                              src={directUrl}
                              alt={file.name}
                              loading="lazy"
                              className="w-full h-full object-cover"
                            />
                          ) : isVid ? (
                            <ImageIcon className="h-8 w-8 text-sky-400" />
                          ) : (
                            <FileText className="h-8 w-8 text-indigo-400" />
                          )}
                        </button>
                        <div className="p-2 flex items-center justify-between gap-1.5">
                          <span className="text-xs text-slate-200 truncate">{file.name}</span>
                          <button
                            type="button"
                            onClick={() => void handleDownloadPublicFile(file)}
                            title="Download"
                            className="rounded p-1 text-slate-400 hover:text-slate-100 hover:bg-slate-800 cursor-pointer shrink-0"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <>
                  {visibleFolders.map((folder) => (
                    <button
                      key={folder.id}
                      type="button"
                      onClick={() => setCurrentPublicFolderId(folder.id)}
                      className="w-full rounded-lg border border-slate-800 bg-slate-900/50 hover:bg-slate-800/70 px-3.5 py-2.5 flex items-center justify-between gap-2.5 text-left text-sm cursor-pointer transition"
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Folder className="h-4 w-4 text-sky-400 shrink-0" />
                        <span className="font-medium text-slate-200 truncate">{folder.name}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 text-slate-500 shrink-0" />
                    </button>
                  ))}
                  {visibleFiles.map((file) => {
                    const directUrl = getPublicFileUrl(file);
                    const previewable = Boolean(
                      directUrl && (isPublicImage(file) || isPublicVideo(file)),
                    );
                    return (
                      <div
                        key={file.id}
                        className="rounded-lg border border-slate-800 bg-slate-900/50 px-3.5 py-2.5 flex items-center justify-between gap-3 text-sm"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          {isPublicImage(file) && directUrl ? (
                            <img
                              src={directUrl}
                              alt={file.name}
                              loading="lazy"
                              onClick={() => setPreviewFile({ file, url: directUrl })}
                              className="h-8 w-8 rounded object-cover border border-slate-700 cursor-pointer shrink-0"
                            />
                          ) : (
                            <FileText className="h-4 w-4 text-indigo-400 shrink-0" />
                          )}
                          <span className="truncate text-slate-200">{file.name}</span>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          {previewable && directUrl && (
                            <button
                              type="button"
                              onClick={() => setPreviewFile({ file, url: directUrl })}
                              className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-2.5 py-1 text-xs text-indigo-200 cursor-pointer"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              View
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleDownloadPublicFile(file)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-xs text-slate-200 cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          )
        ) : tab === "notes" ? (
          readingNote ? (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => setReadingNoteId(null)}
                className="text-xs text-indigo-400 hover:underline cursor-pointer"
              >
                ← Back to {label}&apos;s Notes
              </button>
              <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-2">
                <div className="text-xs font-mono text-slate-400">
                  {readingNote.filename} · {new Date(readingNote.createdAt).toLocaleString()}
                </div>
                <pre className="whitespace-pre-wrap font-mono text-sm text-slate-100 leading-relaxed">
                  {readingNote.content}
                </pre>
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              {data?.notes.map((n) => (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => setReadingNoteId(n.id)}
                  className="w-full rounded-lg border border-slate-800/80 bg-slate-900/50 hover:bg-slate-800/70 px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-3 text-left text-xs cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2 min-w-0 sm:flex-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <FileText className="h-4 w-4 text-sky-400 shrink-0" />
                      <span className="font-medium text-slate-200 truncate sm:max-w-52">
                        {n.filename.replace(/^\d{4}-\d{2}-\d{2}_/, "")}
                      </span>
                      <span className="hidden sm:inline text-slate-400 truncate">
                        {n.content.replace(/\s+/g, " ").slice(0, 80)}
                      </span>
                    </div>
                    <span className="sm:hidden text-[11px] text-slate-500 shrink-0">
                      {new Date(n.createdAt).toLocaleDateString()}
                    </span>
                  </div>
                  <span className="sm:hidden pl-6 text-slate-400 truncate">
                    {n.content.replace(/\s+/g, " ").slice(0, 80)}
                  </span>
                  <span className="hidden sm:inline text-slate-500 shrink-0">
                    {new Date(n.createdAt).toLocaleDateString()}
                  </span>
                </button>
              ))}
            </div>
          )
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
            {data?.media.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (onOpenMedia) {
                    onOpenMedia(item);
                  } else {
                    window.open(item.url, "_blank", "noopener,noreferrer");
                  }
                }}
                className="rounded-xl border border-slate-800 bg-slate-900/60 hover:border-indigo-500/50 overflow-hidden text-left cursor-pointer"
              >
                <div className="aspect-square bg-slate-950 flex items-center justify-center overflow-hidden">
                  {item.mediaKind === "image" ? (
                    <img
                      src={item.url}
                      alt={item.filename}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <ImageIcon className="h-7 w-7 text-slate-500" />
                  )}
                </div>
                <div className="p-2 text-xs text-slate-300 truncate">{item.filename}</div>
              </button>
            ))}
          </div>
        )}
      </div>

      {previewFile && (
        <div
          onClick={() => setPreviewFile(null)}
          className="fixed inset-0 z-[10000] bg-black/90 backdrop-blur-sm flex flex-col items-center justify-center p-4 gap-3"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-4xl flex items-center justify-between gap-2 text-xs text-slate-200"
          >
            <span className="truncate font-medium">{previewFile.file.name}</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleDownloadPublicFile(previewFile.file)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 px-3 py-1.5 text-slate-200 cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                Download
              </button>
              <button
                type="button"
                onClick={() => setPreviewFile(null)}
                className="rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 p-1.5 text-slate-200 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[82dvh] flex items-center justify-center"
          >
            {isPublicVideo(previewFile.file) ? (
              <video
                src={previewFile.url}
                controls
                autoPlay
                playsInline
                className="max-w-full max-h-[82dvh] rounded-lg bg-black shadow-2xl"
              />
            ) : (
              <img
                src={previewFile.url}
                alt={previewFile.file.name}
                className="max-w-full max-h-[82dvh] object-contain rounded-lg shadow-2xl"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
}
