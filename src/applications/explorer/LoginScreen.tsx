import { HardDrive, KeyRound, ShieldCheck, Sparkles } from "lucide-react";
import { Nip07Signer } from "../../nostr/signer";
import { useNostrPCStore } from "../../state/useNostrPCStore";

export function LoginScreen() {
  const { loginWithNip07, loginWithLocalDemo, busyMessage, error } = useNostrPCStore();
  const hasNip07 = Nip07Signer.isAvailable();

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
      <div className="max-w-lg w-full rounded-2xl border border-slate-800 bg-slate-900/80 p-8 shadow-2xl">
        <div className="flex items-center gap-3">
          <div className="h-11 w-11 rounded-xl bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center text-indigo-400">
            <HardDrive className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">NostrPC</h1>
            <p className="text-xs text-slate-400">
              Alpha 0.1 · Local-First Sovereign Cloud on Nostr + Blossom
            </p>
          </div>
        </div>

        <p className="mt-5 text-sm text-slate-300 leading-relaxed">
          Your Nostr identity owns your filesystem. Relays synchronize folder and version
          metadata, Blossom stores content-addressed blobs, and your browser keeps a
          local-first encrypted cache.
        </p>

        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-400">
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 flex items-start gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
            <span>
              Single NIP-44 vault unlock + per-version AES-256-GCM envelope encryption
            </span>
          </div>
          <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3 flex items-start gap-2">
            <Sparkles className="h-4 w-4 text-indigo-400 shrink-0 mt-0.5" />
            <span>
              Immutable version history, Shadow Files deletion monitoring & multi-host sync
            </span>
          </div>
        </div>

        {error && (
          <div className="mt-5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
            {error}
          </div>
        )}

        <div className="mt-6 space-y-3">
          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => void loginWithNip07()}
            className="w-full flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-4 py-2.5 text-sm font-medium text-white transition cursor-pointer"
          >
            <KeyRound className="h-4 w-4" />
            {busyMessage ? busyMessage : "Sign in with NIP-07 Extension"}
          </button>

          <div className="flex items-center justify-between text-xs px-1">
            <span className="text-slate-400">Browser extension status:</span>
            <span className={hasNip07 ? "text-emerald-400" : "text-amber-400"}>
              {hasNip07 ? "NIP-07 extension detected" : "No NIP-07 extension detected"}
            </span>
          </div>

          <div className="relative py-2">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-slate-800" />
            </div>
            <div className="relative flex justify-center text-xs">
              <span className="bg-slate-900 px-2 text-slate-500">or test immediately</span>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(busyMessage)}
            onClick={() => void loginWithLocalDemo()}
            className="w-full flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-800/70 hover:bg-slate-800 disabled:opacity-50 px-4 py-2.5 text-sm font-medium text-slate-200 transition cursor-pointer"
          >
            Start Ephemeral Local Dev Session
          </button>
          <p className="text-[11px] text-center text-slate-500">
            Generates a temporary in-session Nostr keypair for testing without an extension.
          </p>
        </div>
      </div>
    </div>
  );
}
