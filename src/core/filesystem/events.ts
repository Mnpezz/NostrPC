import type { VerifiedEvent } from "nostr-tools";
import {
  fileDTag,
  folderDTag,
  NOSTR_DELETION_KIND,
  NOSTRPC_EVENT_KIND,
  NOSTRPC_TAG_PREFIX,
  VAULT_D_TAG,
  versionDTag,
  type FilePayload,
  type FolderPayload,
  type VersionPayload,
  type Visibility,
} from "../types";
import {
  decryptContentEnvelope,
  encodePublicEnvelope,
  encryptJsonWithFmk,
} from "../crypto";
import type { NostrSigner } from "../../nostr/signer";

export type DecodedNostrPCRecord =
  | { kind: "folder"; payload: FolderPayload; event: VerifiedEvent }
  | { kind: "file"; payload: FilePayload; event: VerifiedEvent }
  | { kind: "version"; payload: VersionPayload; event: VerifiedEvent };

async function encodePayload(
  payload: FolderPayload | FilePayload | VersionPayload,
  visibility: Visibility,
  fmk: CryptoKey,
): Promise<string> {
  if (visibility === "public") {
    return encodePublicEnvelope(payload);
  }
  const encrypted = await encryptJsonWithFmk(fmk, payload);
  return JSON.stringify(encrypted);
}

export async function signFolderEvent(
  signer: NostrSigner,
  fmk: CryptoKey,
  payload: FolderPayload,
): Promise<VerifiedEvent> {
  const content = await encodePayload(payload, payload.visibility, fmk);
  return signer.signEvent({
    kind: NOSTRPC_EVENT_KIND,
    created_at: Math.floor(payload.updatedAt / 1000),
    tags: [
      ["d", folderDTag(payload.id)],
      ["t", NOSTRPC_TAG_PREFIX],
    ],
    content,
  });
}

export async function signFileEvent(
  signer: NostrSigner,
  fmk: CryptoKey,
  payload: FilePayload,
): Promise<VerifiedEvent> {
  const content = await encodePayload(payload, payload.visibility, fmk);
  return signer.signEvent({
    kind: NOSTRPC_EVENT_KIND,
    created_at: Math.floor(payload.updatedAt / 1000),
    tags: [
      ["d", fileDTag(payload.id)],
      ["t", NOSTRPC_TAG_PREFIX],
    ],
    content,
  });
}

export async function signVersionEvent(
  signer: NostrSigner,
  fmk: CryptoKey,
  payload: VersionPayload,
  visibility: Visibility,
): Promise<VerifiedEvent> {
  const content = await encodePayload(payload, visibility, fmk);
  return signer.signEvent({
    kind: NOSTRPC_EVENT_KIND,
    created_at: Math.floor(payload.createdAt / 1000),
    tags: [
      ["d", versionDTag(payload.id)],
      ["t", NOSTRPC_TAG_PREFIX],
    ],
    content,
  });
}

export async function signDeletionEvent(
  signer: NostrSigner,
  eventIds: string[],
  coordinates: string[],
  reason = "NostrPC permanent deletion",
): Promise<VerifiedEvent> {
  const tags: string[][] = [];
  for (const id of eventIds) {
    tags.push(["e", id]);
  }
  for (const coord of coordinates) {
    tags.push(["a", coord]);
  }
  tags.push(["k", String(NOSTRPC_EVENT_KIND)]);

  return signer.signEvent({
    kind: NOSTR_DELETION_KIND,
    created_at: Math.floor(Date.now() / 1000),
    tags,
    content: reason,
  });
}

export function getDTag(event: VerifiedEvent): string | null {
  const tag = event.tags.find((t) => t[0] === "d" && typeof t[1] === "string");
  return tag ? tag[1] : null;
}

/**
 * Decodes a NostrPC Kind 30078 event (folder, file, or version).
 * Returns null for non-filesystem events (such as vault or unrelated NIP-78 data).
 */
export async function decodeNostrPCEvent(
  event: VerifiedEvent,
  fmk: CryptoKey | null,
): Promise<DecodedNostrPCRecord | null> {
  if (event.kind !== NOSTRPC_EVENT_KIND) return null;
  const d = getDTag(event);
  if (!d || d === VAULT_D_TAG) return null;

  if (d.startsWith(`${NOSTRPC_TAG_PREFIX}:folder:`)) {
    const payload = await decryptContentEnvelope<FolderPayload>(event.content, fmk);
    if (payload.type === "folder") {
      return { kind: "folder", payload, event };
    }
  } else if (d.startsWith(`${NOSTRPC_TAG_PREFIX}:file:`)) {
    const payload = await decryptContentEnvelope<FilePayload>(event.content, fmk);
    if (payload.type === "file") {
      return { kind: "file", payload, event };
    }
  } else if (d.startsWith(`${NOSTRPC_TAG_PREFIX}:version:`)) {
    const payload = await decryptContentEnvelope<VersionPayload>(event.content, fmk);
    if (payload.type === "version") {
      return { kind: "version", payload, event };
    }
  }

  return null;
}
