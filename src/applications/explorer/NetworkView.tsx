import { useState } from "react";
import { Database, Plus, Radio } from "lucide-react";
import { useNostrPCStore } from "../../state/useNostrPCStore";

export function NetworkView() {
  const { relays, blossomServers, addRelay, addBlossomServer } = useNostrPCStore();
  const [relayInput, setRelayInput] = useState("");
  const [blossomInput, setBlossomInput] = useState("");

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
