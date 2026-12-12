import { useEffect, useRef, useState } from "react";
import {
  Lock,
  MessageSquare,
  RefreshCw,
  Save,
  Send,
} from "lucide-react";
import type { DocChatMessage, SharedFileItem } from "../core/sharing/sharing";
import { formatShortPubkey } from "../nostr/social/contacts";
import { useNostrPCStore } from "../state/useNostrPCStore";

interface SharedDocEditorWindowProps {
  initialItem: SharedFileItem;
}

export function SharedDocEditorWindow({ initialItem }: SharedDocEditorWindowProps) {
  const {
    vault,
    sharedFiles,
    downloadSharedFileBytes,
    saveSharedDocumentUpdate,
    loadSharedFiles,
    fetchDocChat,
    sendDocChat,
  } = useNostrPCStore();

  const [item, setItem] = useState<SharedFileItem>(initialItem);
  const [content, setContent] = useState("");
  const [lastSyncedContent, setLastSyncedContent] = useState("");
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [saving, setSaving] = useState(false);
  const [autoSyncNote, setAutoSyncNote] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(true);
  const [messages, setMessages] = useState<DocChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const canEdit = item.permission === "edit" || item.ownerPubkey === vault?.pubkey;
  const isDirty = content !== lastSyncedContent;

  // Check if store has a newer revision from the collaborator
  const latestInStore = sharedFiles.find(
    (s) => s.fileId === item.fileId && s.recipientPubkey === item.recipientPubkey,
  );
  const hasNewerRemote = Boolean(
    latestInStore &&
      (latestInStore.revision > item.revision ||
        latestInStore.updatedAt > item.updatedAt),
  );

  const loadDocument = async (target: SharedFileItem, silent = false) => {
    if (!silent) setLoadingDoc(true);
    setError(null);
    try {
      const bytes = await downloadSharedFileBytes(target);
      const decoded = new TextDecoder().decode(bytes);
      setContent(decoded);
      setLastSyncedContent(decoded);
      setItem(target);
      if (silent) {
        setAutoSyncNote(`Auto-synced rev ${target.revision}`);
        setTimeout(() => setAutoSyncNote(null), 3000);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (!silent) setLoadingDoc(false);
    }
  };

  const refreshChat = async () => {
    try {
      const msgs = await fetchDocChat(item.fileId, item.peerPubkey);
      setMessages(msgs);
    } catch {
      // ignore transient relay errors
    }
  };

  useEffect(() => {
    void loadDocument(initialItem, false);
    void refreshChat();
    const timer = setInterval(() => {
      void refreshChat();
      void loadSharedFiles();
    }, 5_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialItem.fileId, initialItem.peerPubkey]);

  // Auto-apply newer collaborator version when the user has NO unsaved local edits
  useEffect(() => {
    if (hasNewerRemote && latestInStore && !isDirty && !saving && !loadingDoc) {
      void loadDocument(latestInStore, true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasNewerRemote, latestInStore?.eventId, isDirty, saving, loadingDoc]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const updated = await saveSharedDocumentUpdate(item, content);
      if (updated) {
        setItem(updated);
        setLastSyncedContent(content);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatDraft.trim()) return;
    setSendingChat(true);
    try {
      const msg = await sendDocChat(item.fileId, item.peerPubkey, chatDraft);
      if (msg) {
        setMessages((prev) => [...prev, msg]);
        setChatDraft("");
      }
    } finally {
      setSendingChat(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col bg-slate-950 text-slate-100 min-h-0">
      {/* Top Toolbar */}
      <div className="px-3 py-2 border-b border-slate-800 bg-slate-900/80 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2 min-w-0">
          <Lock className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
          <span className="font-semibold text-slate-100 truncate">{item.fileName}</span>
          <span className="rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] text-indigo-200">
            rev {item.revision} · {canEdit ? "Read & Edit" : "Read-Only"}
          </span>
          {isDirty && (
            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] text-amber-300">
              Unsaved edits
            </span>
          )}
          {autoSyncNote && !isDirty && (
            <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] text-emerald-300">
              {autoSyncNote}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              void loadSharedFiles();
              void refreshChat();
            }}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 text-slate-200 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync
          </button>

          {canEdit && (
            <button
              type="button"
              disabled={loadingDoc || saving || !isDirty}
              onClick={() => void handleSave()}
              className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 px-3 py-1.5 font-medium text-white cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? "Saving..." : "Save Version"}
            </button>
          )}

          <button
            type="button"
            onClick={() => setChatOpen((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 cursor-pointer ${
              chatOpen
                ? "border-indigo-500/40 bg-indigo-500/20 text-indigo-200"
                : "border-slate-700 bg-slate-800 text-slate-300"
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            Chat ({messages.length})
          </button>
        </div>
      </div>

      {/* Collaborator Update Banner (only shown when user has unsaved local edits) */}
      {hasNewerRemote && latestInStore && isDirty && (
        <div className="px-4 py-2 bg-amber-500/15 border-b border-amber-500/30 text-xs text-amber-200 flex items-center justify-between gap-2">
          <span>
            Collaborator saved rev {latestInStore.revision} while you have unsaved edits.
            Your changes are preserved.
          </span>
          <button
            type="button"
            onClick={() => void loadDocument(latestInStore, false)}
            className="rounded bg-amber-500/25 hover:bg-amber-500/35 px-2.5 py-1 font-medium cursor-pointer shrink-0"
          >
            Discard Mine & Load Latest
          </button>
        </div>
      )}

      {error && (
        <div className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/30 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Split Pane: Document Editor + Side-by-Side Encrypted Chat */}
      <div className="flex-1 flex min-h-0">
        <div className="flex-1 flex flex-col min-w-0">
          {loadingDoc ? (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
              Downloading & decrypting shared document...
            </div>
          ) : (
            <textarea
              value={content}
              readOnly={!canEdit}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Shared encrypted document..."
              className="flex-1 w-full bg-slate-950 p-4 font-mono text-sm text-slate-100 leading-relaxed focus:outline-none resize-none"
            />
          )}
        </div>

        {/* Side-by-Side NIP-44 Encrypted Document Chat */}
        {chatOpen && (
          <aside className="w-72 shrink-0 border-l border-slate-800 bg-slate-900/60 flex flex-col min-h-0">
            <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5 text-indigo-400" />
                Document Chat
              </span>
              <span className="font-mono text-[10px] text-slate-500">
                {formatShortPubkey(item.peerPubkey)}
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
              {messages.length === 0 ? (
                <div className="text-center text-slate-500 py-8">
                  End-to-end encrypted NIP-44 chat scoped to this document.
                </div>
              ) : (
                messages.map((m) => {
                  const isMe = m.senderPubkey === vault?.pubkey;
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}
                    >
                      <div
                        className={`max-w-[90%] rounded-lg px-2.5 py-1.5 leading-relaxed ${
                          isMe
                            ? "bg-indigo-600 text-white"
                            : "bg-slate-800 text-slate-200"
                        }`}
                      >
                        {m.text}
                      </div>
                      <span className="text-[9px] text-slate-500 mt-0.5">
                        {new Date(m.createdAt).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </div>
                  );
                })
              )}
              <div ref={chatEndRef} />
            </div>

            <form
              onSubmit={(e) => void handleSendChat(e)}
              className="p-2 border-t border-slate-800 flex gap-1.5"
            >
              <input
                type="text"
                value={chatDraft}
                onChange={(e) => setChatDraft(e.target.value)}
                placeholder="Encrypted message..."
                className="flex-1 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={!chatDraft.trim() || sendingChat}
                className="rounded-md bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 p-1.5 text-white cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </aside>
        )}
      </div>
    </div>
  );
}
