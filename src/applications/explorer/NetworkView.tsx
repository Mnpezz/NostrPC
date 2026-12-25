import { useEffect, useState } from "react";
import { Database, Globe, HardDrive, Lock, Plus, Radio } from "lucide-react";
import { db } from "../../storage/database/db";
import { useNostrPCStore } from "../../state/useNostrPCStore";

function formatStorageBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function NetworkView() {
  const { vault, relays, blossomServers, allFolders, files, publicFiles, addRelay, addBlossomServer } =
    useNostrPCStore();
  const [relayInput, setRelayInput] = useState("");
  const [blossomInput, setBlossomInput] = useState("");
  const [storageStats, setStorageStats] = useState({
    totalFiles: 0,
    totalBytes: 0,
    privateFiles: 0,
    privateBytes: 0,
    publicFilesCount: 0,
    publicBytes: 0,
  });

  useEffect(() => {
    if (!vault?.pubkey) return;
    let cancelled = false;
    void db.files
      .where("pubkey")
      .equals(vault.pubkey)
      .toArray()
      .then((allUserFiles) => {
        if (cancelled) return;
        const active = allUserFiles.filter((f) => f.status === "active");
        let totalBytes = 0;
        let privateFiles = 0;
        let privateBytes = 0;
        let publicFilesCount = 0;
        let publicBytes = 0;
        for (const f of active) {
          totalBytes += f.size;
          if (f.visibility === "public") {
            publicFilesCount++;
            publicBytes += f.size;
          } else {
            privateFiles++;
            privateBytes += f.size;
          }
        }
        setStorageStats({
          totalFiles: active.length,
          totalBytes,
          privateFiles,
          privateBytes,
          publicFilesCount,
          publicBytes,
        });
      });
    return () => {
      cancelled = true;
    };
  }, [vault?.pubkey, files.length, publicFiles.length]);

  const onlineBlossom = blossomServers.filter((s) => s.status === "online").length;

  return (
    <div className="p-6 space-y-6 max-w-4xl">
      <div>
        <h2 className="text-lg font-semibold text-slate-100">
          Relays & Blossom Storage
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          All configured Nostr relays synchronize equally. Blobs are replicated across all
          enabled Blossom servers and verified by SHA-256.
        </p>
      </div>

      {/* Drive Storage Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <HardDrive className="h-3.5 w-3.5 text-indigo-400" />
            Total Drive Storage
          </div>
          <div className="text-lg font-semibold text-slate-100">
            {formatStorageBytes(storageStats.totalBytes)}
          </div>
          <div className="text-[11px] text-slate-500">
            {storageStats.totalFiles} file{storageStats.totalFiles === 1 ? "" : "s"} ·{" "}
            {allFolders.length} folder{allFolders.length === 1 ? "" : "s"}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <Lock className="h-3.5 w-3.5 text-emerald-400" />
            Private (Encrypted)
          </div>
          <div className="text-lg font-semibold text-emerald-200">
            {formatStorageBytes(storageStats.privateBytes)}
          </div>
          <div className="text-[11px] text-slate-500">
            {storageStats.privateFiles} encrypted file{storageStats.privateFiles === 1 ? "" : "s"}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-1">
          <div className="flex items-center gap-1.5 text-xs text-slate-400">
            <Globe className="h-3.5 w-3.5 text-sky-400" />
            Public (Blossom)
          </div>
          <div className="text-lg font-semibold text-sky-200">
            {formatStorageBytes(storageStats.publicBytes)}
          </div>
          <div className="text-[11px] text-slate-500">
            {storageStats.publicFilesCount} public file{storageStats.publicFilesCount === 1 ? "" : "s"} ·{" "}
            {onlineBlossom}/{blossomServers.length} servers online
          </div>
        </div>
      </section>

      {/* Nostr Relays */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
          <Radio className="h-4 w-4 text-emerald-400" />
          Nostr Relays ({relays.length})
        </div>

        <div className="divide-y divide-slate-800/80">
          {relays.map((r) => (
            <div key={r.url} className="py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <div className="font-mono text-slate-200 truncate">{r.url}</div>
                {r.lastError && (
                  <div className="text-[11px] text-rose-400 truncate mt-0.5">
                    {r.lastError}
                  </div>
                )}
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-medium capitalize shrink-0 ${
                  r.status === "connected"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : r.status === "delayed"
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-slate-800 text-slate-400"
                }`}
              >
                {r.status}
              </span>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!relayInput.trim()) return;
            void addRelay(relayInput.trim());
            setRelayInput("");
          }}
          className="flex gap-2 pt-2"
        >
          <input
            type="text"
            value={relayInput}
            onChange={(e) => setRelayInput(e.target.value)}
            placeholder="wss://relay.example.com"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Relay
          </button>
        </form>
      </section>

      {/* Blossom Storage Servers */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-200">
          <Database className="h-4 w-4 text-indigo-400" />
          Blossom Storage Servers ({blossomServers.length})
        </div>

        <div className="divide-y divide-slate-800/80">
          {blossomServers.map((s) => (
            <div key={s.url} className="py-2.5 flex items-center justify-between gap-3 text-xs">
              <div className="min-w-0">
                <div className="font-mono text-slate-200 truncate">{s.url}</div>
                {s.lastError && (
                  <div className="text-[11px] text-rose-400 truncate mt-0.5">
                    {s.lastError}
                  </div>
                )}
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-medium capitalize shrink-0 ${
                  s.status === "online"
                    ? "bg-emerald-500/20 text-emerald-300"
                    : s.status === "degraded"
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-slate-800 text-slate-400"
                }`}
              >
                {s.status}
              </span>
            </div>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!blossomInput.trim()) return;
            void addBlossomServer(blossomInput.trim());
            setBlossomInput("");
          }}
          className="flex gap-2 pt-2"
        >
          <input
            type="text"
            value={blossomInput}
            onChange={(e) => setBlossomInput(e.target.value)}
            placeholder="https://blossom.example.com"
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600"
          />
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Server
          </button>
        </form>
      </section>
    </div>
  );
}
