import type { EventTemplate, VerifiedEvent } from "nostr-tools";
import type { NostrSigner } from "./types";

interface WindowNostrNip44 {
  encrypt(pubkey: string, plaintext: string): Promise<string>;
  decrypt(pubkey: string, ciphertext: string): Promise<string>;
}

interface WindowNostr {
  getPublicKey(): Promise<string>;
  signEvent(event: EventTemplate): Promise<VerifiedEvent>;
  getRelays?(): Promise<Record<string, { read: boolean; write: boolean }>>;
  nip44?: WindowNostrNip44;
}

declare global {
  interface Window {
    nostr?: WindowNostr;
  }
}

export class Nip07Error extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Nip07Error";
  }
}

/**
 * NIP-07 browser extension signer adapter (Alby, nos2x, Nostore, etc.).
 * Requires NIP-44 support for vault master-key wrapping/unwrapping.
 */
export class Nip07Signer implements NostrSigner {
  private getExtension(): WindowNostr {
    if (typeof window === "undefined" || !window.nostr) {
      throw new Nip07Error(
        "No NIP-07 Nostr extension detected. Install a signer extension like Alby or nos2x.",
      );
    }
    return window.nostr;
  }

  static isAvailable(): boolean {
    return typeof window !== "undefined" && Boolean(window.nostr);
  }

  async getPublicKey(): Promise<string> {
    return this.getExtension().getPublicKey();
  }

  async signEvent(event: EventTemplate): Promise<VerifiedEvent> {
    return this.getExtension().signEvent(event);
  }

  async nip44Encrypt(recipientPubkey: string, plaintext: string): Promise<string> {
    const ext = this.getExtension();
    if (!ext.nip44?.encrypt) {
      throw new Nip07Error(
        "Your NIP-07 extension does not support NIP-44 encryption. Please update or switch extensions.",
      );
    }
    return ext.nip44.encrypt(recipientPubkey, plaintext);
  }

  async nip44Decrypt(senderPubkey: string, ciphertext: string): Promise<string> {
    const ext = this.getExtension();
    if (!ext.nip44?.decrypt) {
      throw new Nip07Error(
        "Your NIP-07 extension does not support NIP-44 decryption. Please update or switch extensions.",
      );
    }
    return ext.nip44.decrypt(senderPubkey, ciphertext);
  }

  async getRelays(): Promise<Record<string, { read: boolean; write: boolean }>> {
    const ext = this.getExtension();
    if (!ext.getRelays) return {};
    try {
      return (await ext.getRelays()) ?? {};
    } catch {
      return {};
    }
  }
}
