import type { VerifiedEvent } from "nostr-tools";
import {
  NOSTRPC_EVENT_KIND,
  NOSTRPC_TAG_PREFIX,
  VAULT_D_TAG,
  type VaultPayload,
} from "../types";
import { bytesToBase64, generateAesKeyBytes, importAesKey } from "../crypto";
import type { NostrSigner } from "../../nostr/signer";

export interface UnlockedVault {
  pubkey: string;
  fmk: CryptoKey;
  rootFolderId: string;
  defaultReplication: number;
  vaultEventId: string;
  createdAt: number;
}

/**
 * Creates a brand-new NostrPC vault event containing a freshly generated
 * 256-bit Filesystem Master Key (FMK) wrapped with NIP-44 to the user's pubkey.
 */
export async function createVault(
  signer: NostrSigner,
  options?: { defaultReplication?: number; rootFolderId?: string },
): Promise<{ vault: UnlockedVault; signedEvent: VerifiedEvent }> {
  const pubkey = await signer.getPublicKey();
  const rawFmk = generateAesKeyBytes();
  const fmk = await importAesKey(rawFmk, false);
  const now = Date.now();
  const rootFolderId = options?.rootFolderId ?? crypto.randomUUID();
  const defaultReplication = options?.defaultReplication ?? 3;

  const payload: VaultPayload = {
    schemaVersion: 1,
    fmk: bytesToBase64(rawFmk),
    rootFolderId,
    createdAt: now,
    defaultReplication,
  };

  // Single NIP-44 encrypt to self
  const encryptedContent = await signer.nip44Encrypt(
    pubkey,
    JSON.stringify(payload),
  );

  const signedEvent = await signer.signEvent({
    kind: NOSTRPC_EVENT_KIND,
    created_at: Math.floor(now / 1000),
    tags: [
      ["d", VAULT_D_TAG],
      ["t", NOSTRPC_TAG_PREFIX],
    ],
    content: encryptedContent,
  });

  return {
    vault: {
      pubkey,
      fmk,
      rootFolderId,
      defaultReplication,
      vaultEventId: signedEvent.id,
      createdAt: now,
    },
    signedEvent,
  };
}

/**
 * Unlocks an existing NostrPC vault event using a single NIP-44 decrypt call.
 * Returns the non-extractable FMK CryptoKey for fast local AES-256-GCM decryption.
 */
export async function unlockVault(
  signer: NostrSigner,
  vaultEvent: VerifiedEvent,
): Promise<UnlockedVault> {
  const pubkey = await signer.getPublicKey();
  if (vaultEvent.pubkey !== pubkey) {
    throw new Error("Vault event pubkey does not match active signer pubkey");
  }

  const decryptedJson = await signer.nip44Decrypt(pubkey, vaultEvent.content);
  const payload = JSON.parse(decryptedJson) as VaultPayload;

  if (payload.schemaVersion !== 1) {
    throw new Error(`Unsupported vault schemaVersion: ${String(payload.schemaVersion)}`);
  }

  const fmk = await importAesKey(payload.fmk, false);

  return {
    pubkey,
    fmk,
    rootFolderId: payload.rootFolderId,
    defaultReplication: payload.defaultReplication,
    vaultEventId: vaultEvent.id,
    createdAt: payload.createdAt,
  };
}
