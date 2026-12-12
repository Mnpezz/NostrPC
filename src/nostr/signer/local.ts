import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  nip44,
  type EventTemplate,
  type VerifiedEvent,
} from "nostr-tools";
import type { NostrSigner } from "./types";

/**
 * In-memory local key signer for unit tests and ephemeral development sessions.
 * Production sessions should use Nip07Signer or NIP-46 remote signing.
 */
export class LocalKeySigner implements NostrSigner {
  private readonly secretKey: Uint8Array;
  private readonly pubkey: string;

  constructor(secretKey?: Uint8Array) {
    this.secretKey = secretKey ?? generateSecretKey();
    this.pubkey = getPublicKey(this.secretKey);
  }

  async getPublicKey(): Promise<string> {
    return this.pubkey;
  }

  async signEvent(event: EventTemplate): Promise<VerifiedEvent> {
    return finalizeEvent(event, this.secretKey);
  }

  async nip44Encrypt(recipientPubkey: string, plaintext: string): Promise<string> {
    const conversationKey = nip44.v2.utils.getConversationKey(
      this.secretKey,
      recipientPubkey,
    );
    return nip44.v2.encrypt(plaintext, conversationKey);
  }

  async nip44Decrypt(senderPubkey: string, ciphertext: string): Promise<string> {
    const conversationKey = nip44.v2.utils.getConversationKey(
      this.secretKey,
      senderPubkey,
    );
    return nip44.v2.decrypt(ciphertext, conversationKey);
  }
}
