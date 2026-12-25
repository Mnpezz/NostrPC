import { useState } from "react";
import { Globe, Lock, Upload, Users, X } from "lucide-react";
import type { Visibility } from "../../core/types";

interface UploadModalProps {
  initialFiles?: File[];
  defaultVisibility?: Visibility;
  folderOptions?: Array<{ id: string; label: string }>;
  defaultFolderId?: string;
  onClose: () => void;
  onUpload: (
    files: File[],
    visibility: Visibility,
    tags: string[],
    parentFolderId?: string,
  ) => Promise<void>;
}

function formatTotalBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function UploadModal({
  initialFiles,
  defaultVisibility = "private",
  folderOptions,
  defaultFolderId,
  onClose,
  onUpload,
}: UploadModalProps) {
  const [selectedFiles, setSelectedFiles] = useState<File[]>(initialFiles ?? []);
  const [visibility, setVisibility] = useState<Visibility>(defaultVisibility);
  const [selectedFolderId, setSelectedFolderId] = useState<string>(
    defaultFolderId ?? folderOptions?.[0]?.id ?? "",
  );
  const [tagsInput, setTagsInput] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const totalBytes = selectedFiles.reduce((acc, f) => acc + f.size, 0);

  const handleAddFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    setSelectedFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}:${f.lastModified}`));
      const next = [...prev];
      for (const f of incoming) {
        const key = `${f.name}:${f.size}:${f.lastModified}`;
        if (!seen.has(key)) {
          seen.add(key);
          next.push(f);
        }
      }
      return next;
    });
  };

  const handleRemoveFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedFiles.length === 0) return;
    setSubmitting(true);
    try {
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await onUpload(selectedFiles, visibility, tags, selectedFolderId || undefined);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="max-w-md w-full rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-100">
            Upload File{selectedFiles.length > 1 ? "s" : ""}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-400">
              Select files (photos, videos, docs — multiple allowed)
            </label>
            <label className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-700 bg-slate-950/60 p-4 hover:border-indigo-500/60 transition cursor-pointer">
              <Upload className="h-5 w-5 text-slate-400 mb-1" />
              <span className="text-sm text-slate-200 text-center">
                {selectedFiles.length === 0
                  ? "Choose one or more files"
                  : `${selectedFiles.length} file${selectedFiles.length === 1 ? "" : "s"} selected (${formatTotalBytes(totalBytes)}) · Tap to add more`}
              </span>
              <input
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  handleAddFiles(e.target.files);
                  e.target.value = "";
                }}
              />
            </label>

            {selectedFiles.length > 0 && (
              <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/70 divide-y divide-slate-800/70">
                {selectedFiles.map((f, idx) => (
                  <div
                    key={`${f.name}-${f.size}-${idx}`}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-xs"
                  >
                    <span className="truncate text-slate-200">{f.name}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] text-slate-500">
                        {formatTotalBytes(f.size)}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveFile(idx)}
                        className="text-slate-500 hover:text-rose-400 cursor-pointer"
                        title="Remove file"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {folderOptions && folderOptions.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-400 mb-1.5">
                Destination folder
              </label>
              <select
                value={selectedFolderId}
                onChange={(e) => setSelectedFolderId(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-sky-500"
              >
                {folderOptions.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">
              Privacy setting (applies to {selectedFiles.length > 1 ? "all selected files" : "this file"})
            </label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  {
                    id: "private",
                    label: "Private",
                    desc: "Encrypted",
                    icon: Lock,
                  },
                  {
                    id: "shared",
                    label: "Shared",
                    desc: "Encrypted",
                    icon: Users,
                  },
                  {
                    id: "public",
                    label: "Public",
                    desc: "Plaintext",
                    icon: Globe,
                  },
                ] as const
              ).map((opt) => {
                const Icon = opt.icon;
                const active = visibility === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setVisibility(opt.id)}
                    className={`rounded-lg border p-2.5 text-left transition cursor-pointer ${
                      active
                        ? "border-indigo-500 bg-indigo-500/15 text-indigo-100"
                        : "border-slate-800 bg-slate-950/60 text-slate-300 hover:border-slate-700"
                    }`}
                  >
                    <Icon className="h-4 w-4 mb-1" />
                    <div className="text-xs font-medium">{opt.label}</div>
                    <div className="text-[10px] text-slate-400">{opt.desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1">
              Tags (optional, comma-separated)
            </label>
            <input
              type="text"
              value={tagsInput}
              onChange={(e) => setTagsInput(e.target.value)}
              placeholder="e.g. photos, 2026, backup"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={selectedFiles.length === 0 || submitting}
              className="rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              {submitting
                ? "Uploading..."
                : selectedFiles.length > 1
                  ? `Upload ${selectedFiles.length} Files`
                  : "Upload & Replicate"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
