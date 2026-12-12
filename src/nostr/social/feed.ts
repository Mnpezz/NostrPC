import type { VerifiedEvent } from "nostr-tools";
import type { BlobDescriptor } from "../../blossom/client";

export const KIND_TEXT_NOTE = 1 as const;
export const KIND_CONTACTS = 3 as const;
export const KIND_REPOST = 6 as const; // NIP-18
export const KIND_GENERIC_REPOST = 16 as const; // NIP-18
export const KIND_PICTURE = 20 as const; // NIP-68
export const KIND_VIDEO_HORIZONTAL = 21 as const; // NIP-71
export const KIND_VIDEO_VERTICAL = 22 as const; // NIP-71
export const KIND_FILE_METADATA = 1063 as const; // NIP-94
export const KIND_LONG_FORM = 30023 as const; // NIP-23

export function parseLegacyKind3Relays(event: VerifiedEvent): string[] {
  if (event.kind !== KIND_CONTACTS || !event.content) return [];
  try {
    const parsed = JSON.parse(event.content) as Record<string, unknown>;
    return Object.keys(parsed).filter(
      (u) => u.startsWith("wss://") || u.startsWith("ws://"),
    );
  } catch {
    return [];
  }
}

export interface NostrNoteItem {
  id: string;
  pubkey: string;
  kind: 1 | 30023;
  filename: string;
  title?: string;
  content: string;
  size: number;
  createdAt: number; // ms
  relays: string[];
  mediaUrls: string[];
  isReply: boolean;
  replyToEventId?: string;
}

export interface NostrRepostItem {
  id: string;
  pubkey: string;
  kind: 6 | 16;
  filename: string;
  targetEventId?: string;
  targetAuthorPubkey?: string;
  contentPreview: string;
  rawContent: string;
  createdAt: number; // ms
  relays: string[];
}

export type MediaKind = "image" | "video" | "audio" | "other";

export interface NostrMediaItem {
  id: string;
  filename: string;
  url: string;
  mediaKind: MediaKind;
  mimeType?: string;
  sha256?: string;
  size?: number;
  caption?: string;
  source: "kind1" | "nip94" | "blossom";
  createdAt: number; // ms
}

export function noteToFilename(
  content: string,
  createdAtSec: number,
  kind: 1 | 30023,
  id: string,
  title?: string,
): string {
  const dateStr = new Date(createdAtSec * 1000).toISOString().slice(0, 10);
  const rawBase = (title || content.split(/\r?\n/)[0] || `note-${id.slice(0, 6)}`)
    .replace(/https?:\/\/\S+/gi, "")
    .trim()
    .slice(0, 36)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const slug = rawBase || `note-${id.slice(0, 6)}`;
  const ext = kind === 30023 ? "md" : "txt";
  return `${dateStr}_${slug}.${ext}`;
}

export function mediaToFilename(url: string, sha256?: string): string {
  try {
    const pathname = new URL(url).pathname;
    const last = pathname.split("/").filter(Boolean).pop();
    if (last && last.includes(".") && last.length <= 48) {
      return decodeURIComponent(last);
    }
  } catch {
    // ignore invalid URL
  }
  return sha256 ? `${sha256.slice(0, 12)}.bin` : "media-file";
}

const IMAGE_EXT = /\.(?:png|jpe?g|gif|webp|avif|svg)(?:\?[^\s"'<>)]*)?$/i;
const VIDEO_EXT = /\.(?:mp4|webm|mov|m4v|ogv)(?:\?[^\s"'<>)]*)?$/i;
const AUDIO_EXT = /\.(?:mp3|wav|ogg|m4a|flac|aac)(?:\?[^\s"'<>)]*)?$/i;
const URL_REGEX = /https?:\/\/[^\s"'<>()]+/gi;

export function classifyMediaUrl(url: string, mimeType?: string): MediaKind {
  if (mimeType) {
    if (mimeType.startsWith("image/")) return "image";
    if (mimeType.startsWith("video/")) return "video";
    if (mimeType.startsWith("audio/")) return "audio";
  }
  if (IMAGE_EXT.test(url)) return "image";
  if (VIDEO_EXT.test(url)) return "video";
  if (AUDIO_EXT.test(url)) return "audio";
  return "other";
}

function cleanUrl(raw: string): string {
  return raw.replace(/[.,;:!?)]+$/, "");
}

/**
 * Extracts NostrNoteItem records from Kind 1 and Kind 30023 events.
 */
export function extractNotesFromEvents(
  events: VerifiedEvent[],
  presence: Map<string, string[]>,
): NostrNoteItem[] {
  const notes: NostrNoteItem[] = [];
  const encoder = new TextEncoder();

  for (const ev of events) {
    if (ev.kind !== KIND_TEXT_NOTE && ev.kind !== KIND_LONG_FORM) continue;
    const titleTag = ev.tags.find((t) => t[0] === "title" && t[1])?.[1];
    const urls = extractMediaUrlsFromEvent(ev).map((m) => m.url);
    const kind = ev.kind as 1 | 30023;

    // NIP-10 reply detection: an "e" tag not explicitly marked as "mention"
    const replyTag =
      kind === KIND_TEXT_NOTE
        ? ev.tags.find((t) => t[0] === "e" && t[1] && t[3] === "reply") ??
          ev.tags.find((t) => t[0] === "e" && t[1] && t[3] !== "mention")
        : undefined;

    notes.push({
      id: ev.id,
      pubkey: ev.pubkey,
      kind,
      filename: noteToFilename(ev.content, ev.created_at, kind, ev.id, titleTag),
      title: titleTag,
      content: ev.content,
      size: encoder.encode(ev.content).byteLength,
      createdAt: ev.created_at * 1000,
      relays: presence.get(ev.id) ?? [],
      mediaUrls: urls,
      isReply: Boolean(replyTag),
      replyToEventId: replyTag?.[1],
    });
  }

  return notes.sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * Extracts NostrRepostItem records from Kind 6 and Kind 16 (NIP-18) repost events.
 */
export function extractRepostsFromEvents(
  events: VerifiedEvent[],
  presence: Map<string, string[]>,
): NostrRepostItem[] {
  const reposts: NostrRepostItem[] = [];

  for (const ev of events) {
    if (ev.kind !== KIND_REPOST && ev.kind !== KIND_GENERIC_REPOST) continue;
    const targetEventId = ev.tags.find((t) => t[0] === "e" && t[1])?.[1];
    const targetAuthorPubkey = ev.tags.find((t) => t[0] === "p" && t[1])?.[1];

    let innerContent = "";
    if (ev.content.trim().startsWith("{")) {
      try {
        const parsed = JSON.parse(ev.content) as { content?: string };
        if (typeof parsed.content === "string") {
          innerContent = parsed.content;
        }
      } catch {
        // Ignore malformed embedded JSON
      }
    }

    const dateStr = new Date(ev.created_at * 1000).toISOString().slice(0, 10);
    const slugBase = (innerContent || `repost-${(targetEventId ?? ev.id).slice(0, 8)}`)
      .replace(/https?:\/\/\S+/gi, "")
      .trim()
      .slice(0, 32)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "");
    const filename = `${dateStr}_repost-${slugBase || ev.id.slice(0, 8)}.txt`;

    reposts.push({
      id: ev.id,
      pubkey: ev.pubkey,
      kind: ev.kind as 6 | 16,
      filename,
      targetEventId,
      targetAuthorPubkey,
      contentPreview:
        innerContent.replace(/\s+/g, " ").slice(0, 100) ||
        (targetEventId ? `Reposted event ${targetEventId.slice(0, 14)}…` : "Repost"),
      rawContent: innerContent || ev.content || `Repost of ${targetEventId ?? ev.id}`,
      createdAt: ev.created_at * 1000,
      relays: presence.get(ev.id) ?? [],
    });
  }

  return reposts.sort((a, b) => b.createdAt - a.createdAt);
}

function extractMediaUrlsFromEvent(
  ev: VerifiedEvent,
): Array<{ url: string; mimeType?: string; sha256?: string }> {
  const found = new Map<string, { url: string; mimeType?: string; sha256?: string }>();

  // 1. NIP-92 imeta tags
  for (const tag of ev.tags) {
    if (tag[0] !== "imeta") continue;
    let url: string | undefined;
    let mimeType: string | undefined;
    let sha256: string | undefined;
    for (const part of tag.slice(1)) {
      if (part.startsWith("url ")) url = cleanUrl(part.slice(4).trim());
      else if (part.startsWith("m ")) mimeType = part.slice(2).trim();
      else if (part.startsWith("x ")) sha256 = part.slice(2).trim();
    }
    if (url && !found.has(url)) {
      found.set(url, { url, mimeType, sha256 });
    }
  }

  // 2. Direct media URLs in note text
  const matches = ev.content.match(URL_REGEX) ?? [];
  for (const raw of matches) {
    const url = cleanUrl(raw);
    const kind = classifyMediaUrl(url);
    if (kind !== "other" && !found.has(url)) {
      found.set(url, { url });
    }
  }

  return Array.from(found.values());
}

/**
 * Extracts deduplicated media gallery items from Kind 1 notes, NIP-94 Kind 1063 events,
 * and BUD-02 Blossom server blob listings.
 */
export function extractMediaItems(
  events: VerifiedEvent[],
  blossomDescriptors: BlobDescriptor[] = [],
): NostrMediaItem[] {
  const byUrl = new Map<string, NostrMediaItem>();

  // 1. NIP-94 Kind 1063 file metadata events
  for (const ev of events) {
    if (ev.kind !== KIND_FILE_METADATA) continue;
    const url = ev.tags.find((t) => t[0] === "url" && t[1])?.[1];
    if (!url) continue;
    const mimeType = ev.tags.find((t) => t[0] === "m" && t[1])?.[1];
    const sha256 = ev.tags.find((t) => t[0] === "x" && t[1])?.[1];
    const sizeStr = ev.tags.find((t) => t[0] === "size" && t[1])?.[1];
    const cleaned = cleanUrl(url);

    byUrl.set(cleaned, {
      id: ev.id,
      filename: mediaToFilename(cleaned, sha256),
      url: cleaned,
      mediaKind: classifyMediaUrl(cleaned, mimeType),
      mimeType,
      sha256,
      size: sizeStr ? Number(sizeStr) : undefined,
      caption: ev.content || undefined,
      source: "nip94",
      createdAt: ev.created_at * 1000,
    });
  }

  // 2. Media embedded in Kind 1, Kind 30023, NIP-68 (Kind 20), and NIP-71 (Kind 21/22)
  for (const ev of events) {
    if (
      ev.kind !== KIND_TEXT_NOTE &&
      ev.kind !== KIND_LONG_FORM &&
      ev.kind !== KIND_PICTURE &&
      ev.kind !== KIND_VIDEO_HORIZONTAL &&
      ev.kind !== KIND_VIDEO_VERTICAL
    ) {
      continue;
    }
    for (const m of extractMediaUrlsFromEvent(ev)) {
      if (byUrl.has(m.url)) continue;
      byUrl.set(m.url, {
        id: `${ev.id}:${m.url}`,
        filename: mediaToFilename(m.url, m.sha256),
        url: m.url,
        mediaKind: classifyMediaUrl(m.url, m.mimeType),
        mimeType: m.mimeType,
        sha256: m.sha256,
        caption: ev.content.slice(0, 140),
        source: ev.kind === KIND_TEXT_NOTE ? "kind1" : "nip94",
        createdAt: ev.created_at * 1000,
      });
    }
  }

  // 3. Blossom BUD-02 listed blobs
  for (const desc of blossomDescriptors) {
    if (!desc.url || byUrl.has(desc.url)) continue;
    byUrl.set(desc.url, {
      id: `blossom:${desc.sha256}`,
      filename: mediaToFilename(desc.url, desc.sha256),
      url: desc.url,
      mediaKind: classifyMediaUrl(desc.url, desc.type),
      mimeType: desc.type,
      sha256: desc.sha256,
      size: desc.size,
      source: "blossom",
      createdAt: (desc.uploaded ?? 0) * 1000,
    });
  }

  return Array.from(byUrl.values()).sort((a, b) => b.createdAt - a.createdAt);
}
