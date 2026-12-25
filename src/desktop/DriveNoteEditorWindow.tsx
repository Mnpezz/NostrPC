import { useEffect, useState } from "react";
import { Globe, Lock, Save, Send } from "lucide-react";
import type { FileRecord, Visibility } from "../core/types";
import { useNostrPCStore } from "../state/useNostrPCStore";

interface DriveNoteEditorWindowProps {
  /** Existing Drive file to edit, or null to create a new personal note in parentFolderId */
  file: FileRecord | null;
  parentFolderId: string;
  onClose: () => void;
}

export function DriveNoteEditorWindow({
  file,
  parentFolderId,
  onClose,
}: DriveNoteEditorWindowProps) {
  const { fs, allFolders, refreshAll, selectFile, publishNostrNote } = useNostrPCStore();
  const parentFolder = allFolders.find((f) => f.id === parentFolderId);
  const defaultVisibility: Visibility =
    file?.visibility ?? (parentFolder?.visibility === "public" ? "public" : "private");

  const [filename, setFilename] = useState(
    file?.name ?? `note-${new Date().toISOString().slice(0, 10)}.md`,
  );
  const [visibility, setVisibility] = useState<Visibility>(defaultVisibility);
  const [content, setContent] = useState("");
  const [loading, setLoading] = useState(Boolean(file));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!file || !fs) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fs.downloadFile(file.id)
      .then((bytes) => {
        if (!cancelled) {
          setContent(new TextDecoder().decode(bytes));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [file, fs]);

  const handleSave = async () => {
    if (!fs) return;
    const trimmedName = filename.trim() || "untitled.md";
    setSaving(true);
    setError(null);
    try {
      const bytes = new TextEncoder().encode(content);
      const mimeType = trimmedName.endsWith(".md") ? "text/markdown" : "text/plain";

      if (file) {
        await fs.updateFile(file.id, { bytes, mimeType });
        await refreshAll();
        await selectFile(file.id);
      } else {
        const handle = await fs.createFile(
          parentFolderId,
          { name: trimmedName, bytes, mimeType },
          { visibility, tags: ["personal-note"] },
        );
        await refreshAll();
        if (handle.result) {
          await selectFile(handle.result.id);
        }
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handlePublishDraftToNostr = async () => {
    if (!content.trim()) return;
    setSaving(true);
    setError(null);
    try {
      await publishNostrNote(content);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-slate-950 text-slate-100 min-h-0">
      {/* Toolbar */}
      <div className="px-3 py-2 border-b border-slate-800 bg-slate-900/70 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          {file ? (
            <span className="font-medium text-slate-200 truncate">{file.name}</span>
          ) : (
            <input
              type="text"
              value={filename}
              onChange={(e) => setFilename(e.target.value)}
              placeholder="filename.md"
              className="rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100 w-52 focus:outline-none focus:border-indigo-500"
            />
          )}

          {!file && (
            <div className="flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setVisibility("private")}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer ${
                  visibility === "private"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Lock className="h-3 w-3" />
                Private
              </button>
              <button
                type="button"
                onClick={() => setVisibility("public")}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded cursor-pointer ${
                  visibility === "public"
                    ? "bg-indigo-600 text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Globe className="h-3 w-3" />
                Public
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={loading || saving || !content.trim()}
            onClick={() => void handlePublishDraftToNostr()}
            title="Publish this draft publicly as a Nostr Kind 1 note"
            className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 px-3 py-1.5 font-medium text-sky-200 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            Publish to Nostr
          </button>

          <button
            type="button"
            disabled={loading || saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3 py-1.5 font-medium text-white cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            {saving
              ? "Saving..."
              : file
                ? "Save New Version"
                : "Save to My Drive"}
          </button>
        </div>
      </div>

      {error && (
        <div className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/30 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Editor */}
      {loading ? (
        <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
          Decrypting note from local cache / Blossom...
        </div>
      ) : (
        <textarea
          value={content}
          onChange={(e) => setContent(e.target.value)}
          placeholder="Write your private encrypted note here (Markdown or plain text)..."
          className="flex-1 w-full bg-slate-950 p-4 font-mono text-sm text-slate-100 leading-relaxed focus:outline-none resize-none"
        />
      )}

      {/* Status Footer */}
      <div className="px-3 py-2 border-t border-slate-800 bg-slate-900/70 flex items-center justify-between text-[11px] text-slate-400">
        <span>
          {visibility === "private"
            ? "AES-256-GCM encrypted locally before uploading to Blossom"
            : "Public plaintext document stored on Blossom"}
        </span>
        <span>
          {file ? `Creates immutable version rev ${file.revision + 1}` : "Saved to My Drive"}
        </span>
      </div>
    </div>
  );
}
