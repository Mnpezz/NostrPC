import { useMemo, useState } from "react";
import { HardDrive, LogIn } from "lucide-react";
import { useNostrPCStore } from "./state/useNostrPCStore";
import { LoginScreen } from "./applications/explorer/LoginScreen";
import { Desktop } from "./desktop/Desktop";
import { PublicPCWindow } from "./desktop/PublicPCWindow";
import { resolvePubkeyInput } from "./nostr/social/contacts";

function getInitialPublicPCPubkey(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const pc = new URLSearchParams(window.location.search).get("pc")?.trim();
    if (!pc) return null;
    return resolvePubkeyInput(pc);
  } catch {
    return null;
  }
}

export function App() {
  const vault = useNostrPCStore((s) => s.vault);
  const initialPublicPCPubkey = useMemo(() => getInitialPublicPCPubkey(), []);
  const [viewingPublicPC, setViewingPublicPC] = useState<string | null>(initialPublicPCPubkey);

  if (vault) {
    return <Desktop />;
  }

  if (viewingPublicPC) {
    return (
      <div className="h-[100dvh] w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden">
        <header className="h-12 shrink-0 border-b border-slate-800 bg-slate-950/90 px-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="h-7 w-7 rounded-lg bg-indigo-500/20 border border-indigo-500/40 flex items-center justify-center text-indigo-400 shrink-0">
              <HardDrive className="h-4 w-4" />
            </div>
            <span className="text-sm font-bold tracking-tight text-slate-100">NostrPC</span>
            <span className="hidden sm:inline text-xs text-slate-500">
              · Public PC Viewer
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setViewingPublicPC(null);
              if (typeof window !== "undefined") {
                const url = new URL(window.location.href);
                url.searchParams.delete("pc");
                window.history.replaceState({}, "", url.pathname + url.search);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
          >
            <LogIn className="h-3.5 w-3.5" />
            Sign in / Open My NostrPC
          </button>
        </header>
        <PublicPCWindow targetPubkey={viewingPublicPC} />
      </div>
    );
  }

  return <LoginScreen />;
}
