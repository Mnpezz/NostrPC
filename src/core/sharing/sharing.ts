import type { VerifiedEvent } from "nostr-tools";
import {
  NOSTRPC_EVENT_KIND,
  type BlobEncryptionInfo,
} from "../types";
import type { NostrSigner } from "../../nostr/signer";

export const SHARE_TAG = "nostrpc-share";
export const DOC_CHAT_TAG_PREFIX = "nostrpc-chat:";

export interface ShareGrantPayload {
  type: "share_grant";
  fileId: string;
  fileName: string;
  mimeType: string;
  ownerPubkey: string;
  recipientPubkey: string;
  permission: "read" | "edit";
  versionId: string;
  revision: number;
  blobSha256: string;
  plaintextSha256: string;
  plaintextSize: number;
  encryption: BlobEncryptionInfo;
  blossomServers: string[];
  /** Optional inline encrypted blob (base64) for small shared text docs (<= 40 KB) */
  inlineBlobBase64?: string;
  updatedBy: string;
  updatedAt: number;
}

export interface SharedFileItem extends ShareGrantPayload {
  eventId: string;
  peerPubkey: string; // The *other* collaborator's pubkey relative to current user
  direction: "incoming" | "outgoing";
}

export interface DocChatPayload {
  type: "doc_chat";
  fileId: string;
  text: string;
  createdAt: number;
}

export interface DocChatMessage {
  id: string;
  fileId: string;
  senderPubkey: string;
  text: string;
  createdAt: number;
}

/**
 * Creates a NIP-44 encrypted share grant event wrapping a file's AES-256-GCM key
 * for a collaborator (zero blob re-upload required).
 */
export async function createShareGrantEvent(
  signer: NostrSigner,
  payload: ShareGrantPayload,
  targetPubkey: string,
): Promise<VerifiedEvent> {
  const encrypted = await signer.nip44Encrypt(targetPubkey, JSON.stringify(payload));
  const dTag = `nostrpc:share:${payload.fileId}:${payload.recipientPubkey}`;

  const pTags = Array.from(
    new Set([payload.ownerPubkey, payload.recipientPubkey, targetPubkey]),
  ).map((pk) => ["p", pk]);

  return signer.signEvent({
    kind: NOSTRPC_EVENT_KIND,
    created_at: Math.floor(payload.updatedAt / 1000),
    tags: [
      ["d", dTag],
      ["t", SHARE_TAG],
      ...pTags,
    ],
    content: encrypted,
  });
}

/**
 * Attempts to decrypt a NIP-44 share grant event for the current user.
 */
export async function decodeShareGrantEvent(
  signer: NostrSigner,
  myPubkey: string,
  event: VerifiedEvent,
): Promise<SharedFileItem | null> {
  if (event.kind !== NOSTRPC_EVENT_KIND) return null;

  // Determine the peer pubkey used for NIP-44 conversation key derivation:
  // If we authored the event, peer is the recipient in the p-tag (other than us).
  // If someone else authored the event, peer is event.pubkey.
  let peerPubkey: string | undefined;
  if (event.pubkey === myPubkey) {
    peerPubkey = event.tags.find(
      (t) => t[0] === "p" && t[1] && t[1] !== myPubkey,
    )?.[1];
  } else {
    peerPubkey = event.pubkey;
  }

  if (!peerPubkey) return null;

  try {
    const plaintext = await signer.nip44Decrypt(peerPubkey, event.content);
    const payload = JSON.parse(plaintext) as ShareGrantPayload;
    if (payload.type !== "share_grant") return null;

    return {
      ...payload,
      eventId: event.id,
      peerPubkey,
      direction: payload.ownerPubkey === myPubkey ? "outgoing" : "incoming",
    };
  } catch {
    return null;
  }
}

/**
 * Signs a NIP-44 encrypted chat message scoped to a specific shared document.
 */
export async function createDocChatEvent(
  signer: NostrSigner,
  fileId: string,
  peerPubkey: string,
  text: string,
): Promise<VerifiedEvent> {
  const now = Date.now();
  const payload: DocChatPayload = {
    type: "doc_chat",
    fileId,
    text: text.trim(),
    createdAt: now,
  };
  const encrypted = await signer.nip44Encrypt(peerPubkey, JSON.stringify(payload));
  const msgId = crypto.randomUUID();

  return signer.signEvent({
    kind: NOSTRPC_EVENT_KIND,
    created_at: Math.floor(now / 1000),
    tags: [
      ["d", `nostrpc:chat:${fileId}:${msgId}`],
      ["t", `${DOC_CHAT_TAG_PREFIX}${fileId}`],
      ["p", peerPubkey],
    ],
    content: encrypted,
  });
}

/**
 * Decrypts a NIP-44 document chat event between `myPubkey` and `peerPubkey`.
 */
export async function decodeDocChatEvent(
  signer: NostrSigner,
  myPubkey: string,
  peerPubkey: string,
  event: VerifiedEvent,
): Promise<DocChatMessage | null> {
  if (event.kind !== NOSTRPC_EVENT_KIND) return null;
  if (event.pubkey !== myPubkey && event.pubkey !== peerPubkey) return null;

  try {
    const plaintext = await signer.nip44Decrypt(peerPubkey, event.content);
    const payload = JSON.parse(plaintext) as DocChatPayload;
    if (payload.type !== "doc_chat") return null;

    return {
      id: event.id,
      fileId: payload.fileId,
      senderPubkey: event.pubkey,
      text: payload.text,
      createdAt: payload.createdAt,
    };
  } catch {
    return null;
  }
}
