import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { nip19 } from "nostr-tools";
import { renderSVG } from "uqr";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Folder,
  Ghost,
  Globe,
  HardDrive,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  Link2,
  Lock,
  MessageSquare,
  Monitor,
  Radio,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import {
  clearSavedNip46Session,
  createNostrConnectSession,
  loadSavedNip46Session,
  Nip07Signer,
  type NostrConnectSession,
  type PersistedNip46Session,
} from "../../nostr/signer";
import { useNostrPCStore } from "../../state/useNostrPCStore";

type PreviewTab = "drive" | "group" | "notes" | "shadow" | "network";
type BunkerTab = "nostrconnect" | "bunker";

export function LoginScreen() {
  const {
    loginWithNip07,
    loginWithBunker,
    loginWithNostrConnect,
    reconnectSavedBunker,
    loginWithLocalDemo,
    busyMessage,
    error,
  } = useNostrPCStore();
  const hasNip07 = Nip07Signer.isAvailable();
  const [previewTab, setPreviewTab] = useState<PreviewTab>("drive");
  const [bunkerOpen, setBunkerOpen] = useState(false);
  const [bunkerTab, setBunkerTab] = useState<BunkerTab>("nostrconnect");
  const [bunkerUri, setBunkerUri] = useState("");
  const [connectSession, setConnectSession] = useState<NostrConnectSession | null>(null);
  const [copiedConnectUri, setCopiedConnectUri] = useState(false);
  const [savedBunker, setSavedBunker] = useState<PersistedNip46Session | null>(() =>
    loadSavedNip46Session(),
  );
  const connectAbortRef = useRef<AbortController | null>(null);
  const autoReconnectTriedRef = useRef(false);

  const stopNostrConnectListener = useCallback(() => {
    connectAbortRef.current?.abort();
    connectAbortRef.current = null;
  }, []);

  const startFreshNostrConnect = useCallback(() => {
    stopNostrConnectListener();
    const session = createNostrConnectSession();
    const controller = new AbortController();
    connectAbortRef.current = controller;
    setConnectSession(session);
    setCopiedConnectUri(false);
    void loginWithNostrConnect(session, controller.signal);
  }, [loginWithNostrConnect, stopNostrConnectListener]);

  // If the app was closed/reloaded while using a NIP-46 bunker, attempt a silent
  // reconnect using the saved client keypair. If the bunker doesn't answer in time,
  // open the Nostr Connect URL panel so the user can refresh the connection easily.
  useEffect(() => {
    if (autoReconnectTriedRef.current) return;
    autoReconnectTriedRef.current = true;
    const saved = loadSavedNip46Session();
    if (!saved) return;

    void reconnectSavedBunker({ silent: true }).then((ok) => {
      if (!ok) {
        setSavedBunker(loadSavedNip46Session());
        setBunkerTab("nostrconnect");
        setBunkerOpen(true);
      }
    });
  }, [reconnectSavedBunker]);

  // Manage the live nostrconnect:// listener lifecycle when the panel/tab is open.
  useEffect(() => {
    if (bunkerOpen && bunkerTab === "nostrconnect") {
      startFreshNostrConnect();
      return () => {
        stopNostrConnectListener();
      };
    }
    stopNostrConnectListener();
    return undefined;
  }, [bunkerOpen, bunkerTab, startFreshNostrConnect, stopNostrConnectListener]);

  const handleCopyConnectUri = async () => {
    if (!connectSession?.uri) return;
    try {
      await navigator.clipboard.writeText(connectSession.uri);
      setCopiedConnectUri(true);
      setTimeout(() => setCopiedConnectUri(false), 2000);
    } catch {
      window.prompt("Copy this nostrconnect:// URL into your signer app:", connectSession.uri);
    }
  };

  const savedBunkerLabel = (() => {
    if (!savedBunker) return "";
    const pk = savedBunker.userPubkey ?? savedBunker.bunkerPubkey;
    try {
      const npub = nip19.npubEncode(pk);
      return `${npub.slice(0, 14)}…`;
    } catch {
      return `${pk.slice(0, 12)}…`;
    }
  })();

  const connectQrDataUrl = useMemo(() => {
    if (!connectSession?.uri) return null;
    try {
      const svg = renderSVG(connectSession.uri, { border: 2 });
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    } catch {
      return null;
    }
  }, [connectSession?.uri]);

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-indigo-950 text-slate-100 flex flex-col">
      {/* Top Hero / Sign-In Bar */}
      <header className="border-b border-slate-800/80 bg-slate-950/75 backdrop-blur-xl px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-xl bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-400">
            <HardDrive className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold tracking-tight text-slate-100">NostrPC</h1>
              <span className="rounded-full border border-indigo-500/30 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-medium text-indigo-300">
                v0.6 · Open Source
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Your Nostr identity owns your filesystem · Relays sync structure · Blossom stores blobs
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => void loginWithNip07()}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-indigo-900/40 transition cursor-pointer"
          >
            <KeyRound className="h-3.5 w-3.5" />
            {busyMessage ? busyMessage : "Sign in with NIP-07"}
          </button>
          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => setBunkerOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium transition cursor-pointer ${
              bunkerOpen
                ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
                : "border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-200"
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
            Bunker (NIP-46)
          </button>
          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => void loginWithLocalDemo()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 hover:bg-slate-700 disabled:opacity-50 px-3.5 py-2 text-xs font-medium text-slate-200 transition cursor-pointer"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-400" />
            Try Instant Demo
          </button>
          <a
            href="https://github.com/Mnpezz/NostrPC"
            target="_blank"
            rel="noreferrer"
            className="hidden sm:inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/70 hover:bg-slate-800 px-3 py-2 text-xs text-slate-400 hover:text-slate-200 transition"
          >
            GitHub
          </a>
        </div>
      </header>

      {/* Collapsible NIP-46 Remote Signer (Nostr Connect & Bunker) Panel */}
      {bunkerOpen && (
        <section className="border-b border-emerald-500/30 bg-slate-900/95 px-4 sm:px-6 py-3.5 text-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold text-emerald-300 flex items-center gap-1.5 shrink-0">
                <ShieldCheck className="h-4 w-4" />
                NIP-46 Remote Signer:
              </span>
              <div className="inline-flex rounded-lg border border-slate-700 bg-slate-950 p-0.5">
                <button
                  type="button"
                  onClick={() => setBunkerTab("nostrconnect")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                    bunkerTab === "nostrconnect"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  Nostr Connect URL
                </button>
                <button
                  type="button"
                  onClick={() => setBunkerTab("bunker")}
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                    bunkerTab === "bunker"
                      ? "bg-emerald-600 text-white"
                      : "text-slate-300 hover:text-white"
                  }`}
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  Paste bunker://
                </button>
              </div>
            </div>

            {savedBunker && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => void reconnectSavedBunker()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 disabled:opacity-40 px-2.5 py-1 text-[11px] font-medium text-emerald-200 cursor-pointer"
                >
                  <RefreshCw className={`h-3 w-3 ${busyMessage ? "animate-spin" : ""}`} />
                  Reconnect Saved ({savedBunkerLabel})
                </button>
                <button
                  type="button"
                  disabled={Boolean(busyMessage)}
                  onClick={() => {
                    clearSavedNip46Session();
                    setSavedBunker(null);
                  }}
                  title="Forget saved bunker session"
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 hover:bg-slate-800 px-2 py-1 text-[11px] text-slate-400 hover:text-rose-300 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                  Forget
                </button>
              </div>
            )}
          </div>

          {bunkerTab === "nostrconnect" && connectSession && (
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
              {connectQrDataUrl && (
                <div className="rounded-xl bg-white p-2 shadow-lg shrink-0">
                  <img
                    src={connectQrDataUrl}
                    alt="Scan with Amber, Primal, or nsec.app"
                    className="h-32 w-32 sm:h-36 sm:w-36 block"
                  />
                </div>
              )}
              <div className="flex-1 min-w-0 w-full space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={connectSession.uri}
                    onFocus={(e) => e.currentTarget.select()}
                    aria-label="Nostr Connect URL"
                    className="flex-1 min-w-56 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-[11px] text-emerald-200 focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyConnectUri()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3.5 py-1.5 font-semibold text-white cursor-pointer"
                  >
                    {copiedConnectUri ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        Copied!
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy URL
                      </>
                    )}
                  </button>
                  <a
                    href={connectSession.uri}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/15 hover:bg-emerald-500/25 px-3 py-1.5 font-medium text-emerald-200 transition"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open in Signer App
                  </a>
                  <button
                    type="button"
                    disabled={Boolean(busyMessage)}
                    onClick={startFreshNostrConnect}
                    title="Generate a fresh nostrconnect:// URL and restart listening"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 px-3 py-1.5 text-slate-200 cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Refresh URL
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                  <span className="inline-flex items-center gap-1.5 text-emerald-300/90">
                    <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                    {busyMessage
                      ? busyMessage
                      : `Listening on ${connectSession.relays.length} relays for approval in Amber, Primal, or nsec.app…`}
                  </span>
                  <span>
                    Scan the QR code, or open/paste this{" "}
                    <code className="text-emerald-300">nostrconnect://</code> URL in your signer.
                  </span>
                </div>
              </div>
            </div>
          )}

          {bunkerTab === "bunker" && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (bunkerUri.trim()) void loginWithBunker(bunkerUri);
              }}
              className="flex flex-wrap items-center gap-2.5"
            >
              <input
                type="text"
                value={bunkerUri}
                onChange={(e) => setBunkerUri(e.target.value)}
                placeholder="Paste bunker://<pubkey>?relay=wss://...&secret=... or name@domain.com"
                className="flex-1 min-w-64 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={!bunkerUri.trim() || Boolean(busyMessage)}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-4 py-1.5 font-semibold text-white cursor-pointer"
              >
                {busyMessage ? "Connecting..." : "Connect Bunker"}
              </button>
            </form>
          )}
        </section>
      )}

      {error && (
        <div className="mx-auto mt-3 max-w-5xl w-full px-4">
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
            {error}
          </div>
        </div>
      )}

      {/* Interactive OS Desktop Preview */}
      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 pb-16">
        <div className="w-full max-w-6xl space-y-5">
          {/* Interactive Preview Window */}
          <div className="rounded-2xl border border-slate-700/80 bg-slate-950/90 shadow-2xl overflow-hidden backdrop-blur-xl">
            {/* Fake OS Window Titlebar */}
            <div className="h-9 px-3.5 border-b border-slate-800 bg-slate-900/95 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2 text-slate-200 font-medium">
                <HardDrive className="h-3.5 w-3.5 text-indigo-400" />
                <span>File Explorer — NostrPC (Interactive Preview)</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline text-[11px] text-slate-400">
                  {hasNip07
                    ? "NIP-07 signer ready"
                    : "No extension? Click Try Instant Demo"}
                </span>
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-slate-700" />
                  <span className="h-2.5 w-2.5 rounded-full bg-slate-700" />
                  <span className="h-2.5 w-2.5 rounded-full bg-indigo-500/70" />
                </div>
              </div>
            </div>

            {/* Explorer Layout: Sidebar + Live Preview Pane */}
            <div className="flex flex-col md:flex-row min-h-[430px]">
              {/* Preview Sidebar */}
              <aside className="md:w-60 shrink-0 border-b md:border-b-0 md:border-r border-slate-800 bg-slate-900/50 p-3 flex md:flex-col gap-1 overflow-x-auto">
                <div className="hidden md:block px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Click to explore
                </div>

                {[
                  {
                    id: "drive" as const,
                    label: "My Drive (Encrypted)",
                    icon: <HardDrive className="h-4 w-4 text-indigo-400" />,
                    badge: "AES-256",
                  },
                  {
                    id: "group" as const,
                    label: "Group Docs & Chat",
                    icon: <Users className="h-4 w-4 text-emerald-400" />,
                    badge: "3 members",
                  },
                  {
                    id: "notes" as const,
                    label: "Nostr Notes & Media",
                    icon: <FileText className="h-4 w-4 text-sky-400" />,
                    badge: "Virtual",
                  },
                  {
                    id: "shadow" as const,
                    label: "Shadow Files",
                    icon: <Ghost className="h-4 w-4 text-purple-400" />,
                    badge: "NIP-09",
                  },
                  {
                    id: "network" as const,
                    label: "Relays & Blossom",
                    icon: <Radio className="h-4 w-4 text-amber-400" />,
                    badge: "Self-Host",
                  },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setPreviewTab(item.id)}
                    className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-xs font-medium transition cursor-pointer shrink-0 ${
                      previewTab === item.id
                        ? "bg-indigo-500/20 text-indigo-100 border border-indigo-500/30"
                        : "text-slate-300 hover:bg-slate-800/70 border border-transparent"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      {item.icon}
                      <span>{item.label}</span>
                    </span>
                    <span className="hidden md:inline rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                      {item.badge}
                    </span>
                  </button>
                ))}

                {/* Sign-In Card pinned inside sidebar on desktop */}
                <div className="hidden md:block mt-auto pt-4">
                  <div className="rounded-xl border border-indigo-500/30 bg-indigo-500/10 p-3 space-y-2.5">
                    <div className="text-xs font-semibold text-indigo-100">
                      Ready to open your PC?
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Sign in with any NIP-07 extension (Alby, nos2x, Nostore) or test with a
                      local demo keypair.
                    </p>
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={() => void loginWithNip07()}
                      className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                    >
                      Sign in with NIP-07
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={() => void loginWithLocalDemo()}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900/80 hover:bg-slate-800 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
                    >
                      Try Instant Demo
                    </button>
                  </div>
                </div>
              </aside>

              {/* Main Preview Content Area */}
              <section className="flex-1 p-5 flex flex-col justify-between gap-4 bg-slate-950/60">
                {previewTab === "drive" && (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-base font-semibold text-slate-100">
                          My Drive — Encrypted Cloud Filesystem
                        </h2>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Private files are encrypted locally with AES-256-GCM before uploading
                          to your Blossom servers. Immutable version history is kept forever.
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] text-emerald-300">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        Single NIP-44 Vault Unlock
                      </span>
                    </div>

                    <div className="rounded-xl border border-slate-800 overflow-hidden bg-slate-900/40">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-800 bg-slate-900/80 text-[10px] uppercase tracking-wider text-slate-500">
                          <tr>
                            <th className="py-2 px-3.5">Name</th>
                            <th className="py-2 px-3.5">Privacy</th>
                            <th className="py-2 px-3.5">Versions</th>
                            <th className="py-2 px-3.5 hidden sm:table-cell">Blossom</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60 text-slate-200">
                          <tr>
                            <td className="py-2.5 px-3.5 flex items-center gap-2 font-medium">
                              <Folder className="h-4 w-4 text-amber-400" />
                              Documents
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-400">Private</td>
                            <td className="py-2.5 px-3.5 text-slate-500">—</td>
                            <td className="py-2.5 px-3.5 text-slate-400 hidden sm:table-cell">
                              Encrypted metadata
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2.5 px-3.5 flex items-center gap-2 font-medium">
                              <Folder className="h-4 w-4 text-amber-400" />
                              Media
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-400">Private</td>
                            <td className="py-2.5 px-3.5 text-slate-500">—</td>
                            <td className="py-2.5 px-3.5 text-slate-400 hidden sm:table-cell">
                              Post photos to Nostr
                            </td>
                          </tr>
                          <tr className="bg-indigo-500/10">
                            <td className="py-2.5 px-3.5 flex items-center gap-2">
                              <FileText className="h-4 w-4 text-indigo-400" />
                              project-roadmap.md
                            </td>
                            <td className="py-2.5 px-3.5">
                              <span className="inline-flex items-center gap-1 text-emerald-300">
                                <Lock className="h-3 w-3" /> Private
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-300">rev 4 (restorable)</td>
                            <td className="py-2.5 px-3.5 text-emerald-400 hidden sm:table-cell">
                              2/2 servers verified
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2.5 px-3.5 flex items-center gap-2">
                              <FileText className="h-4 w-4 text-sky-400" />
                              draft-announcement.md
                            </td>
                            <td className="py-2.5 px-3.5">
                              <span className="inline-flex items-center gap-1 text-emerald-300">
                                <Lock className="h-3 w-3" /> Private Draft
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-300">rev 2</td>
                            <td className="py-2.5 px-3.5 text-sky-300 hidden sm:table-cell">
                              1-click Publish to Nostr
                            </td>
                          </tr>
                          <tr>
                            <td className="py-2.5 px-3.5 flex items-center gap-2">
                              <ImageIcon className="h-4 w-4 text-emerald-400" />
                              public-portfolio.pdf
                            </td>
                            <td className="py-2.5 px-3.5">
                              <span className="inline-flex items-center gap-1 text-sky-300">
                                <Globe className="h-3 w-3" /> Public
                              </span>
                            </td>
                            <td className="py-2.5 px-3.5 text-slate-300">rev 1</td>
                            <td className="py-2.5 px-3.5 text-slate-400 hidden sm:table-cell">
                              Visible on Public PC
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {previewTab === "group" && (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-100">
                        Multi-Person Encrypted Group Docs & Chat
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Invite 2, 3, or more Nostr contacts into one shared document with a
                        per-group AES-256-GCM key, smart auto-sync, conflict-safe merging,
                        version history, and side-by-side encrypted chat.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                      <div className="sm:col-span-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 font-mono text-xs space-y-2">
                        <div className="flex items-center justify-between border-b border-slate-800 pb-2 text-[11px] font-sans">
                          <span className="font-semibold text-emerald-300 flex items-center gap-1.5">
                            <Lock className="h-3 w-3" /> team-plan.md · 3 members · rev 5
                          </span>
                          <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                            Auto-synced
                          </span>
                        </div>
                        <p className="text-slate-300"># Launch Checklist</p>
                        <p className="text-slate-400">- [x] Self-hosted Blossom server</p>
                        <p className="text-slate-400">- [x] Conflict-safe merge &amp; History</p>
                        <p className="text-indigo-300">
                          - [ ] Save final snapshot to My Drive
                        </p>
                      </div>

                      <div className="sm:col-span-2 rounded-xl border border-slate-800 bg-slate-900/60 p-3 space-y-2 text-xs">
                        <div className="font-semibold text-slate-200 flex items-center gap-1.5 border-b border-slate-800 pb-1.5">
                          <MessageSquare className="h-3.5 w-3.5 text-indigo-400" />
                          Encrypted Group Chat
                        </div>
                        <div className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-slate-200">
                          <div className="text-[10px] text-slate-400">Alice</div>
                          Added the Blossom notes to rev 5!
                        </div>
                        <div className="rounded-lg bg-indigo-600 px-2.5 py-1.5 text-white ml-4">
                          Awesome — clicking Save to Drive now.
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {previewTab === "notes" && (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-100">
                        Nostr Library &amp; Public PCs
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Your existing Nostr posts, replies, reposts, and media appear as familiar
                        files and folders. Browse your Contacts to open anyone&apos;s read-only{" "}
                        <strong>Public PC</strong>.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-1.5">
                        <FileText className="h-5 w-5 text-sky-400" />
                        <div className="font-semibold text-slate-100">Notes as .txt / .md</div>
                        <p className="text-slate-400">
                          Click any Kind 1 or Kind 30023 note to open it in Notepad, edit &amp;
                          republish, or archive to Documents/.
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-1.5">
                        <ImageIcon className="h-5 w-5 text-emerald-400" />
                        <div className="font-semibold text-slate-100">Media Gallery</div>
                        <p className="text-slate-400">
                          Discovers images, videos, and audio from Kind 1, NIP-92 imeta, NIP-94,
                          and your Blossom server list.
                        </p>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-1.5">
                        <Monitor className="h-5 w-5 text-cyan-400" />
                        <div className="font-semibold text-slate-100">Contacts &amp; Public PCs</div>
                        <p className="text-slate-400">
                          Paste any npub1… to browse their public Drive files, Notes, and Media
                          in a desktop window.
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {previewTab === "shadow" && (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-100">
                        Shadow Files — Honest Deletion Transparency
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Deleting on Nostr is a request, not a guarantee. Deleted notes and files
                        stay visible as greyed-out <strong>Shadow Files</strong> while NostrPC
                        independently verifies each relay (NIP-09) and Blossom server (BUD-02).
                      </p>
                    </div>

                    <div className="rounded-xl border border-purple-500/30 bg-purple-500/5 p-4 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-mono text-slate-300 line-through">
                          old-post-draft.txt
                        </span>
                        <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] text-amber-300">
                          SHADOW · 2/3 relays confirmed
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-[11px]">
                        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 flex items-center justify-between">
                          <span className="text-slate-400">relay.damus.io</span>
                          <span className="text-emerald-400 flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3" /> Absent
                          </span>
                        </div>
                        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 flex items-center justify-between">
                          <span className="text-slate-400">nos.lol</span>
                          <span className="text-emerald-400 flex items-center gap-1">
                            <CheckCircle2 className="h-3 w-3" /> Absent
                          </span>
                        </div>
                        <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 flex items-center justify-between">
                          <span className="text-slate-400">relay.primal.net</span>
                          <span className="text-amber-300">Retained · Retry</span>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {previewTab === "network" && (
                  <div className="space-y-4">
                    <div>
                      <h2 className="text-base font-semibold text-slate-100">
                        Self-Hosted Dropbox on Your Own Relays &amp; Blossom Servers
                      </h2>
                      <p className="text-xs text-slate-400 mt-0.5">
                        Point NostrPC at your own Blossom server (BUD-01/02/03) and personal
                        Nostr relay, or replicate encrypted blobs across multiple providers with
                        automatic SHA-256 verification.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-2">
                        <div className="font-semibold text-slate-200">Equal Multi-Relay Sync</div>
                        <div className="text-slate-400 font-mono text-[11px] space-y-1">
                          <div>● wss://relay.yourdomain.com (Personal)</div>
                          <div>● wss://relay.damus.io (Connected)</div>
                          <div>● wss://nos.lol (Connected)</div>
                        </div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 space-y-2">
                        <div className="font-semibold text-slate-200">Blossom Storage Servers</div>
                        <div className="text-slate-400 font-mono text-[11px] space-y-1">
                          <div>● https://blossom.yourdomain.com (Verified)</div>
                          <div>● https://blossom.primal.net (Replica)</div>
                          <div>● IndexedDB Offline Cache (Local-First)</div>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Bottom CTA Strip inside Preview Window */}
                <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="text-slate-400">
                    Open-source MIT · No account lock-in · Installable PWA
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={() => void loginWithLocalDemo()}
                      className="rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 px-3 py-1.5 text-slate-200 cursor-pointer"
                    >
                      Try Demo (No Extension)
                    </button>
                    <button
                      type="button"
                      disabled={Boolean(busyMessage)}
                      onClick={() => void loginWithNip07()}
                      className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-1.5 font-medium text-white cursor-pointer"
                    >
                      Launch My NostrPC →
                    </button>
                  </div>
                </div>
              </section>
            </div>
          </div>
        </div>
      </main>

      {/* OS-Style Bottom Taskbar */}
      <footer className="fixed bottom-0 left-0 right-0 h-11 border-t border-slate-800/90 bg-slate-950/90 backdrop-blur-xl px-4 flex items-center justify-between text-xs text-slate-400">
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => void loginWithNip07()}
            className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600/20 border border-indigo-500/40 hover:bg-indigo-600/30 px-2.5 py-1 text-indigo-200 font-semibold cursor-pointer"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-indigo-400" />
            NostrPC
          </button>
          <span className="hidden sm:inline text-[11px] text-slate-500">
            Signed out · Preview Mode
          </span>
        </div>
        <div className="flex items-center gap-3 text-[11px]">
          <span className={hasNip07 ? "text-emerald-400" : "text-slate-500"}>
            {hasNip07 ? "● NIP-07 Detected" : "○ Demo Mode Available"}
          </span>
        </div>
      </footer>
    </div>
  );
}
