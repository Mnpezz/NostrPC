import { generateSecretKey, type EventTemplate, type VerifiedEvent } from "nostr-tools";
import { BunkerSigner, parseBunkerInput } from "nostr-tools/nip46";
import type { NostrSigner } from "./types";

/**
 * NIP-46 Remote Signer (Nostr Connect / bunker:// URI or NIP-05 bunker).
 * Allows mobile users (Amber, Primal, nsecBunker) and desktop users without
 * a NIP-07 extension to authenticate and sign events without ever exposing
 * their private key to the browser.
 */
export class Nip46Signer implements NostrSigner {
  private readonly bunker: BunkerSigner;
  private readonly relays: string[];
  private cachedPubkey: string | null = null;

  private constructor(bunker: BunkerSigner, relays: string[]) {
    this.bunker = bunker;
    this.relays = relays;
  }

  static async connect(
    bunkerInput: string,
    options?: { onAuthUrl?: (url: string) => void },
  ): Promise<Nip46Signer> {
    const trimmed = bunkerInput.trim();
    if (!trimmed) {
      throw new Error("Please enter a bunker:// URI or NIP-05 bunker address.");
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
      onauth: (url) => {
        options?.onAuthUrl?.(url);
        if (typeof window !== "undefined") {
          window.open(url, "_blank", "noopener,noreferrer");
        }
      },
    });

    await bunker.connect({
      name: "NostrPC",
      url: typeof window !== "undefined" ? window.location.origin : "https://nostrpc.vercel.app",
    });

    const signer = new Nip46Signer(bunker, pointer.relays);
    // Warm pubkey cache right after connect
    await signer.getPublicKey();
    return signer;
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
