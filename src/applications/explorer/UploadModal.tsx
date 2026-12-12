import { useState } from "react";
import { Globe, Lock, Upload, Users, X } from "lucide-react";
import type { Visibility } from "../../core/types";

interface UploadModalProps {
  initialFile?: File | null;
  onClose: () => void;
  onUpload: (file: File, visibility: Visibility, tags: string[]) => Promise<void>;
}

export function UploadModal({ initialFile, onClose, onUpload }: UploadModalProps) {
  const [file, setFile] = useState<File | null>(initialFile ?? null);
  const [visibility, setVisibility] = useState<Visibility>("private");
  const [tagsInput, setTagsInput] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setSubmitting(true);
    try {
      const tags = tagsInput
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean);
      await onUpload(file, visibility, tags);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="max-w-md w-full rounded-xl border border-slate-700 bg-slate-900 p-6 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-100">Upload File</h2>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-slate-200 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">
              Select file
            </label>
            <label className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-700 bg-slate-950/60 p-4 hover:border-indigo-500/60 transition cursor-pointer">
              <Upload className="h-5 w-5 text-slate-400 mb-1" />
              <span className="text-sm text-slate-200 truncate max-w-full">
                {file ? `${file.name} (${(file.size / 1024).toFixed(1)} KB)` : "Choose a file from disk"}
              </span>
              <input
                type="file"
                className="hidden"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-400 mb-1.5">
              Privacy setting (required per file)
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
              placeholder="e.g. finance, 2026, receipts"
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
              disabled={!file || submitting}
              className="rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              {submitting ? "Uploading..." : "Upload & Replicate"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
