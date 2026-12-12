import type { VerifiedEvent } from "nostr-tools";
import { NOSTRPC_EVENT_KIND } from "../types";
import {
  base64ToBytes,
  bytesToBase64,
  decryptBytes,
  encryptBytes,
  generateAesKeyBytes,
  importAesKey,
} from "../crypto";
import type { NostrSigner } from "../../nostr/signer";

export const GROUP_INVITE_TAG = "nostrpc-group-invite";
export const GROUP_DOC_TAG_PREFIX = "nostrpc-group-doc:";
export const GROUP_CHAT_TAG_PREFIX = "nostrpc-group-chat:";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export interface GroupInvitePayload {
  type: "group_invite";
  groupId: string;
  fileId: string;
  fileName: string;
  mimeType: string;
  ownerPubkey: string;
  groupKeyBase64: string; // 32-byte AES-256-GCM DocGroupKey
  keyEpoch?: number; // Increments on every key rotation (default 1)
  members: string[]; // All collaborator pubkeys (including owner)
  permission: "read" | "edit";
  createdAt: number;
  updatedAt: number;
}

export interface GroupDocItem extends GroupInvitePayload {
  eventId: string;
}

export interface GroupDocRevisionPayload {
  type: "group_doc_rev";
  groupId: string;
  revision: number;
  content: string;
  updatedBy: string;
  updatedAt: number;
}

export interface GroupDocRevision extends GroupDocRevisionPayload {
  eventId: string;
}

export interface GroupChatPayload {
  type: "group_chat";
  groupId: string;
  text: string;
  createdAt: number;
}

export interface GroupChatMessage {
  id: string;
  groupId: string;
  senderPubkey: string;
  text: string;
  createdAt: number;
}

interface GroupAesEnvelope {
  v: 1;
  enc: "group-aes-256-gcm";
  iv: string;
  ct: string;
}

export function generateGroupKeyBase64(): string {
  return bytesToBase64(generateAesKeyBytes());
}

async function encryptWithGroupKey(groupKeyBase64: string, payload: unknown): Promise<string> {
  const key = await importAesKey(groupKeyBase64);
  const { iv, ciphertext } = await encryptBytes(key, encoder.encode(JSON.stringify(payload)));
  const env: GroupAesEnvelope = {
    v: 1,
    enc: "group-aes-256-gcm",
    iv: bytesToBase64(iv),
    ct: bytesToBase64(ciphertext),
  };
  return JSON.stringify(env);
}

async function decryptWithGroupKey<T>(groupKeyBase64: string, content: string): Promise<T | null> {
  try {
    const env = JSON.parse(content) as GroupAesEnvelope;
    if (env.v !== 1 || env.enc !== "group-aes-256-gcm") return null;
    const key = await importAesKey(groupKeyBase64);
    const plainBytes = await decryptBytes(key, base64ToBytes(env.iv), base64ToBytes(env.ct));
    return JSON.parse(decoder.decode(plainBytes)) as T;
  } catch {
    return null;
  }
}

/**
 * Wraps a GroupInvitePayload (containing the shared DocGroupKey) via NIP-44 for
 * a specific member pubkey. Can be called once per member (including self for backup).
 */
export async function createGroupInviteEvent(
  signer: NostrSigner,
  payload: GroupInvitePayload,
  targetPubkey: string,
): Promise<VerifiedEvent> {
  const encrypted = await signer.nip44Encrypt(targetPubkey, JSON.stringify(payload));
  return signer.signEvent({
    kind: NOSTRPC_EVENT_KIND,
    created_at: Math.floor(payload.updatedAt / 1000),
    tags: [
      ["d", `nostrpc:group-invite:${payload.groupId}:${targetPubkey}`],
      ["t", GROUP_INVITE_TAG],
      ["p", targetPubkey],
    ],
    content: encrypted,
  });
}

/**
 * Unwraps a NIP-44 GroupInvitePayload addressed to `myPubkey` (or sent by `myPubkey`).
 */
export async function decodeGroupInviteEvent(
  signer: NostrSigner,
  myPubkey: string,
  event: VerifiedEvent,
): Promise<GroupDocItem | null> {
  if (event.kind !== NOSTRPC_EVENT_KIND) return null;

  let peerPubkey: string | undefined;
  if (event.pubkey === myPubkey) {
    // If we sent it to ourselves or to a member, p-tag holds targetPubkey
    peerPubkey = event.tags.find((t) => t[0] === "p" && t[1])?.[1] ?? myPubkey;
  } else {
    peerPubkey = event.pubkey;
  }

  try {
    const plain = await signer.nip44Decrypt(peerPubkey, event.content);
    const payload = JSON.parse(plain) as GroupInvitePayload;
    if (payload.type !== "group_invite") return null;
    return { ...payload, eventId: event.id };
  } catch {
    return null;
  }
}

/**
 * Encrypts a shared document revision with the shared DocGroupKey so all members
 * in the group can decrypt and edit the same document.
 */
export async function createGroupDocRevisionEvent(
  signer: NostrSigner,
  groupKeyBase64: string,
  payload: GroupDocRevisionPayload,
): Promise<VerifiedEvent> {
  const content = await encryptWithGroupKey(groupKeyBase64, payload);
  return signer.signEvent({
    kind: NOSTRPC_EVENT_KIND,
    created_at: Math.floor(payload.updatedAt / 1000),
    tags: [
      ["d", `nostrpc:group-doc:${payload.groupId}:${payload.revision}:${crypto.randomUUID().slice(0, 8)}`],
      ["t", `${GROUP_DOC_TAG_PREFIX}${payload.groupId}`],
    ],
    content,
  });
}

export async function decodeGroupDocRevisionEvent(
  groupKeyBase64: string,
  event: VerifiedEvent,
): Promise<GroupDocRevision | null> {
  if (event.kind !== NOSTRPC_EVENT_KIND) return null;
  const payload = await decryptWithGroupKey<GroupDocRevisionPayload>(
    groupKeyBase64,
    event.content,
  );
  if (!payload || payload.type !== "group_doc_rev") return null;
  return { ...payload, eventId: event.id };
}

/**
 * Encrypts a group chat message with the shared DocGroupKey so all collaborators
 * on the document share one encrypted chat room.
 */
export async function createGroupChatEvent(
  signer: NostrSigner,
  groupId: string,
  groupKeyBase64: string,
  text: string,
): Promise<VerifiedEvent> {
  const now = Date.now();
  const payload: GroupChatPayload = {
    type: "group_chat",
    groupId,
    text: text.trim(),
    createdAt: now,
  };
  const content = await encryptWithGroupKey(groupKeyBase64, payload);
  return signer.signEvent({
    kind: NOSTRPC_EVENT_KIND,
    created_at: Math.floor(now / 1000),
    tags: [
      ["d", `nostrpc:group-chat:${groupId}:${crypto.randomUUID()}`],
      ["t", `${GROUP_CHAT_TAG_PREFIX}${groupId}`],
    ],
    content,
  });
}

export async function decodeGroupChatEvent(
  groupKeyBase64: string,
  event: VerifiedEvent,
): Promise<GroupChatMessage | null> {
  if (event.kind !== NOSTRPC_EVENT_KIND) return null;
  const payload = await decryptWithGroupKey<GroupChatPayload>(
    groupKeyBase64,
    event.content,
  );
  if (!payload || payload.type !== "group_chat") return null;
  return {
    id: event.id,
    groupId: payload.groupId,
    senderPubkey: event.pubkey,
    text: payload.text,
    createdAt: payload.createdAt,
  };
}

/**
 * Safely combines a newer remote revision with unsaved local edits so neither
 * collaborator's work is ever overwritten.
 * - If local edits only appended text to `base`, appends just the new lines cleanly.
 * - Otherwise keeps `remote` intact and appends `local` below a clear divider.
 */
export function mergeGroupDocContent(
  base: string,
  remote: string,
  local: string,
  authorLabel = "Collaborator",
): string {
  const remoteClean = remote.trimEnd();
  const localClean = local.trim();

  if (!remoteClean) return local;
  if (!localClean || localClean === remoteClean.trim()) return remote;

  if (base && local.startsWith(base)) {
    const addedOnly = local.slice(base.length).trim();
    if (addedOnly) {
      return `${remoteClean}\n\n${addedOnly}`;
    }
  }

  const stamp = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${remoteClean}\n\n--- [Appended edits by ${authorLabel} · ${stamp}] ---\n${localClean}`;
}
