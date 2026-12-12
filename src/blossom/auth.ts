import type { VerifiedEvent } from "nostr-tools";
import {
  BLOSSOM_AUTH_KIND,
  BLOSSOM_SERVER_LIST_KIND,
} from "../core/types";
import { bytesToBase64 } from "../core/crypto";
import type { NostrSigner } from "../nostr/signer";

export type BlossomAuthVerb = "upload" | "delete" | "list" | "get";

export function normalizeBlossomUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (!trimmed.startsWith("https://") && !trimmed.startsWith("http://")) {
    throw new Error(`Invalid Blossom server URL (must start with https:// or http://): ${url}`);
  }
  return trimmed;
}

/**
 * Creates a BUD-02 `Authorization: Nostr <base64-event>` header using a Kind 24242 event.
 */
export async function createBlossomAuthHeader(
  signer: NostrSigner,
  verb: BlossomAuthVerb,
  options?: { sha256?: string; expirationSeconds?: number; content?: string },
): Promise<{ header: string; event: VerifiedEvent }> {
  const nowSec = Math.floor(Date.now() / 1000);
  const expiration = nowSec + (options?.expirationSeconds ?? 300);

  const tags: string[][] = [
    ["t", verb],
    ["expiration", String(expiration)],
  ];
  if (options?.sha256) {
    tags.push(["x", options.sha256]);
  }

  const event = await signer.signEvent({
    kind: BLOSSOM_AUTH_KIND,
    created_at: nowSec,
    tags,
    content: options?.content ?? `NostrPC Blossom ${verb}`,
  });

  const encoded = bytesToBase64(new TextEncoder().encode(JSON.stringify(event)));
  return {
    header: `Nostr ${encoded}`,
    event,
  };
}

/**
 * Parses a BUD-03 (Kind 10063) user Blossom server list event.
 */
export function parseBlossomServerListEvent(event: VerifiedEvent): string[] {
  if (event.kind !== BLOSSOM_SERVER_LIST_KIND) {
    throw new Error(
      `Expected kind ${BLOSSOM_SERVER_LIST_KIND} Blossom server list event, got ${event.kind}`,
    );
  }
  const urls: string[] = [];
  for (const tag of event.tags) {
    if (tag[0] !== "server" || !tag[1]) continue;
    try {
      const normalized = normalizeBlossomUrl(tag[1]);
      if (!urls.includes(normalized)) {
        urls.push(normalized);
      }
    } catch {
      // Ignore malformed server tags
    }
  }
  return urls;
}

/**
 * Creates a signed BUD-03 (Kind 10063) Blossom server list event.
 */
export async function createBlossomServerListEvent(
  signer: NostrSigner,
  serverUrls: string[],
): Promise<VerifiedEvent> {
  const unique = Array.from(new Set(serverUrls.map(normalizeBlossomUrl)));
  return signer.signEvent({
    kind: BLOSSOM_SERVER_LIST_KIND,
    created_at: Math.floor(Date.now() / 1000),
    tags: unique.map((url) => ["server", url]),
    content: "",
  });
}
