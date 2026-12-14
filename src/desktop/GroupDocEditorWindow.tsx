import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  GitMerge,
  HardDrive,
  History,
  Lock,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  UserMinus,
  UserPlus,
  Users,
} from "lucide-react";
import {
  mergeGroupDocContent,
  type GroupChatMessage,
  type GroupDocItem,
  type GroupDocRevision,
} from "../core/sharing/groupDocs";
import { formatShortPubkey, getProfileLabel } from "../nostr/social/contacts";
import { useNostrPCStore } from "../state/useNostrPCStore";

interface GroupDocEditorWindowProps {
  initialGroupDoc: GroupDocItem;
}

export function GroupDocEditorWindow({ initialGroupDoc }: GroupDocEditorWindowProps) {
  const {
    vault,
    contacts,
    groupDocs,
    addGroupDocMember,
    removeGroupDocMember,
    fetchGroupDocHistory,
    saveGroupDocRevision,
    saveGroupDocToDrive,
    fetchGroupChat,
    sendGroupChat,
    loadGroupDocs,
  } = useNostrPCStore();

  const liveGroupDoc =
    groupDocs.find((g) => g.groupId === initialGroupDoc.groupId) ?? initialGroupDoc;
  const isOwner = liveGroupDoc.ownerPubkey === vault?.pubkey;

  const [history, setHistory] = useState<GroupDocRevision[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [currentRev, setCurrentRev] = useState<GroupDocRevision | null>(null);
  const [remotePendingRev, setRemotePendingRev] = useState<GroupDocRevision | null>(null);
  const [saveBlockedByConflict, setSaveBlockedByConflict] = useState(false);
  const [content, setContent] = useState("");
  const [lastSyncedContent, setLastSyncedContent] = useState("");
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [saving, setSaving] = useState(false);
  const [autoSyncNote, setAutoSyncNote] = useState<string | null>(null);

  const [addingMember, setAddingMember] = useState(false);
  const [memberInput, setMemberInput] = useState("");

  const [chatOpen, setChatOpen] = useState(
    () => typeof window === "undefined" || window.innerWidth >= 768,
  );
  const [messages, setMessages] = useState<GroupChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [sendingChat, setSendingChat] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  const canEdit =
    liveGroupDoc.permission === "edit" || liveGroupDoc.ownerPubkey === vault?.pubkey;
  const isDirty = content !== lastSyncedContent;

  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;
  const currentRevRef = useRef(currentRev);
  currentRevRef.current = currentRev;

  const resolveSenderLabel = (pubkey: string): string => {
    if (pubkey === vault?.pubkey) return "You";
    const found = contacts.find((c) => c.pubkey === pubkey);
    return found ? getProfileLabel(found) : formatShortPubkey(pubkey);
  };

  const syncDocument = async (initial = false) => {
    if (initial) setLoadingDoc(true);
    try {
      const revs = await fetchGroupDocHistory(liveGroupDoc);
      setHistory(revs);
      const latest = revs[0] ?? null;
      if (!latest) return;

      const prev = currentRevRef.current;
      const isNewer =
        !prev ||
        latest.eventId !== prev.eventId &&
          (latest.revision > prev.revision ||
            (latest.revision === prev.revision && latest.updatedAt > prev.updatedAt));

      if (!isNewer) return;

      if (!initial && isDirtyRef.current) {
        // Protect unsaved local edits
        setRemotePendingRev(latest);
        return;
      }

      setContent(latest.content);
      setLastSyncedContent(latest.content);
      setCurrentRev(latest);
      setRemotePendingRev(null);
      setSaveBlockedByConflict(false);

      if (!initial) {
        setAutoSyncNote(`Auto-synced rev ${latest.revision}`);
        setTimeout(() => setAutoSyncNote(null), 3000);
      }
    } catch (err) {
      if (initial) {
        setError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (initial) setLoadingDoc(false);
    }
  };

  const refreshChat = async () => {
    try {
      const msgs = await fetchGroupChat(liveGroupDoc);
      setMessages(msgs);
    } catch {
      // ignore transient errors
    }
  };

  useEffect(() => {
    void syncDocument(true);
    void refreshChat();
    const timer = setInterval(() => {
      void syncDocument(false);
      void refreshChat();
      void loadGroupDocs();
    }, 5_000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveGroupDoc.groupId]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const commitSave = async (textToSave: string, baseRevNumber: number) => {
    const saved = await saveGroupDocRevision(liveGroupDoc, textToSave, baseRevNumber + 1);
    if (saved) {
      setCurrentRev(saved);
      setContent(textToSave);
      setLastSyncedContent(textToSave);
      setRemotePendingRev(null);
      setSaveBlockedByConflict(false);
      setHistory((prev) => [saved, ...prev.filter((r) => r.eventId !== saved.eventId)]);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      // Pre-save conflict check: verify no one saved a newer revision while we were typing
      const latestHistory = await fetchGroupDocHistory(liveGroupDoc);
      setHistory(latestHistory);
      const latestOnRelay = latestHistory[0] ?? null;

      const hasConflict =
        latestOnRelay &&
        currentRev &&
        latestOnRelay.eventId !== currentRev.eventId &&
        (latestOnRelay.revision > currentRev.revision ||
          (latestOnRelay.revision === currentRev.revision &&
            latestOnRelay.updatedAt > currentRev.updatedAt));

      if (hasConflict) {
        setRemotePendingRev(latestOnRelay);
        setSaveBlockedByConflict(true);
        return;
      }

      const baseRev = Math.max(
        currentRev?.revision ?? 0,
        latestOnRelay?.revision ?? 0,
      );
      await commitSave(content, baseRev);
    } finally {
      setSaving(false);
    }
  };

  const handleMergeAndSave = async () => {
    if (!remotePendingRev) return;
    setSaving(true);
    setError(null);
    try {
      const merged = mergeGroupDocContent(
        lastSyncedContent,
        remotePendingRev.content,
        content,
        "You",
      );
      const baseRev = Math.max(currentRev?.revision ?? 0, remotePendingRev.revision);
      await commitSave(merged, baseRev);
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSeparateVersion = async () => {
    if (!remotePendingRev) return;
    setSaving(true);
    setError(null);
    try {
      const baseRev = Math.max(currentRev?.revision ?? 0, remotePendingRev.revision);
      await commitSave(content, baseRev);
    } finally {
      setSaving(false);
    }
  };

  const handleAddMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberInput.trim()) return;
    const updated = await addGroupDocMember(liveGroupDoc, memberInput);
    if (updated) {
      setMemberInput("");
      setAddingMember(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatDraft.trim()) return;
    setSendingChat(true);
    try {
      const msg = await sendGroupChat(liveGroupDoc, chatDraft);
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
          <span className="font-semibold text-slate-100 truncate">
            {liveGroupDoc.fileName}
          </span>
          <button
            type="button"
            onClick={() => setMembersOpen((v) => !v)}
            title="View members & rotate DocGroupKey"
            className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/15 hover:bg-indigo-500/25 px-2 py-0.5 text-[10px] text-indigo-200 cursor-pointer"
          >
            <Users className="h-3 w-3" />
            {liveGroupDoc.members.length} members · rev {currentRev?.revision ?? 1}
            {(liveGroupDoc.keyEpoch ?? 1) > 1 && ` · key v${liveGroupDoc.keyEpoch}`}
          </button>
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
            onClick={() => setAddingMember((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-2.5 py-1.5 text-emerald-200 cursor-pointer"
          >
            <UserPlus className="h-3.5 w-3.5" />
            Add Member
          </button>

          <button
            type="button"
            onClick={() => {
              void syncDocument(false);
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
            disabled={loadingDoc || saving}
            onClick={() =>
              void saveGroupDocToDrive(liveGroupDoc, content, currentRev?.revision ?? 1)
            }
            title="Save a private encrypted snapshot of this group doc to your Documents/ folder on Blossom"
            className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 px-2.5 py-1.5 text-sky-200 cursor-pointer"
          >
            <HardDrive className="h-3.5 w-3.5" />
            Save to Drive
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 cursor-pointer ${
              historyOpen
                ? "border-amber-500/40 bg-amber-500/20 text-amber-200"
                : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
            title="View and restore all saved versions"
          >
            <History className="h-3.5 w-3.5" />
            History ({history.length})
          </button>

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
            Group Chat ({messages.length})
          </button>
        </div>
      </div>

      {/* Inline Members & Key Rotation Panel */}
      {membersOpen && (
        <div className="px-4 py-2.5 border-b border-slate-800 bg-slate-900/90 space-y-2 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-indigo-200 flex items-center gap-1.5">
              <Users className="h-3.5 w-3.5" />
              Group Members ({liveGroupDoc.members.length}) · Key Epoch{" "}
              {liveGroupDoc.keyEpoch ?? 1}
            </span>
            <span className="text-[10px] text-slate-400">
              {isOwner
                ? "Removing a member rotates the AES-256-GCM key for all remaining members."
                : "Only the document owner can remove members & rotate keys."}
            </span>
          </div>
          <div className="flex flex-wrap gap-2">
            {liveGroupDoc.members.map((pk) => {
              const memberIsOwner = pk === liveGroupDoc.ownerPubkey;
              return (
                <div
                  key={pk}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-950/80 px-2.5 py-1"
                >
                  <span className="text-slate-200">{resolveSenderLabel(pk)}</span>
                  {memberIsOwner && (
                    <span className="rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                      Owner
                    </span>
                  )}
                  {isOwner && !memberIsOwner && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={async () => {
                        const updated = await removeGroupDocMember(
                          liveGroupDoc,
                          pk,
                          content,
                          currentRev?.revision ?? 1,
                        );
                        if (updated) {
                          void syncDocument(false);
                        }
                      }}
                      title="Remove this member and rotate the DocGroupKey so they cannot decrypt future edits or chat"
                      className="inline-flex items-center gap-1 rounded bg-rose-500/15 hover:bg-rose-500/30 border border-rose-500/30 px-1.5 py-0.5 text-[10px] text-rose-300 cursor-pointer"
                    >
                      <UserMinus className="h-3 w-3" />
                      Remove &amp; Rotate Key
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Inline Add Member Bar */}
      {addingMember && (
        <form
          onSubmit={(e) => void handleAddMember(e)}
          className="px-4 py-2.5 border-b border-slate-800 bg-slate-900/90 flex flex-wrap items-center gap-2 text-xs"
        >
          <span className="text-slate-400">Add to this group doc & chat:</span>
          {contacts.length > 0 && (
            <select
              value=""
              onChange={(e) => {
                if (e.target.value) setMemberInput(e.target.value);
              }}
              className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-200"
            >
              <option value="">Pick Contact…</option>
              {contacts.map((c) => (
                <option key={c.pubkey} value={c.pubkey}>
                  {getProfileLabel(c)}
                </option>
              ))}
            </select>
          )}
          <input
            type="text"
            value={memberInput}
            onChange={(e) => setMemberInput(e.target.value)}
            placeholder="npub1... or hex pubkey"
            className="flex-1 min-w-44 rounded border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-100 placeholder:text-slate-600"
          />
          <button
            type="submit"
            disabled={!memberInput.trim()}
            className="rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-3 py-1 font-medium text-white cursor-pointer"
          >
            Invite
          </button>
        </form>
      )}

      {/* Non-Destructive Conflict Protection Banner */}
      {remotePendingRev && isDirty && (
        <div
          className={`px-4 py-2.5 border-b text-xs space-y-2 ${
            saveBlockedByConflict
              ? "bg-rose-500/15 border-rose-500/40 text-rose-100"
              : "bg-amber-500/15 border-amber-500/30 text-amber-200"
          }`}
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-300" />
            <div>
              <span className="font-semibold">
                {saveBlockedByConflict
                  ? "Save paused to protect collaborator's work: "
                  : "Newer version available: "}
              </span>
              <span>
                {resolveSenderLabel(remotePendingRev.updatedBy)} saved{" "}
                <strong>rev {remotePendingRev.revision}</strong> while you were editing.
                Choose how to combine both versions without losing anyone&apos;s changes:
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pl-6">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleMergeAndSave()}
              className="inline-flex items-center gap-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-2.5 py-1 font-medium text-white cursor-pointer"
            >
              <GitMerge className="h-3.5 w-3.5" />
              Keep Theirs + Append Mine Below (Recommended)
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => {
                setContent(remotePendingRev.content);
                setLastSyncedContent(remotePendingRev.content);
                setCurrentRev(remotePendingRev);
                setRemotePendingRev(null);
                setSaveBlockedByConflict(false);
              }}
              className="rounded border border-amber-400/40 bg-amber-500/20 hover:bg-amber-500/30 px-2.5 py-1 font-medium text-amber-100 cursor-pointer"
            >
              Discard Mine & Load Rev {remotePendingRev.revision}
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveSeparateVersion()}
              title="Saves your draft as the next revision while keeping their revision intact in History"
              className="rounded border border-slate-600 bg-slate-800/80 hover:bg-slate-700 px-2.5 py-1 text-slate-200 cursor-pointer"
            >
              Save Mine as New Version (Keep Theirs in History)
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="px-4 py-2 bg-rose-500/10 border-b border-rose-500/30 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Split Pane: Group Document Editor + Optional History Drawer + Encrypted Group Chat */}
      <div className="flex-1 flex min-h-0 relative">
        <div className="flex-1 flex flex-col min-w-0">
          {loadingDoc ? (
            <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
              Decrypting shared group document...
            </div>
          ) : (
            <textarea
              value={content}
              readOnly={!canEdit}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Write collaboratively with your group..."
              className="flex-1 w-full bg-slate-950 p-4 font-mono text-sm text-slate-100 leading-relaxed focus:outline-none resize-none"
            />
          )}
        </div>

        {historyOpen && (
          <aside className="absolute md:static inset-0 md:inset-auto z-20 w-full md:w-64 shrink-0 border-l border-slate-800 bg-slate-900/95 md:bg-slate-900/70 flex flex-col min-h-0">
            <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
              <span className="font-semibold text-amber-200 flex items-center gap-1.5">
                <History className="h-3.5 w-3.5" />
                Version History
              </span>
              <span className="text-[10px] text-slate-500">{history.length} saved</span>
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-xs">
              {history.length === 0 ? (
                <div className="text-center text-slate-500 py-8">No saved revisions yet.</div>
              ) : (
                history.map((rev) => {
                  const isCurrent = rev.eventId === currentRev?.eventId;
                  return (
                    <div
                      key={rev.eventId}
                      className={`rounded-lg border p-2.5 space-y-1.5 ${
                        isCurrent
                          ? "border-indigo-500/40 bg-indigo-500/10"
                          : "border-slate-800 bg-slate-950/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-semibold text-slate-200">
                          Rev {rev.revision}
                          {isCurrent && (
                            <span className="ml-1.5 text-[10px] text-indigo-300 font-normal">
                              (loaded)
                            </span>
                          )}
                        </span>
                        <span className="text-[10px] text-slate-500">
                          {new Date(rev.updatedAt).toLocaleTimeString([], {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">
                        By {resolveSenderLabel(rev.updatedBy)}
                      </div>
                      <p className="text-[11px] font-mono text-slate-400 line-clamp-2 bg-slate-950/80 rounded p-1.5 border border-slate-800/80">
                        {rev.content || "(empty)"}
                      </p>
                      {!isCurrent && canEdit && (
                        <button
                          type="button"
                          onClick={() => {
                            setContent(rev.content);
                            setSaveBlockedByConflict(false);
                          }}
                          className="w-full inline-flex items-center justify-center gap-1 rounded border border-slate-700 bg-slate-800 hover:bg-slate-700 px-2 py-1 text-[11px] text-slate-200 cursor-pointer"
                        >
                          <RotateCcw className="h-3 w-3" />
                          Load into Editor
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </aside>
        )}

        {chatOpen && (
          <aside className="absolute md:static inset-0 md:inset-auto z-20 w-full md:w-76 shrink-0 border-l border-slate-800 bg-slate-900/95 md:bg-slate-900/60 flex flex-col min-h-0">
            <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-200 flex items-center gap-1.5">
                <MessageSquare className="h-3.5 w-3.5 text-indigo-400" />
                Group Chat
              </span>
              <span className="text-[10px] text-slate-500">
                {liveGroupDoc.members.length} member(s)
              </span>
            </div>

            <div className="flex-1 overflow-y-auto p-3 space-y-2.5 text-xs">
              {messages.length === 0 ? (
                <div className="text-center text-slate-500 py-8">
                  Encrypted AES-256-GCM group chat shared by all {liveGroupDoc.members.length}{" "}
                  members on this document.
                </div>
              ) : (
                messages.map((m) => {
                  const isMe = m.senderPubkey === vault?.pubkey;
                  return (
                    <div
                      key={m.id}
                      className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}
                    >
                      {!isMe && (
                        <span className="text-[10px] text-slate-400 mb-0.5 px-1">
                          {resolveSenderLabel(m.senderPubkey)}
                        </span>
                      )}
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
                placeholder="Message group..."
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
