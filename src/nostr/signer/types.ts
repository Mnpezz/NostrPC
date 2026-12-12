import type { EventTemplate, VerifiedEvent } from "nostr-tools";

/**
 * Abstract Nostr signer interface supporting NIP-07, NIP-46 (future), and local test signers.
 */
export interface NostrSigner {
  getPublicKey(): Promise<string>;
  signEvent(event: EventTemplate): Promise<VerifiedEvent>;
  nip44Encrypt(recipientPubkey: string, plaintext: string): Promise<string>;
  nip44Decrypt(senderPubkey: string, ciphertext: string): Promise<string>;
  getRelays?(): Promise<Record<string, { read: boolean; write: boolean }>>;
}
