import { useEffect, useState } from "react";
import { FileText, Image as ImageIcon, Loader2, Maximize2, X } from "lucide-react";
import type { FileRecord } from "../../core/types";
import { useNostrPCStore } from "../../state/useNostrPCStore";

// Cache decrypted object URLs per (fileId, currentVersionId) for instant previews
const previewUrlCache = new Map<string, string>();

export function isImageFile(file: Pick<FileRecord, "mimeType" | "name">): boolean {
  return (
    file.mimeType.startsWith("image/") ||
    /\.(?:png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(file.name)
  );
}

export function isVideoFile(file: Pick<FileRecord, "mimeType" | "name">): boolean {
  return (
    file.mimeType.startsWith("video/") || /\.(?:mp4|webm|mov|m4v|ogv)$/i.test(file.name)
  );
}

export function isAudioFile(file: Pick<FileRecord, "mimeType" | "name">): boolean {
  return (
    file.mimeType.startsWith("audio/") || /\.(?:mp3|wav|ogg|m4a|flac|aac)$/i.test(file.name)
  );
}

export function isPreviewableMedia(file: Pick<FileRecord, "mimeType" | "name">): boolean {
  return isImageFile(file) || isVideoFile(file) || isAudioFile(file);
}

function useDecryptedMediaUrl(file: FileRecord, enabled: boolean) {
  const fs = useNostrPCStore((s) => s.fs);
  const cacheKey = `${file.id}:${file.currentVersionId}`;
  const [url, setUrl] = useState<string | null>(() => previewUrlCache.get(cacheKey) ?? null);
  const [loading, setLoading] = useState<boolean>(
    () => enabled && !previewUrlCache.has(cacheKey),
  );
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!enabled || !fs) return;
    const cached = previewUrlCache.get(cacheKey);
    if (cached) {
      setUrl(cached);
      setLoading(false);
      setError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    fs.downloadFile(file.id)
      .then((bytes) => {
        if (cancelled) return;
        const blob = new Blob([bytes], {
          type: file.mimeType || "application/octet-stream",
        });
        const objectUrl = URL.createObjectURL(blob);
        previewUrlCache.set(cacheKey, objectUrl);
        setUrl(objectUrl);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Preview unavailable");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [cacheKey, enabled, file.id, file.mimeType, fs]);

  return { url, loading, error };
}

/**
 * Compact thumbnail for My Drive / Public Drive grid view.
 */
export function DriveMediaThumbnail({ file }: { file: FileRecord }) {
  const isImg = isImageFile(file);
  const { url, loading } = useDecryptedMediaUrl(file, isImg);

  if (!isImg) {
    return (
      <div className="aspect-square w-full bg-slate-950/80 flex items-center justify-center text-indigo-400/80">
        {isVideoFile(file) ? (
          <ImageIcon className="h-8 w-8 text-sky-400" />
        ) : (
          <FileText className="h-8 w-8 text-indigo-400/80" />
        )}
      </div>
    );
  }

  return (
    <div className="aspect-square w-full bg-slate-950 flex items-center justify-center overflow-hidden">
      {url ? (
        <img
          src={url}
          alt={file.name}
          loading="lazy"
          className="w-full h-full object-cover"
        />
      ) : loading ? (
        <Loader2 className="h-5 w-5 text-slate-500 animate-spin" />
      ) : (
        <ImageIcon className="h-7 w-7 text-slate-600" />
      )}
    </div>
  );
}

/**
 * Rich inline preview for FileInspector (images with click-to-zoom lightbox, video, audio).
 */
export function DriveInspectorMediaPreview({ file }: { file: FileRecord }) {
  const previewable = isPreviewableMedia(file);
  const { url, loading, error } = useDecryptedMediaUrl(file, previewable);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  if (!previewable) return null;

  return (
    <div className="p-4 border-b border-slate-800 space-y-2">
      {loading && !url ? (
        <div className="h-40 rounded-lg border border-slate-800 bg-slate-950/70 flex flex-col items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-5 w-5 animate-spin text-indigo-400" />
          <span>
            {file.visibility === "private" ? "Decrypting preview…" : "Loading preview…"}
          </span>
        </div>
      ) : error ? (
        <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-xs text-slate-400">
          Preview unavailable: {error}
        </div>
      ) : url ? (
        <>
          {isImageFile(file) && (
            <div className="relative group rounded-lg overflow-hidden border border-slate-800 bg-slate-950">
              <img
                src={url}
                alt={file.name}
                onClick={() => setLightboxOpen(true)}
                className="w-full max-h-56 object-contain cursor-zoom-in bg-slate-950"
              />
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                title="View full screen"
                className="absolute bottom-2 right-2 rounded-md bg-slate-950/80 border border-slate-700/80 p-1.5 text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {isVideoFile(file) && (
            <video
              src={url}
              controls
              playsInline
              className="w-full max-h-56 rounded-lg border border-slate-800 bg-black"
            />
          )}

          {isAudioFile(file) && (
            <audio src={url} controls className="w-full" />
          )}

          <div className="text-[10px] text-slate-500">
            {file.visibility === "private"
              ? "Decrypted locally in browser (AES-256-GCM)"
              : "Served directly from Blossom"}
          </div>
        </>
      ) : null}

      {lightboxOpen && url && isImageFile(file) && (
        <div
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-[10000] bg-black/90 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            className="fixed top-4 right-4 rounded-full bg-slate-900/90 border border-slate-700 p-2 text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={url}
            alt={file.name}
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-full object-contain rounded-lg shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
