import {
  generateSecretKey,
  getPublicKey,
  type EventTemplate,
  type VerifiedEvent,
} from "nostr-tools";
import {
  BunkerSigner,
  createNostrConnectURI,
  parseBunkerInput,
  type BunkerPointer,
} from "nostr-tools/nip46";
import { bytesToHex, hexToBytes } from "../../core/crypto";
import type { NostrSigner } from "./types";

export const DEFAULT_NIP46_RELAYS = [
  "wss://relay.nsec.app",
  "wss://relay.damus.io",
  "wss://nos.lol",
];

export const NIP46_REQUESTED_PERMS = [
  "get_public_key",
  "sign_event",
  "nip44_encrypt",
  "nip44_decrypt",
];

const NIP46_SESSION_STORAGE_KEY = "nostrpc_nip46_session_v1";

export interface NostrConnectSession {
  uri: string;
  clientSecretKey: Uint8Array;
  clientPubkey: string;
  relays: string[];
  secret: string;
}

export interface PersistedNip46Session {
  clientSecretKeyHex: string;
  bunkerPubkey: string;
  relays: string[];
  userPubkey?: string;
  savedAt: number;
}

function getAppOrigin(): string {
  return typeof window !== "undefined" ? window.location.origin : "https://nostrpc.vercel.app";
}

function generateRandomSecretHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < byteLength; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return bytesToHex(bytes);
}

/**
 * Generates a fresh client-initiated NIP-46 `nostrconnect://` session & URI.
 * The user can copy, open directly (e.g. Amber on Android), or scan this URI
 * in their remote signer app, then NostrPC listens on the relays for approval.
 */
export function createNostrConnectSession(
  relays: string[] = DEFAULT_NIP46_RELAYS,
): NostrConnectSession {
  const normalizedRelays = relays
    .map((r) => r.trim())
    .filter((r) => r.startsWith("wss://") || r.startsWith("ws://"));
  const effectiveRelays =
    normalizedRelays.length > 0 ? normalizedRelays : [...DEFAULT_NIP46_RELAYS];

  const clientSecretKey = generateSecretKey();
  const clientPubkey = getPublicKey(clientSecretKey);
  const secret = generateRandomSecretHex(16);

  const uri = createNostrConnectURI({
    clientPubkey,
    relays: effectiveRelays,
    secret,
    perms: NIP46_REQUESTED_PERMS,
    name: "NostrPC",
    url: getAppOrigin(),
  });

  return {
    uri,
    clientSecretKey,
    clientPubkey,
    relays: effectiveRelays,
    secret,
  };
}

export function loadSavedNip46Session(): PersistedNip46Session | null {
  if (typeof localStorage === "undefined") return null;
  try {
    const raw = localStorage.getItem(NIP46_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedNip46Session>;
    if (
      typeof parsed.clientSecretKeyHex !== "string" ||
      parsed.clientSecretKeyHex.length !== 64 ||
      typeof parsed.bunkerPubkey !== "string" ||
      !Array.isArray(parsed.relays) ||
      parsed.relays.length === 0
    ) {
      return null;
    }
    return {
      clientSecretKeyHex: parsed.clientSecretKeyHex,
      bunkerPubkey: parsed.bunkerPubkey,
      relays: parsed.relays.filter((r): r is string => typeof r === "string" && r.length > 0),
      userPubkey: typeof parsed.userPubkey === "string" ? parsed.userPubkey : undefined,
      savedAt: typeof parsed.savedAt === "number" ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function saveNip46Session(session: PersistedNip46Session): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.setItem(NIP46_SESSION_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore storage quota errors
  }
}

export function clearSavedNip46Session(): void {
  if (typeof localStorage === "undefined") return;
  try {
    localStorage.removeItem(NIP46_SESSION_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * NIP-46 Remote Signer supporting both:
 * 1. Client-initiated Nostr Connect (`nostrconnect://` URI)
 * 2. Bunker-initiated (`bunker://` URI or NIP-05 bunker)
 * 3. Persisted session reconnection across app restarts
 */
export class Nip46Signer implements NostrSigner {
  private bunker: BunkerSigner;
  private relays: string[];
  private readonly clientSecretKey: Uint8Array;
  private pointer: BunkerPointer;
  private readonly onAuthUrl?: (url: string) => void;
  private cachedPubkey: string | null = null;

  private constructor(
    bunker: BunkerSigner,
    relays: string[],
    clientSecretKey: Uint8Array,
    pointer: BunkerPointer,
    onAuthUrl?: (url: string) => void,
  ) {
    this.bunker = bunker;
    this.relays = relays;
    this.clientSecretKey = clientSecretKey;
    this.pointer = pointer;
    this.onAuthUrl = onAuthUrl;
  }

  private static makeOnAuth(onAuthUrl?: (url: string) => void) {
    return (url: string) => {
      onAuthUrl?.(url);
      if (typeof window !== "undefined") {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    };
  }

  /**
   * Connects using a bunker-initiated `bunker://` URI or NIP-05 bunker address.
   */
  static async connect(
    bunkerInput: string,
    options?: { onAuthUrl?: (url: string) => void },
  ): Promise<Nip46Signer> {
    const trimmed = bunkerInput.trim();
    if (!trimmed) {
      throw new Error("Please enter a bunker:// URI or NIP-05 bunker address.");
    }
    if (trimmed.toLowerCase().startsWith("nostrconnect://")) {
      throw new Error(
        "nostrconnect:// URIs are generated by NostrPC for your signer app to scan or paste. Switch to the Nostr Connect URL tab instead.",
      );
    }

    const pointer = await parseBunkerInput(trimmed);
    if (!pointer) {
      throw new Error(
        "Invalid NIP-46 Bunker URI. Expected bunker://<pubkey>?relay=wss://... or name@domain.com",
      );
    }

    const clientSecretKey = generateSecretKey();
    const bunker = BunkerSigner.fromBunker(clientSecretKey, pointer, {
      timeout: 45_000,
      onauth: Nip46Signer.makeOnAuth(options?.onAuthUrl),
    });

    await bunker.connect({
      name: "NostrPC",
      url: getAppOrigin(),
    });

    const effectivePointer: BunkerPointer = {
      pubkey: bunker.bp.pubkey,
      relays: bunker.bp.relays.length > 0 ? bunker.bp.relays : pointer.relays,
      secret: null,
    };

    const signer = new Nip46Signer(
      bunker,
      effectivePointer.relays,
      clientSecretKey,
      effectivePointer,
      options?.onAuthUrl,
    );

    const userPubkey = await signer.getPublicKey();
    saveNip46Session({
      clientSecretKeyHex: bytesToHex(clientSecretKey),
      bunkerPubkey: effectivePointer.pubkey,
      relays: effectivePointer.relays,
      userPubkey,
      savedAt: Date.now(),
    });

    return signer;
  }

  /**
   * Waits for a remote signer to approve a client-generated `nostrconnect://` session.
   */
  static async fromNostrConnect(
    session: NostrConnectSession,
    options?: { onAuthUrl?: (url: string) => void; signal?: AbortSignal },
  ): Promise<Nip46Signer> {
    const bunker = await BunkerSigner.fromURI(
      session.clientSecretKey,
      session.uri,
      {
        timeout: 60_000,
        onauth: Nip46Signer.makeOnAuth(options?.onAuthUrl),
      },
      options?.signal ?? 300_000,
    );

    const effectiveRelays =
      bunker.bp.relays.length > 0 ? bunker.bp.relays : session.relays;
    const effectivePointer: BunkerPointer = {
      pubkey: bunker.bp.pubkey,
      relays: effectiveRelays,
      secret: null,
    };

    const signer = new Nip46Signer(
      bunker,
      effectiveRelays,
      session.clientSecretKey,
      effectivePointer,
      options?.onAuthUrl,
    );

    const userPubkey = await signer.getPublicKey();
    saveNip46Session({
      clientSecretKeyHex: bytesToHex(session.clientSecretKey),
      bunkerPubkey: effectivePointer.pubkey,
      relays: effectiveRelays,
      userPubkey,
      savedAt: Date.now(),
    });

    return signer;
  }

  /**
   * Reconnects to a previously authorized NIP-46 bunker using the saved client keypair.
   * Avoids needing a fresh one-time bunker:// secret after closing/reopening the app.
   */
  static async reconnectSaved(
    saved: PersistedNip46Session,
    options?: { onAuthUrl?: (url: string) => void; timeoutMs?: number },
  ): Promise<Nip46Signer> {
    const clientSecretKey = hexToBytes(saved.clientSecretKeyHex);
    const pointer: BunkerPointer = {
      pubkey: saved.bunkerPubkey,
      relays: saved.relays,
      secret: null,
    };

    const bunker = BunkerSigner.fromBunker(clientSecretKey, pointer, {
      timeout: options?.timeoutMs ?? 20_000,
      onauth: Nip46Signer.makeOnAuth(options?.onAuthUrl),
    });

    const signer = new Nip46Signer(
      bunker,
      pointer.relays,
      clientSecretKey,
      pointer,
      options?.onAuthUrl,
    );

    try {
      const userPubkey = await signer.getPublicKey();
      saveNip46Session({
        ...saved,
        relays: bunker.bp.relays.length > 0 ? bunker.bp.relays : saved.relays,
        userPubkey,
        savedAt: Date.now(),
      });
      return signer;
    } catch (err) {
      await signer.close();
      throw err;
    }
  }

  /**
   * Rebuilds the underlying relay subscription using the same authorized client keypair.
   * Useful after mobile backgrounding/sleep drops WebSocket connections.
   */
  async refreshConnection(): Promise<void> {
    try {
      await this.bunker.close();
    } catch {
      // ignore close errors
    }
    this.bunker = BunkerSigner.fromBunker(this.clientSecretKey, this.pointer, {
      timeout: 45_000,
      onauth: Nip46Signer.makeOnAuth(this.onAuthUrl),
    });
    await this.bunker.ping();
  }

  async getPublicKey(): Promise<string> {
    if (!this.cachedPubkey) {
      this.cachedPubkey = await this.bunker.getPublicKey();
    }
    return this.cachedPubkey;
  }

  async signEvent(event: EventTemplate): Promise<VerifiedEvent> {
    return this.bunker.signEvent(event);
  }

  async nip44Encrypt(recipientPubkey: string, plaintext: string): Promise<string> {
    return this.bunker.nip44Encrypt(recipientPubkey, plaintext);
  }

  async nip44Decrypt(senderPubkey: string, ciphertext: string): Promise<string> {
    return this.bunker.nip44Decrypt(senderPubkey, ciphertext);
  }

  async getRelays(): Promise<Record<string, { read: boolean; write: boolean }>> {
    const map: Record<string, { read: boolean; write: boolean }> = {};
    for (const url of this.relays) {
      map[url] = { read: true, write: true };
    }
    return map;
  }

  async close(): Promise<void> {
    try {
      await this.bunker.close();
    } catch {
      // ignore disconnect errors
    }
  }
}
