import { useState } from "react";
import { FileDown, Save, Trash2 } from "lucide-react";
import type { NostrNoteItem } from "../nostr/social/feed";
import { useNostrPCStore } from "../state/useNostrPCStore";

interface NotepadWindowProps {
  note: NostrNoteItem | null; // null = compose a brand-new note.txt
  onClose: () => void;
}

export function NotepadWindow({ note, onClose }: NotepadWindowProps) {
  const { publishNostrNote, editNostrNote, deleteNostrNote, saveNoteToDocuments } =
    useNostrPCStore();

  const [content, setContent] = useState(note?.content ?? "");
  const [retireOld, setRetireOld] = useState(true);
  const [saving, setSaving] = useState(false);

  const isDirty = note ? content.trim() !== note.content.trim() : content.trim().length > 0;

  const handleSave = async () => {
    if (!content.trim()) return;
    setSaving(true);
    try {
      if (note) {
        await editNostrNote(note, content, retireOld);
      } else {
        await publishNostrNote(content);
      }
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!note) return;
    setSaving(true);
    try {
      await deleteNostrNote(note);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-slate-950 text-slate-100 min-h-0">
      {/* Notepad Menu / Toolbar */}
      <div className="px-3 py-2 border-b border-slate-800 bg-slate-900/70 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={!isDirty || saving}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 px-3 py-1.5 font-medium text-white cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            {saving ? "Publishing..." : note ? "Save & Publish Update" : "Publish Note"}
          </button>

          {note && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void saveNoteToDocuments(note, "private")}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 text-slate-200 cursor-pointer"
            >
              <FileDown className="h-3.5 w-3.5 text-indigo-400" />
              Save Encrypted Copy
            </button>
          )}
        </div>

        {note && (
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleDelete()}
            className="inline-flex items-center gap-1.5 rounded-md border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 px-2.5 py-1.5 text-rose-300 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete (Shadow File)
          </button>
        )}
      </div>

      {/* Editor Surface */}
      <textarea
        value={content}
        onChange={(e) => setContent(e.target.value)}
        placeholder="Write your Nostr note here..."
        className="flex-1 w-full bg-slate-950 p-4 font-mono text-sm text-slate-100 leading-relaxed focus:outline-none resize-none"
      />

      {/* Footer Status Bar */}
      <div className="px-3 py-2 border-t border-slate-800 bg-slate-900/70 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        {note ? (
          <>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={retireOld}
                onChange={(e) => setRetireOld(e.target.checked)}
                className="accent-indigo-500"
              />
              <span>On save, send NIP-09 delete for old version (track in Shadow Files)</span>
            </label>
            <span className="font-mono text-slate-500">
              Kind {note.kind} · {note.relays.length} relay(s) · {note.id.slice(0, 10)}…
            </span>
          </>
        ) : (
          <span>New Nostr Kind 1 text note · will publish equally to all write relays</span>
        )}
      </div>
    </div>
  );
}
