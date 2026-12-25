import { useEffect, useMemo, useRef, useState } from "react";
import { nip19 } from "nostr-tools";
import {
  Check,
  Copy,
  FilePlus2,
  FileText,
  Folder,
  Ghost,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  Lock,
  LogOut,
  MessageSquare,
  Monitor,
  Radio,
  RefreshCw,
  ShieldCheck,
  Users,
} from "lucide-react";
import type { FileRecord } from "../core/types";
import type { SharedFileItem } from "../core/sharing/sharing";
import type { GroupDocItem } from "../core/sharing/groupDocs";
import type { NostrMediaItem, NostrNoteItem } from "../nostr/social/feed";
import { useNostrPCStore, type ActiveView } from "../state/useNostrPCStore";
import { ExplorerApp } from "../applications/explorer/ExplorerApp";
import { WindowFrame } from "./WindowFrame";
import { NotepadWindow } from "./NotepadWindow";
import { MediaViewerWindow } from "./MediaViewerWindow";
import { DriveNoteEditorWindow } from "./DriveNoteEditorWindow";
import { ContactsWindow } from "./ContactsWindow";
import { PublicPCWindow } from "./PublicPCWindow";
import { SharedDocEditorWindow } from "./SharedDocEditorWindow";
import { GroupDocEditorWindow } from "./GroupDocEditorWindow";

type DesktopWindow =
  | {
      id: string;
      type: "explorer";
      title: string;
      zIndex: number;
      minimized: boolean;
      pos: { x: number; y: number };
      size: { w: number; h: number };
    }
  | {
      id: string;
      type: "notepad";
      title: string;
      note: NostrNoteItem | null;
      zIndex: number;
      minimized: boolean;
      pos: { x: number; y: number };
      size: { w: number; h: number };
    }
  | {
      id: string;
      type: "drive_note";
      title: string;
      file: FileRecord | null;
      parentFolderId: string;
      zIndex: number;
      minimized: boolean;
      pos: { x: number; y: number };
      size: { w: number; h: number };
    }
  | {
      id: string;
      type: "shared_doc";
      title: string;
      item: SharedFileItem;
      zIndex: number;
      minimized: boolean;
      pos: { x: number; y: number };
      size: { w: number; h: number };
    }
  | {
      id: string;
      type: "group_doc";
      title: string;
      groupDoc: GroupDocItem;
      zIndex: number;
      minimized: boolean;
      pos: { x: number; y: number };
      size: { w: number; h: number };
    }
  | {
      id: string;
      type: "contacts";
      title: string;
      zIndex: number;
      minimized: boolean;
      pos: { x: number; y: number };
      size: { w: number; h: number };
    }
  | {
      id: string;
      type: "public_pc";
      title: string;
      targetPubkey: string;
      zIndex: number;
      minimized: boolean;
      pos: { x: number; y: number };
      size: { w: number; h: number };
    }
  | {
      id: string;
      type: "media_viewer";
      title: string;
      item: NostrMediaItem;
      zIndex: number;
      minimized: boolean;
      pos: { x: number; y: number };
      size: { w: number; h: number };
    };

export function Desktop() {
  const {
    vault,
    authMode,
    activeView,
    currentFolderId,
    selectedFileId,
    allFolders,
    relays,
    nostrNotes,
    nostrMedia,
    deletions,
    sharedFiles,
    groupDocs,
    busyMessage,
    setActiveView,
    openFolder,
    selectFile,
    syncNow,
    refreshBunkerConnection,
    showToast,
    logout,
  } = useNostrPCStore();

  const [topZ, setTopZ] = useState(10);
  const [startOpen, setStartOpen] = useState(false);
  const [copiedNpub, setCopiedNpub] = useState(false);
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  );

  const myNpub = useMemo(() => {
    if (!vault?.pubkey) return "";
    try {
      return nip19.npubEncode(vault.pubkey);
    } catch {
      return vault.pubkey;
    }
  }, [vault?.pubkey]);

  const handleCopyNpub = async () => {
    if (!myNpub) return;
    try {
      await navigator.clipboard.writeText(myNpub);
      setCopiedNpub(true);
      setTimeout(() => setCopiedNpub(false), 2000);
    } catch {
      // Fallback for non-secure contexts
      window.prompt("Copy your Nostr npub:", myNpub);
    }
  };

  const [windows, setWindows] = useState<DesktopWindow[]>([
    {
      id: "explorer-main",
      type: "explorer",
      title: "File Explorer — NostrPC",
      zIndex: 10,
      minimized: false,
      pos: { x: 16, y: 16 },
      size: { w: 1120, h: 660 },
    },
  ]);

  useEffect(() => {
    const timer = setInterval(() => {
      setClock(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    }, 15_000);
    return () => clearInterval(timer);
  }, []);

  // Keep a live ref of UI state so the popstate back-button guard never re-registers
  // or misses rapid back presses on mobile/PWA.
  const backStateRef = useRef({
    startOpen,
    windows,
    selectedFileId,
    activeView,
    currentFolderId,
    allFolders,
  });
  backStateRef.current = {
    startOpen,
    windows,
    selectedFileId,
    activeView,
    currentFolderId,
    allFolders,
  };

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.history === "undefined") return;

    // Push a sentinel state so pressing the hardware/browser Back button stays inside NostrPC.
    if (!window.history.state?.nostrpcGuard) {
      window.history.pushState({ nostrpcGuard: true }, "");
    }

    const handlePopState = () => {
      // Immediately re-arm the guard so repeated back presses never close out of the web app.
      window.history.pushState({ nostrpcGuard: true }, "");

      const state = backStateRef.current;

      // 1. Close Start Menu if open
      if (state.startOpen) {
        setStartOpen(false);
        return;
      }

      // 2. Close the topmost non-explorer window if any is visible
      const topSecondaryWindow = state.windows
        .filter((w) => w.id !== "explorer-main" && !w.minimized)
        .sort((a, b) => b.zIndex - a.zIndex)[0];
      if (topSecondaryWindow) {
        setWindows((prev) => prev.filter((w) => w.id !== topSecondaryWindow.id));
        return;
      }

      // 3. Deselect currently inspected file
      if (state.selectedFileId) {
        void selectFile(null);
        return;
      }

      // 4. Navigate up to parent folder if inside a subfolder
      if (state.activeView === "explorer" && state.currentFolderId) {
        const currentFolder = state.allFolders.find((f) => f.id === state.currentFolderId);
        if (currentFolder?.parentId) {
          void openFolder(currentFolder.parentId);
          return;
        }
      }

      // 5. Return to My Drive if on another explorer section
      if (state.activeView !== "explorer") {
        setActiveView("explorer");
        return;
      }

      // 6. Already at root home — stay in app and notify
      showToast("Already at NostrPC home. Use Start → Lock to sign out.");
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [openFolder, selectFile, setActiveView, showToast]);

  const nextZ = () => {
    const z = topZ + 1;
    setTopZ(z);
    return z;
  };

  const focusWindow = (id: string) => {
    const z = nextZ();
    setWindows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, zIndex: z, minimized: false } : w)),
    );
  };

  const minimizeWindow = (id: string) => {
    setWindows((prev) =>
      prev.map((w) => (w.id === id ? { ...w, minimized: true } : w)),
    );
  };

  const closeWindow = (id: string) => {
    setWindows((prev) => prev.filter((w) => w.id !== id));
  };

  const openExplorerTo = (view: ActiveView, folderId?: string) => {
    setStartOpen(false);
    if (folderId) {
      void openFolder(folderId);
    } else {
      setActiveView(view);
    }

    const z = nextZ();
    setWindows((prev) => {
      const existing = prev.find((w) => w.id === "explorer-main");
      if (existing) {
        return prev.map((w) =>
          w.id === "explorer-main" ? { ...w, zIndex: z, minimized: false } : w,
        );
      }
      return [
        ...prev,
        {
          id: "explorer-main",
          type: "explorer",
          title: "File Explorer — NostrPC",
          zIndex: z,
          minimized: false,
          pos: { x: 16, y: 16 },
          size: { w: 1120, h: 660 },
        },
      ];
    });
  };

  const openNotepad = (note: NostrNoteItem | null) => {
    setStartOpen(false);
    const winId = note ? `notepad-${note.id}` : `notepad-new-${Date.now()}`;
    const z = nextZ();
    setWindows((prev) => {
      const existing = prev.find((w) => w.id === winId);
      if (existing) {
        return prev.map((w) => (w.id === winId ? { ...w, zIndex: z, minimized: false } : w));
      }
      const offset = (prev.length % 5) * 26;
      return [
        ...prev,
        {
          id: winId,
          type: "notepad",
          title: note ? `${note.filename} — Notepad` : "Untitled.txt — Notepad",
          note,
          zIndex: z,
          minimized: false,
          pos: { x: 180 + offset, y: 56 + offset },
          size: { w: 680, h: 480 },
        },
      ];
    });
  };

  const openDriveNoteEditor = (file: FileRecord | null, parentFolderId: string) => {
    setStartOpen(false);
    const winId = file ? `drive-note-${file.id}` : `drive-note-new-${Date.now()}`;
    const z = nextZ();
    setWindows((prev) => {
      const existing = prev.find((w) => w.id === winId);
      if (existing) {
        return prev.map((w) => (w.id === winId ? { ...w, zIndex: z, minimized: false } : w));
      }
      const offset = (prev.length % 5) * 26;
      return [
        ...prev,
        {
          id: winId,
          type: "drive_note",
          title: file ? `${file.name} — Encrypted Note` : "New Encrypted Note — My Drive",
          file,
          parentFolderId,
          zIndex: z,
          minimized: false,
          pos: { x: 200 + offset, y: 64 + offset },
          size: { w: 680, h: 480 },
        },
      ];
    });
  };

  const openSharedDoc = (item: SharedFileItem) => {
    setStartOpen(false);
    const winId = `shared-${item.fileId}-${item.recipientPubkey}`;
    const z = nextZ();
    setWindows((prev) => {
      const existing = prev.find((w) => w.id === winId);
      if (existing) {
        return prev.map((w) => (w.id === winId ? { ...w, zIndex: z, minimized: false } : w));
      }
      const offset = (prev.length % 5) * 24;
      return [
        ...prev,
        {
          id: winId,
          type: "shared_doc",
          title: `${item.fileName} — Shared Doc & Chat`,
          item,
          zIndex: z,
          minimized: false,
          pos: { x: 100 + offset, y: 40 + offset },
          size: { w: 960, h: 560 },
        },
      ];
    });
  };

  const openGroupDoc = (groupDoc: GroupDocItem) => {
    setStartOpen(false);
    const winId = `group-doc-${groupDoc.groupId}`;
    const z = nextZ();
    setWindows((prev) => {
      const existing = prev.find((w) => w.id === winId);
      if (existing) {
        return prev.map((w) =>
          w.id === winId
            ? { ...w, groupDoc, title: `${groupDoc.fileName} — Group Doc`, zIndex: z, minimized: false }
            : w,
        );
      }
      const offset = (prev.length % 5) * 24;
      return [
        ...prev,
        {
          id: winId,
          type: "group_doc",
          title: `${groupDoc.fileName} — Group Doc`,
          groupDoc,
          zIndex: z,
          minimized: false,
          pos: { x: 96 + offset, y: 36 + offset },
          size: { w: 980, h: 580 },
        },
      ];
    });
  };

  const openContacts = () => {
    setStartOpen(false);
    const winId = "contacts-main";
    const z = nextZ();
    setWindows((prev) => {
      const existing = prev.find((w) => w.id === winId);
      if (existing) {
        return prev.map((w) => (w.id === winId ? { ...w, zIndex: z, minimized: false } : w));
      }
      return [
        ...prev,
        {
          id: winId,
          type: "contacts",
          title: "Contacts — Nostr Address Book",
          zIndex: z,
          minimized: false,
          pos: { x: 160, y: 48 },
          size: { w: 560, h: 560 },
        },
      ];
    });
  };

  const openPublicPC = (targetPubkey: string, label: string) => {
    setStartOpen(false);
    const winId = `public-pc-${targetPubkey}`;
    const z = nextZ();
    setWindows((prev) => {
      const existing = prev.find((w) => w.id === winId);
      if (existing) {
        return prev.map((w) => (w.id === winId ? { ...w, zIndex: z, minimized: false } : w));
      }
      const offset = (prev.length % 5) * 24;
      return [
        ...prev,
        {
          id: winId,
          type: "public_pc",
          title: `${label}'s Public PC`,
          targetPubkey,
          zIndex: z,
          minimized: false,
          pos: { x: 140 + offset, y: 36 + offset },
          size: { w: 880, h: 580 },
        },
      ];
    });
  };

  const openMediaViewer = (item: NostrMediaItem) => {
    const winId = `media-${item.id}`;
    const z = nextZ();
    setWindows((prev) => {
      const existing = prev.find((w) => w.id === winId);
      if (existing) {
        return prev.map((w) => (w.id === winId ? { ...w, zIndex: z, minimized: false } : w));
      }
      const offset = (prev.length % 5) * 26;
      return [
        ...prev,
        {
          id: winId,
          type: "media_viewer",
          title: `${item.filename} — Media Viewer`,
          item,
          zIndex: z,
          minimized: false,
          pos: { x: 180 + offset, y: 48 + offset },
          size: { w: 760, h: 540 },
        },
      ];
    });
  };

  const docsFolder = allFolders.find(
    (f) => f.name === "Documents" && f.parentId === vault?.rootFolderId,
  );
  const connectedRelays = relays.filter((r) => r.status === "connected").length;
  const activeShadows = deletions.filter(
    (d) => d.state !== "ARCHIVED" && d.state !== "FULLY_RESOLVED",
  ).length;

  const startApps = [
    {
      id: "app-explorer",
      label: "My Drive",
      icon: <HardDrive className="h-5 w-5 text-indigo-400" />,
      onClick: () => openExplorerTo("explorer", vault?.rootFolderId),
    },
    {
      id: "app-contacts",
      label: "Contacts & Public PCs",
      icon: <Monitor className="h-5 w-5 text-cyan-400" />,
      onClick: openContacts,
    },
    {
      id: "app-shared",
      label: `Shared Docs (${groupDocs.length + sharedFiles.length})`,
      icon: <Users className="h-5 w-5 text-indigo-300" />,
      onClick: () => openExplorerTo("shared"),
    },
    {
      id: "app-notes",
      label: `Notes (${nostrNotes.filter((n) => !n.isReply).length})`,
      icon: <FileText className="h-5 w-5 text-sky-400" />,
      onClick: () => openExplorerTo("notes"),
    },
    {
      id: "app-media",
      label: `Media (${nostrMedia.length})`,
      icon: <ImageIcon className="h-5 w-5 text-emerald-400" />,
      onClick: () => openExplorerTo("media"),
    },
    {
      id: "app-docs",
      label: "Documents",
      icon: <Folder className="h-5 w-5 text-amber-400" />,
      onClick: () => openExplorerTo("explorer", docsFolder?.id ?? vault?.rootFolderId),
    },
    {
      id: "app-private-note",
      label: "Private Note",
      icon: <Lock className="h-5 w-5 text-emerald-400" />,
      onClick: () => {
        const targetFolder = docsFolder?.id ?? vault?.rootFolderId;
        if (targetFolder) openDriveNoteEditor(null, targetFolder);
      },
    },
    {
      id: "app-public-note",
      label: "Public Note",
      icon: <FilePlus2 className="h-5 w-5 text-indigo-300" />,
      onClick: () => openNotepad(null),
    },
    {
      id: "app-shadow",
      label: activeShadows > 0 ? `Shadow (${activeShadows})` : "Shadow Files",
      icon: <Ghost className="h-5 w-5 text-purple-400" />,
      onClick: () => openExplorerTo("shadow"),
    },
    {
      id: "app-network",
      label: "Relays & Blossom",
      icon: <Radio className="h-5 w-5 text-emerald-400" />,
      onClick: () => openExplorerTo("network"),
    },
  ];

  return (
    <div
      onClick={() => startOpen && setStartOpen(false)}
      className="h-[100dvh] w-screen overflow-hidden relative bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-slate-100"
    >
      {/* Open OS Windows */}
      {windows.map((win) => (
        <WindowFrame
          key={win.id}
          id={win.id}
          title={win.title}
          icon={
            win.type === "explorer" ? (
              <HardDrive className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
            ) : win.type === "notepad" ? (
              <FileText className="h-3.5 w-3.5 text-sky-400 shrink-0" />
            ) : win.type === "drive_note" ? (
              <Lock className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            ) : win.type === "shared_doc" ? (
              <MessageSquare className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
            ) : win.type === "group_doc" ? (
              <Users className="h-3.5 w-3.5 text-indigo-400 shrink-0" />
            ) : win.type === "contacts" || win.type === "public_pc" ? (
              <Monitor className="h-3.5 w-3.5 text-cyan-400 shrink-0" />
            ) : (
              <ImageIcon className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
            )
          }
          zIndex={win.zIndex}
          initialPos={win.pos}
          initialSize={win.size}
          minimized={win.minimized}
          onFocus={() => focusWindow(win.id)}
          onMinimize={() => minimizeWindow(win.id)}
          onClose={() => closeWindow(win.id)}
        >
          {win.type === "explorer" && (
            <ExplorerApp
              embedded
              onOpenNote={(note) => openNotepad(note)}
              onOpenMedia={(item) => openMediaViewer(item)}
              onNewDriveNote={(folderId) => openDriveNoteEditor(null, folderId)}
              onEditDriveFile={(file) => openDriveNoteEditor(file, file.parentId)}
              onOpenSharedDoc={(item) => openSharedDoc(item)}
              onOpenGroupDoc={(doc) => openGroupDoc(doc)}
            />
          )}
          {win.type === "notepad" && (
            <NotepadWindow note={win.note} onClose={() => closeWindow(win.id)} />
          )}
          {win.type === "drive_note" && (
            <DriveNoteEditorWindow
              file={win.file}
              parentFolderId={win.parentFolderId}
              onClose={() => closeWindow(win.id)}
            />
          )}
          {win.type === "shared_doc" && (
            <SharedDocEditorWindow initialItem={win.item} />
          )}
          {win.type === "group_doc" && (
            <GroupDocEditorWindow initialGroupDoc={win.groupDoc} />
          )}
          {win.type === "contacts" && (
            <ContactsWindow onOpenPublicPC={openPublicPC} />
          )}
          {win.type === "public_pc" && (
            <PublicPCWindow
              targetPubkey={win.targetPubkey}
              onOpenMedia={(item) => openMediaViewer(item)}
            />
          )}
          {win.type === "media_viewer" && <MediaViewerWindow item={win.item} />}
        </WindowFrame>
      ))}

      {/* Start Menu */}
      {startOpen && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-14 left-3 z-[9998] w-[calc(100vw-24px)] max-w-80 rounded-xl border border-slate-700/80 bg-slate-900/95 backdrop-blur-xl shadow-2xl p-3 space-y-2"
        >
          <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            NostrPC Applications
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {startApps.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className="flex items-center gap-2 rounded-lg p-2 hover:bg-slate-800 text-left text-xs text-slate-200 cursor-pointer"
              >
                <span className="shrink-0">{item.icon}</span>
                <span className="truncate">{item.label}</span>
              </button>
            ))}
          </div>
          {authMode === "nip46" && (
            <div className="border-t border-slate-800 pt-2 px-1">
              <button
                type="button"
                disabled={Boolean(busyMessage)}
                onClick={() => {
                  setStartOpen(false);
                  void refreshBunkerConnection();
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-40 px-2.5 py-1.5 text-xs font-medium text-emerald-200 cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                Refresh Bunker Connection
              </button>
            </div>
          )}
          <div className="border-t border-slate-800 pt-2 flex items-center justify-between px-2 text-xs gap-2">
            <button
              type="button"
              onClick={() => void handleCopyNpub()}
              title="Click to copy your full npub"
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] text-slate-300 hover:bg-slate-800 transition cursor-pointer truncate"
            >
              {copiedNpub ? (
                <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-slate-400 shrink-0" />
              )}
              <span className="truncate">
                {copiedNpub ? "Copied npub!" : `${myNpub.slice(0, 14)}…`}
              </span>
            </button>
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-rose-300 hover:bg-rose-500/15 cursor-pointer shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              Lock
            </button>
          </div>
        </div>
      )}

      {/* Windows-style Bottom Taskbar */}
      <footer className="fixed bottom-0 left-0 right-0 h-12 z-[9999] border-t border-slate-800/90 bg-slate-950/90 backdrop-blur-xl px-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setStartOpen((v) => !v);
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer shrink-0 ${
              startOpen
                ? "bg-indigo-600 text-white"
                : "bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-100"
            }`}
          >
            <LayoutGrid className="h-4 w-4 text-indigo-400" />
            NostrPC
          </button>

          {/* Pinned Bottom-Bar Quick Shortcuts */}
          <div className="hidden sm:flex items-center gap-1 border-r border-slate-800 pr-2 shrink-0">
            <button
              type="button"
              onClick={() => openExplorerTo("explorer", vault?.rootFolderId)}
              title="My Drive (Encrypted)"
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <HardDrive className="h-3.5 w-3.5 text-indigo-400" />
              Drive
            </button>
            <button
              type="button"
              onClick={() => openExplorerTo("shared")}
              title="Shared Documents & Chat"
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <Users className="h-3.5 w-3.5 text-indigo-300" />
              Shared
            </button>
            <button
              type="button"
              onClick={openContacts}
              title="Contacts & Public PCs"
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <Monitor className="h-3.5 w-3.5 text-cyan-400" />
              Contacts
            </button>
            <button
              type="button"
              onClick={() => openExplorerTo("notes")}
              title="Nostr Notes"
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <FileText className="h-3.5 w-3.5 text-sky-400" />
              Notes
            </button>
            <button
              type="button"
              onClick={() => openExplorerTo("media")}
              title="Media Gallery"
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <ImageIcon className="h-3.5 w-3.5 text-emerald-400" />
              Media
            </button>
            <button
              type="button"
              onClick={() => {
                const targetFolder = docsFolder?.id ?? vault?.rootFolderId;
                if (targetFolder) openDriveNoteEditor(null, targetFolder);
              }}
              title="New Encrypted Note"
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5 text-emerald-400" />
              Private Note
            </button>
            <button
              type="button"
              onClick={() => openExplorerTo("shadow")}
              title="Shadow Files"
              className="inline-flex items-center gap-1.5 rounded-md px-2 py-1.5 text-xs text-slate-300 hover:bg-slate-800 cursor-pointer"
            >
              <Ghost className="h-3.5 w-3.5 text-purple-400" />
              Shadow
            </button>
          </div>

          {/* Open Window Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto">
            {windows.map((w) => (
              <button
                key={w.id}
                type="button"
                onClick={() => focusWindow(w.id)}
                className={`max-w-44 truncate rounded-lg border px-2.5 py-1.5 text-xs transition cursor-pointer ${
                  w.minimized
                    ? "border-slate-800 bg-slate-900/50 text-slate-400"
                    : "border-indigo-500/40 bg-indigo-500/15 text-indigo-100"
                }`}
              >
                {w.title}
              </button>
            ))}
          </div>
        </div>

        {/* System Tray */}
        <div className="flex items-center gap-2.5 shrink-0 text-xs text-slate-400">
          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => void syncNow()}
            title="Sync relays & Blossom"
            className="inline-flex items-center gap-1 rounded-md hover:bg-slate-800 px-2 py-1 text-slate-300 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busyMessage ? "animate-spin" : ""}`} />
            <span className="hidden sm:inline">
              {connectedRelays}/{relays.length} relays
            </span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopyNpub()}
            title="Click to copy your full npub"
            className="hidden md:inline-flex items-center gap-1.5 rounded-md border border-slate-800 bg-slate-900/70 hover:bg-slate-800 px-2 py-1 font-mono text-[11px] text-slate-300 transition cursor-pointer"
          >
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                authMode === "nip07" || authMode === "nip46" ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            <span>{copiedNpub ? "Copied npub!" : `${myNpub.slice(0, 12)}…`}</span>
            {copiedNpub ? (
              <Check className="h-3 w-3 text-emerald-400 shrink-0" />
            ) : (
              <Copy className="h-3 w-3 text-slate-400 shrink-0" />
            )}
          </button>

          <span className="font-mono text-xs text-slate-200 px-1">{clock}</span>
        </div>
      </footer>
    </div>
  );
}
