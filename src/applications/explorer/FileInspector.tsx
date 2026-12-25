import { useRef, useState } from "react";
import {
  Clock,
  Copy,
  Download,
  Edit3,
  FolderInput,
  Globe,
  Lock,
  RotateCcw,
  Send,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import type { FileRecord } from "../../core/types";
import { useNostrPCStore } from "../../state/useNostrPCStore";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

import type { GroupDocItem } from "../../core/sharing/groupDocs";
import type { SharedFileItem } from "../../core/sharing/sharing";
import { getProfileLabel } from "../../nostr/social/contacts";
import { DriveInspectorMediaPreview } from "./DriveMediaPreview";

export function FileInspector({
  file,
  onEditFile,
  onOpenSharedDoc,
  onOpenGroupDoc,
}: {
  file: FileRecord;
  onEditFile?: (file: FileRecord) => void;
  onOpenSharedDoc?: (item: SharedFileItem) => void;
  onOpenGroupDoc?: (groupDoc: GroupDocItem) => void;
}) {
  const {
    allFolders,
    contacts,
    selectedFileVersions,
    selectFile,
    downloadFile,
    uploadNewVersion,
    renameFile,
    moveFile,
    duplicateFile,
    restoreVersion,
    trashFile,
    shareFileWithUser,
    shareAsGroupDoc,
    publishDriveFileToNostr,
  } = useNostrPCStore();

  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(file.name);
  const [moving, setMoving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shareRecipient, setShareRecipient] = useState("");
  const [sharePermission, setSharePermission] = useState<"edit" | "read">("edit");
  const [posting, setPosting] = useState(false);
  const [postCaption, setPostCaption] = useState("");
  const newVersionInputRef = useRef<HTMLInputElement>(null);

  const isTextEditable =
    file.mimeType.startsWith("text/") ||
    file.name.endsWith(".md") ||
    file.name.endsWith(".txt") ||
    file.name.endsWith(".json");

  const VisibilityIcon =
    file.visibility === "private"
      ? Lock
      : file.visibility === "shared"
        ? Users
        : Globe;

  return (
    <aside className="w-full md:w-80 shrink-0 border-l border-slate-800 bg-slate-900/95 md:bg-slate-900/70 flex flex-col overflow-y-auto">
      <div className="p-4 border-b border-slate-800 flex items-start justify-between gap-2">
        <div className="min-w-0">
          {renaming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (nameDraft.trim()) {
                  void renameFile(file.id, nameDraft.trim());
                }
                setRenaming(false);
              }}
              className="flex gap-1"
            >
              <input
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                autoFocus
                className="w-full rounded border border-indigo-500 bg-slate-950 px-2 py-1 text-xs text-slate-100"
              />
              <button
                type="submit"
                className="rounded bg-indigo-600 px-2 py-1 text-xs text-white cursor-pointer"
              >
                Save
              </button>
            </form>
          ) : (
            <h3 className="text-sm font-semibold text-slate-100 truncate">{file.name}</h3>
          )}
          <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1 capitalize">
              <VisibilityIcon className="h-3 w-3" />
              {file.visibility}
            </span>
            <span>·</span>
            <span>{formatBytes(file.size)}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void selectFile(null)}
          className="text-slate-400 hover:text-slate-200 cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Inline Photo / Video / Audio Preview */}
      <DriveInspectorMediaPreview file={file} />

      {/* Primary actions */}
      <div className="p-4 border-b border-slate-800 space-y-2">
        {isTextEditable && onEditFile && (
          <button
            type="button"
            onClick={() => onEditFile(file)}
            className="w-full flex items-center justify-center gap-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-2 text-xs font-medium text-white cursor-pointer"
          >
            <Edit3 className="h-3.5 w-3.5" />
            Open & Edit Note
          </button>
        )}

        <button
          type="button"
          onClick={() => setSharing((v) => !v)}
          className="w-full flex items-center justify-center gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-3 py-2 text-xs font-medium text-indigo-200 cursor-pointer"
        >
          <Users className="h-3.5 w-3.5" />
          {isTextEditable
            ? "Share as Group Doc (Multi-Person)"
            : "Share with Collaborator (NIP-44)"}
        </button>

        {sharing && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!shareRecipient.trim()) return;
              if (isTextEditable) {
                const groupDoc = await shareAsGroupDoc(
                  file,
                  shareRecipient,
                  sharePermission,
                );
                if (groupDoc) {
                  setSharing(false);
                  setShareRecipient("");
                  onOpenGroupDoc?.(groupDoc);
                }
              } else {
                const shared = await shareFileWithUser(
                  file,
                  shareRecipient,
                  sharePermission,
                );
                if (shared) {
                  setSharing(false);
                  setShareRecipient("");
                  onOpenSharedDoc?.(shared);
                }
              }
            }}
            className="rounded-lg border border-slate-700 bg-slate-950/80 p-3 space-y-2 text-xs"
          >
            {contacts.length > 0 && (
              <select
                value=""
                onChange={(e) => {
                  if (e.target.value) setShareRecipient(e.target.value);
                }}
                className="w-full rounded border border-slate-700 bg-slate-900 px-2 py-1.5 text-xs text-slate-200"
              >
                <option value="">Pick from Contacts…</option>
                {contacts.map((c) => (
                  <option key={c.pubkey} value={c.pubkey}>
                    {getProfileLabel(c)}
                  </option>
                ))}
              </select>
            )}
            <input
              type="text"
              value={shareRecipient}
              onChange={(e) => setShareRecipient(e.target.value)}
              placeholder="or paste npub1... / hex pubkey"
              className="w-full rounded border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600"
            />
            <div className="flex items-center justify-between gap-2">
              <select
                value={sharePermission}
                onChange={(e) => setSharePermission(e.target.value as "edit" | "read")}
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-200"
              >
                <option value="edit">Can Edit + Chat</option>
                <option value="read">Read-Only + Chat</option>
              </select>
              <button
                type="submit"
                disabled={!shareRecipient.trim()}
                className="rounded bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 px-3 py-1 text-xs font-medium text-white cursor-pointer"
              >
                Share & Open
              </button>
            </div>
          </form>
        )}

        <button
          type="button"
          onClick={() => setPosting((v) => !v)}
          className="w-full flex items-center justify-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 px-3 py-2 text-xs font-medium text-sky-200 cursor-pointer"
        >
          <Send className="h-3.5 w-3.5" />
          {isTextEditable ? "Publish Draft to Nostr" : "Post to Nostr (Blossom)"}
        </button>

        {posting && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await publishDriveFileToNostr(file, {
                caption: postCaption.trim() || undefined,
              });
              setPosting(false);
              setPostCaption("");
            }}
            className="rounded-lg border border-slate-700 bg-slate-950/80 p-3 space-y-2 text-xs"
          >
            {isTextEditable ? (
              <p className="text-[11px] text-slate-400">
                Publishes this draft&apos;s text publicly as a Nostr <code>Kind 1</code> note.
                Your private encrypted draft stays safely in My Drive.
              </p>
            ) : (
              <>
                <p className="text-[11px] text-slate-400">
                  {file.visibility === "public"
                    ? "Posts your public Blossom URL with NIP-92 imeta tags."
                    : "Decrypts locally, uploads a public copy to your Blossom server, and posts it to Nostr with NIP-92 imeta tags."}
                </p>
                <textarea
                  rows={2}
                  value={postCaption}
                  onChange={(e) => setPostCaption(e.target.value)}
                  placeholder="Optional caption for your Nostr post..."
                  className="w-full rounded border border-slate-700 bg-slate-900 p-2 text-xs text-slate-100 placeholder:text-slate-600 resize-none"
                />
              </>
            )}
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={() => setPosting(false)}
                className="rounded border border-slate-700 px-2.5 py-1 text-xs text-slate-400 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded bg-sky-600 hover:bg-sky-500 px-3 py-1 text-xs font-medium text-white cursor-pointer"
              >
                Post Now
              </button>
            </div>
          </form>
        )}

        <button
          type="button"
          onClick={() => void downloadFile(file)}
          className="w-full flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-2 text-xs font-medium text-white cursor-pointer"
        >
          <Download className="h-3.5 w-3.5" />
          Download (Verify SHA-256)
        </button>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => newVersionInputRef.current?.click()}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            New Version
          </button>
          <input
            ref={newVersionInputRef}
            type="file"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadNewVersion(file.id, f);
              e.target.value = "";
            }}
          />

          <button
            type="button"
            onClick={() => {
              setNameDraft(file.name);
              setRenaming(true);
            }}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <Edit3 className="h-3.5 w-3.5" />
            Rename
          </button>

          <button
            type="button"
            onClick={() => setMoving((v) => !v)}
            className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <FolderInput className="h-3.5 w-3.5" />
            Move
          </button>

          <button
            type="button"
            onClick={() => void duplicateFile(file.id)}
            title="Create an independent copy in this folder (great for sharing without touching the original)"
            className="flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <Copy className="h-3.5 w-3.5" />
            Make a Copy
          </button>

          <button
            type="button"
            onClick={() => void trashFile(file.id)}
            className="col-span-2 flex items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1.5 text-xs text-rose-300 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Trash
          </button>
        </div>

        {moving && (
          <div className="pt-2">
            <label className="block text-[11px] text-slate-400 mb-1">Move to folder:</label>
            <select
              value={file.parentId}
              onChange={(e) => {
                void moveFile(file.id, e.target.value);
                setMoving(false);
              }}
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-200"
            >
              {allFolders.map((folder) => (
                <option key={folder.id} value={folder.id}>
                  {folder.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>

      {/* Metadata */}
      <div className="p-4 border-b border-slate-800 space-y-1.5 text-[11px]">
        <div className="flex justify-between">
          <span className="text-slate-500">Permanent ID</span>
          <span className="font-mono text-slate-300">{file.id.slice(0, 12)}…</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">MIME Type</span>
          <span className="text-slate-300 truncate max-w-44">{file.mimeType}</span>
        </div>
        <div className="flex justify-between">
          <span className="text-slate-500">Revision</span>
          <span className="text-slate-300">rev {file.revision}</span>
        </div>
        {file.tags.length > 0 && (
          <div className="pt-1 flex flex-wrap gap-1">
            {file.tags.map((t) => (
              <span
                key={t}
                className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300"
              >
                #{t}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Immutable Version History */}
      <div className="p-4 space-y-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-300">
          <Clock className="h-3.5 w-3.5 text-indigo-400" />
          Version History ({selectedFileVersions.length})
        </div>

        <div className="space-y-2">
          {selectedFileVersions.map((ver) => {
            const isCurrent = ver.id === file.currentVersionId;
            return (
              <div
                key={ver.id}
                className={`rounded-lg border p-2.5 text-xs ${
                  isCurrent
                    ? "border-indigo-500/40 bg-indigo-500/10"
                    : "border-slate-800 bg-slate-950/60"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-200">
                    Version {ver.revision}
                    {isCurrent && (
                      <span className="ml-1.5 rounded bg-indigo-500/30 px-1.5 py-0.5 text-[10px] text-indigo-200">
                        Current
                      </span>
                    )}
                  </span>
                  <span className="text-[10px] text-slate-400">
                    {formatBytes(ver.plaintextSize)}
                  </span>
                </div>
                <div className="mt-1 font-mono text-[10px] text-slate-500 truncate">
                  blob: {ver.blobSha256.slice(0, 16)}…
                </div>
                <div className="mt-1 text-[10px] text-slate-500">
                  {new Date(ver.createdAt).toLocaleString()} · {ver.blossomServers.length} host(s)
                </div>
                <div className="mt-2 flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => void downloadFile(file, ver.id)}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-800 cursor-pointer"
                  >
                    <Download className="h-3 w-3" />
                    Download
                  </button>
                  {!isCurrent && (
                    <button
                      type="button"
                      onClick={() => void restoreVersion(file.id, ver.id)}
                      className="inline-flex items-center gap-1 rounded border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[10px] text-indigo-200 hover:bg-indigo-500/25 cursor-pointer"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Restore
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
