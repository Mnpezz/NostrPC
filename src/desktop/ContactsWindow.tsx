import { useEffect, useState } from "react";
import { Monitor, RefreshCw, Search, User } from "lucide-react";
import {
  formatShortPubkey,
  getProfileLabel,
  resolvePubkeyInput,
  type ContactProfile,
} from "../nostr/social/contacts";
import { useNostrPCStore } from "../state/useNostrPCStore";

interface ContactsWindowProps {
  onOpenPublicPC: (pubkey: string, label: string) => void;
}

export function ContactsWindow({ onOpenPublicPC }: ContactsWindowProps) {
  const { contacts, loadingContacts, loadContacts } = useNostrPCStore();
  const [search, setSearch] = useState("");
  const [npubInput, setNpubInput] = useState("");
  const [npubError, setNpubError] = useState<string | null>(null);

  useEffect(() => {
    if (contacts.length === 0 && !loadingContacts) {
      void loadContacts();
    }
  }, [contacts.length, loadingContacts, loadContacts]);

  const handleOpenAnyNpub = (e: React.FormEvent) => {
    e.preventDefault();
    setNpubError(null);
    try {
      const pubkey = resolvePubkeyInput(npubInput);
      onOpenPublicPC(pubkey, formatShortPubkey(pubkey));
      setNpubInput("");
    } catch (err) {
      setNpubError(err instanceof Error ? err.message : String(err));
    }
  };

  const filtered = contacts.filter((c: ContactProfile) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      getProfileLabel(c).toLowerCase().includes(q) ||
      (c.nip05?.toLowerCase().includes(q) ?? false) ||
      c.pubkey.includes(q)
    );
  });

  return (
    <div className="flex-1 flex flex-col bg-slate-950 text-slate-100 min-h-0">
      {/* Open any npub Public PC bar */}
      <form
        onSubmit={handleOpenAnyNpub}
        className="p-3 border-b border-slate-800 bg-slate-900/70 space-y-2"
      >
        <div className="text-[11px] font-medium text-slate-400">
          Browse any user&apos;s Public PC (paste npub1… or hex pubkey)
        </div>
        <div className="flex gap-2">
          <input
            type="text"
            value={npubInput}
            onChange={(e) => setNpubInput(e.target.value)}
            placeholder="npub1..."
            className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-indigo-500"
          />
          <button
            type="submit"
            disabled={!npubInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3 py-1.5 text-xs font-medium text-white cursor-pointer shrink-0"
          >
            <Monitor className="h-3.5 w-3.5" />
            Open Public PC
          </button>
        </div>
        {npubError && <div className="text-[11px] text-rose-400">{npubError}</div>}
      </form>

      {/* Search & Refresh */}
      <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2">
        <div className="relative flex-1">
          <Search className="h-3.5 w-3.5 text-slate-500 absolute left-2.5 top-2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${contacts.length} contact(s)...`}
            className="w-full rounded-lg border border-slate-800 bg-slate-900 pl-8 pr-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-indigo-500"
          />
        </div>
        <button
          type="button"
          disabled={loadingContacts}
          onClick={() => void loadContacts()}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 px-2.5 py-1.5 text-xs text-slate-200 cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingContacts ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {/* Contacts List */}
      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60">
        {loadingContacts && contacts.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">
            Loading your Nostr follows (Kind 3) and profiles (Kind 0)...
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-400">
            No contacts found. Paste any <code>npub1…</code> above to browse their Public PC.
          </div>
        ) : (
          filtered.map((contact) => {
            const label = getProfileLabel(contact);
            return (
              <div
                key={contact.pubkey}
                className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-900/70 transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  {contact.picture ? (
                    <img
                      src={contact.picture}
                      alt={label}
                      className="h-9 w-9 rounded-full object-cover border border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="h-9 w-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center text-slate-400 shrink-0">
                      <User className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-100 truncate">
                      {label}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate font-mono">
                      {contact.nip05 || formatShortPubkey(contact.pubkey)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenPublicPC(contact.pubkey, label)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 hover:bg-indigo-500/25 px-3 py-1.5 text-xs text-indigo-200 cursor-pointer shrink-0"
                >
                  <Monitor className="h-3.5 w-3.5" />
                  Public PC
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
