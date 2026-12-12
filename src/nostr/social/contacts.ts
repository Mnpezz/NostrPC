import { nip19, type VerifiedEvent } from "nostr-tools";
import type { BlobDescriptor, BlossomClient } from "../../blossom/client";
import type { RelayTransport } from "../relays/transport";
import {
  decodeNostrPCEvent,
} from "../../core/filesystem/events";
import {
  NOSTRPC_EVENT_KIND,
  type FilePayload,
  type FolderPayload,
  type VersionPayload,
} from "../../core/types";
import {
  extractMediaItems,
  extractNotesFromEvents,
  KIND_CONTACTS,
  KIND_FILE_METADATA,
  KIND_LONG_FORM,
  KIND_PICTURE,
  KIND_TEXT_NOTE,
  KIND_VIDEO_HORIZONTAL,
  KIND_VIDEO_VERTICAL,
  type NostrMediaItem,
  type NostrNoteItem,
} from "./feed";

export const KIND_METADATA = 0 as const;

export interface ContactProfile {
  pubkey: string;
  name?: string;
  displayName?: string;
  picture?: string;
  nip05?: string;
  about?: string;
}

export interface PublicPCData {
  pubkey: string;
  profile: ContactProfile;
  folders: FolderPayload[];
  files: FilePayload[];
  versions: Map<string, VersionPayload>;
  notes: NostrNoteItem[];
  media: NostrMediaItem[];
}

/**
 * Resolves either a 64-char hex pubkey or a bech32 `npub1...` / `nprofile1...` string
 * into a 64-char lowercase hex pubkey.
 */
export function resolvePubkeyInput(input: string): string {
  const trimmed = input.trim();
  if (/^[0-9a-f]{64}$/i.test(trimmed)) {
    return trimmed.toLowerCase();
  }
  if (trimmed.startsWith("npub1") || trimmed.startsWith("nprofile1")) {
    const decoded = nip19.decode(trimmed);
    if (decoded.type === "npub") {
      return decoded.data;
    }
    if (decoded.type === "nprofile") {
      return decoded.data.pubkey;
    }
  }
  throw new Error("Invalid Nostr public key (expected npub1... or 64-char hex pubkey)");
}

export function formatShortPubkey(pubkey: string): string {
  try {
    const npub = nip19.npubEncode(pubkey);
    return `${npub.slice(0, 12)}…${npub.slice(-6)}`;
  } catch {
    return `${pubkey.slice(0, 8)}…${pubkey.slice(-4)}`;
  }
}

export function parseProfileEvent(event: VerifiedEvent): ContactProfile {
  try {
    const data = JSON.parse(event.content) as Record<string, unknown>;
    return {
      pubkey: event.pubkey,
      name: typeof data.name === "string" ? data.name : undefined,
      displayName:
        typeof data.display_name === "string"
          ? data.display_name
          : typeof data.displayName === "string"
            ? data.displayName
            : undefined,
      picture: typeof data.picture === "string" ? data.picture : undefined,
      nip05: typeof data.nip05 === "string" ? data.nip05 : undefined,
      about: typeof data.about === "string" ? data.about : undefined,
    };
  } catch {
    return { pubkey: event.pubkey };
  }
}

export function getProfileLabel(profile: ContactProfile): string {
  return (
    profile.displayName?.trim() ||
    profile.name?.trim() ||
    profile.nip05?.trim() ||
    formatShortPubkey(profile.pubkey)
  );
}

/**
 * Fetches the user's Kind 3 follows and resolves their Kind 0 profile metadata.
 */
export async function fetchContactsAndProfiles(
  myPubkey: string,
  transport: RelayTransport,
  relayUrls: string[],
): Promise<ContactProfile[]> {
  const discoveryRelays = Array.from(
    new Set([
      ...relayUrls,
      "wss://purplepag.es",
      "wss://relay.damus.io",
      "wss://nos.lol",
      "wss://relay.primal.net",
    ]),
  );

  // 1. Fetch latest Kind 3 contact list
  const contactEvents: VerifiedEvent[] = [];
  await Promise.all(
    discoveryRelays.map(async (url) => {
      try {
        const evs = await transport.queryRelay(
          url,
          { authors: [myPubkey], kinds: [KIND_CONTACTS], limit: 3 },
          5000,
        );
        contactEvents.push(...evs);
      } catch {
        // Relay unreachable
      }
    }),
  );

  const latestContactList = contactEvents.sort((a, b) => b.created_at - a.created_at)[0];
  if (!latestContactList) return [];

  const followedPubkeys = Array.from(
    new Set(
      latestContactList.tags
        .filter((t) => t[0] === "p" && t[1] && /^[0-9a-f]{64}$/i.test(t[1]))
        .map((t) => t[1].toLowerCase()),
    ),
  ).slice(0, 150);

  if (followedPubkeys.length === 0) return [];

  // 2. Fetch Kind 0 metadata for followed pubkeys
  const profileByPubkey = new Map<string, { createdAt: number; profile: ContactProfile }>();
  const metadataRelays = discoveryRelays.slice(0, 5);

  await Promise.all(
    metadataRelays.map(async (url) => {
      try {
        const evs = await transport.queryRelay(
          url,
          { authors: followedPubkeys, kinds: [KIND_METADATA], limit: followedPubkeys.length },
          6000,
        );
        for (const ev of evs) {
          const prev = profileByPubkey.get(ev.pubkey);
          if (!prev || ev.created_at > prev.createdAt) {
            profileByPubkey.set(ev.pubkey, {
              createdAt: ev.created_at,
              profile: parseProfileEvent(ev),
            });
          }
        }
      } catch {
        // Relay unreachable
      }
    }),
  );

  return followedPubkeys
    .map((pk) => profileByPubkey.get(pk)?.profile ?? { pubkey: pk })
    .sort((a, b) => getProfileLabel(a).localeCompare(getProfileLabel(b)));
}

/**
 * Fetches another user's Public PC: their Kind 0 profile, public Kind 30078 NostrPC
 * folders/files/versions, public Kind 1/30023 notes, and public media.
 */
export async function fetchPublicPC(
  targetPubkey: string,
  transport: RelayTransport,
  relayUrls: string[],
  blossomClient?: BlossomClient,
  blossomServers: string[] = [],
): Promise<PublicPCData> {
  const queryRelays = Array.from(
    new Set([
      ...relayUrls,
      "wss://relay.damus.io",
      "wss://nos.lol",
      "wss://relay.primal.net",
      "wss://relay.snort.social",
    ]),
  );

  const byId = new Map<string, VerifiedEvent>();
  const presence = new Map<string, string[]>();

  await Promise.all(
    queryRelays.map(async (url) => {
      try {
        const [profileAndNotes, driveAndMedia] = await Promise.all([
          transport.queryRelay(
            url,
            {
              authors: [targetPubkey],
              kinds: [KIND_METADATA, KIND_TEXT_NOTE],
              limit: 100,
            },
            7000,
          ),
          transport
            .queryRelay(
              url,
              {
                authors: [targetPubkey],
                kinds: [
                  NOSTRPC_EVENT_KIND,
                  KIND_LONG_FORM,
                  KIND_FILE_METADATA,
                  KIND_PICTURE,
                  KIND_VIDEO_HORIZONTAL,
                  KIND_VIDEO_VERTICAL,
                ],
                limit: 150,
              },
              6000,
            )
            .catch(() => []),
        ]);

        for (const ev of [...profileAndNotes, ...driveAndMedia]) {
          if (!byId.has(ev.id)) byId.set(ev.id, ev);
          const list = presence.get(ev.id) ?? [];
          if (!list.includes(url)) {
            list.push(url);
            presence.set(ev.id, list);
          }
        }
      } catch {
        // Relay unreachable
      }
    }),
  );

  const allEvents = Array.from(byId.values());

  // Profile
  const profileEvent = allEvents
    .filter((e) => e.kind === KIND_METADATA)
    .sort((a, b) => b.created_at - a.created_at)[0];
  const profile: ContactProfile = profileEvent
    ? parseProfileEvent(profileEvent)
    : { pubkey: targetPubkey };

  // Public NostrPC Drive records (fmk = null -> only plaintext public records decode)
  const foldersMap = new Map<string, FolderPayload>();
  const filesMap = new Map<string, FilePayload>();
  const versions = new Map<string, VersionPayload>();

  for (const ev of allEvents) {
    if (ev.kind !== NOSTRPC_EVENT_KIND) continue;
    try {
      const decoded = await decodeNostrPCEvent(ev, null);
      if (!decoded) continue;
      if (decoded.kind === "folder" && decoded.payload.status === "active") {
        const prev = foldersMap.get(decoded.payload.id);
        if (!prev || decoded.payload.updatedAt > prev.updatedAt) {
          foldersMap.set(decoded.payload.id, decoded.payload);
        }
      } else if (decoded.kind === "file" && decoded.payload.status === "active") {
        const prev = filesMap.get(decoded.payload.id);
        if (!prev || decoded.payload.updatedAt > prev.updatedAt) {
          filesMap.set(decoded.payload.id, decoded.payload);
        }
      } else if (decoded.kind === "version") {
        versions.set(decoded.payload.id, decoded.payload);
      }
    } catch {
      // Encrypted private records cannot be decoded with fmk=null — expected!
    }
  }

  // Optional Blossom /list/<targetPubkey>
  const blossomDescriptors: BlobDescriptor[] = [];
  if (blossomClient && blossomServers.length > 0) {
    await Promise.all(
      blossomServers.slice(0, 3).map(async (s) => {
        try {
          const list = await blossomClient.listBlobs(s, targetPubkey);
          blossomDescriptors.push(...list);
        } catch {
          // ignore
        }
      }),
    );
  }

  return {
    pubkey: targetPubkey,
    profile,
    folders: Array.from(foldersMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
    files: Array.from(filesMap.values()).sort((a, b) => a.name.localeCompare(b.name)),
    versions,
    notes: extractNotesFromEvents(allEvents, presence),
    media: extractMediaItems(allEvents, blossomDescriptors),
  };
}
