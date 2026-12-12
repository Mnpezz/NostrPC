import type { Filter, VerifiedEvent } from "nostr-tools";
import {
  RELAY_LIST_KIND,
  type OperationHandle,
  type RelayAckState,
  type RelayRecord,
  type SyncQueueItem,
} from "../../core/types";
import type { NostrPCDatabase } from "../../storage/database/db";
import type { RelayTransport } from "./transport";

const RETRY_BACKOFF_MS = [5_000, 15_000, 60_000, 300_000];

export interface FetchEventsResult {
  events: VerifiedEvent[];
  /** Maps event.id -> list of relay URLs that returned this event */
  presence: Map<string, string[]>;
  /** Maps relayUrl -> error message for relays that failed during fetch */
  errors: Map<string, string>;
}

export function normalizeRelayUrl(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  if (!trimmed.startsWith("wss://") && !trimmed.startsWith("ws://")) {
    throw new Error(`Invalid relay URL (must start with wss:// or ws://): ${url}`);
  }
  return trimmed;
}

/**
 * Parses a NIP-65 (Kind 10002) relay list event into RelayRecord entries.
 */
export function parseRelayListEvent(event: VerifiedEvent): RelayRecord[] {
  if (event.kind !== RELAY_LIST_KIND) {
    throw new Error(`Expected kind ${RELAY_LIST_KIND} relay list event, got ${event.kind}`);
  }
  const records: RelayRecord[] = [];
  for (const tag of event.tags) {
    if (tag[0] !== "r" || !tag[1]) continue;
    try {
      const url = normalizeRelayUrl(tag[1]);
      const marker = tag[2];
      records.push({
        url,
        pubkey: event.pubkey,
        enabled: true,
        read: !marker || marker === "read",
        write: !marker || marker === "write",
        status: "offline",
      });
    } catch {
      // Skip malformed relay tags
    }
  }
  return records;
}

/**
 * Equal Multi-Relay Sync Engine (Spec v0.3, Section 6.1).
 *
 * Every enabled relay participates equally. Outbound events are written to
 * IndexedDB `sync_queue` before network I/O and tracked via a per-relay ledger.
 */
export class RelaySyncEngine {
  constructor(
    private readonly db: NostrPCDatabase,
    private readonly transport: RelayTransport,
  ) {}

  async configureRelays(pubkey: string, relayUrls: string[]): Promise<RelayRecord[]> {
    const normalized = Array.from(new Set(relayUrls.map(normalizeRelayUrl)));
    const records: RelayRecord[] = normalized.map((url) => ({
      url,
      pubkey,
      enabled: true,
      read: true,
      write: true,
      status: "offline",
    }));
    await this.db.relays.bulkPut(records);
    return records;
  }

  async getWriteRelays(pubkey: string): Promise<RelayRecord[]> {
    const all = await this.db.relays.where("pubkey").equals(pubkey).toArray();
    return all.filter((r) => r.enabled && r.write);
  }

  async getReadRelays(pubkey: string): Promise<RelayRecord[]> {
    const all = await this.db.relays.where("pubkey").equals(pubkey).toArray();
    return all.filter((r) => r.enabled && r.read);
  }

  /**
   * Persists an outbound event to `sync_queue` and publishes concurrently
   * to all configured write relays, recording per-relay ack status.
   */
  async enqueueAndPublish(
    pubkey: string,
    event: VerifiedEvent,
  ): Promise<OperationHandle<SyncQueueItem>> {
    const relays = await this.getWriteRelays(pubkey);
    const now = Date.now();
    const opId = crypto.randomUUID();

    const relayLedger: SyncQueueItem["relayLedger"] = {};
    for (const relay of relays) {
      relayLedger[relay.url] = { state: "PENDING", updatedAt: now };
    }

    const item: SyncQueueItem = {
      opId,
      pubkey,
      eventId: event.id,
      eventJson: JSON.stringify(event),
      status: relays.length === 0 ? "queued" : "running",
      relayLedger,
      attempts: 0,
      nextRetryAt: now,
      createdAt: now,
      updatedAt: now,
    };

    // Invariant: persist to IndexedDB before network I/O
    await this.db.sync_queue.put(item);

    if (relays.length === 0) {
      return { opId, status: "queued", result: item };
    }

    const updated = await this.publishItemToPendingRelays(item, event);
    return {
      opId,
      status: updated.status,
      result: updated,
    };
  }

  /**
   * Retries all due queued/partial/failed sync operations, targeting only
   * relays that have not yet ACKED.
   */
  async processRetryQueue(
    pubkey: string,
    now = Date.now(),
    force = false,
  ): Promise<SyncQueueItem[]> {
    const candidates = await this.db.sync_queue
      .where("pubkey")
      .equals(pubkey)
      .toArray();

    const due = candidates.filter(
      (item) =>
        (item.status === "queued" || item.status === "partial" || item.status === "failed") &&
        (force || item.nextRetryAt <= now),
    );

    const results: SyncQueueItem[] = [];
    for (const item of due) {
      // If relays were added after item was queued offline, populate ledger
      if (Object.keys(item.relayLedger).length === 0) {
        const relays = await this.getWriteRelays(pubkey);
        for (const r of relays) {
          item.relayLedger[r.url] = { state: "PENDING", updatedAt: now };
        }
      }
      const event = JSON.parse(item.eventJson) as VerifiedEvent;
      const updated = await this.publishItemToPendingRelays(item, event);
      results.push(updated);
    }
    return results;
  }

  /**
   * Fetches events from all enabled read relays equally and deduplicates by event.id.
   */
  async fetchEvents(pubkey: string, filter: Filter): Promise<FetchEventsResult> {
    const relays = await this.getReadRelays(pubkey);
    const byId = new Map<string, VerifiedEvent>();
    const presence = new Map<string, string[]>();
    const errors = new Map<string, string>();
    const now = Date.now();

    await Promise.all(
      relays.map(async (relay) => {
        try {
          const events = await this.transport.queryRelay(relay.url, filter);
          await this.db.relays.update(relay.url, {
            status: "connected",
            lastSeenAt: now,
            lastError: undefined,
          });
          for (const ev of events) {
            if (!byId.has(ev.id)) {
              byId.set(ev.id, ev);
            }
            const list = presence.get(ev.id) ?? [];
            if (!list.includes(relay.url)) {
              list.push(relay.url);
              presence.set(ev.id, list);
            }
          }
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          errors.set(relay.url, message);
          await this.db.relays.update(relay.url, {
            status: message.toLowerCase().includes("timed out") ? "delayed" : "offline",
            lastError: message,
          });
        }
      }),
    );

    return {
      events: Array.from(byId.values()),
      presence,
      errors,
    };
  }

  /**
   * Verifies whether a specific event ID is still returned by each given relay.
   * Used by the Shadow Files deletion monitor.
   */
  async checkEventPresence(
    relayUrls: string[],
    eventId: string,
  ): Promise<Record<string, "CONFIRMED_ABSENT" | "STILL_AVAILABLE" | "UNREACHABLE">> {
    const result: Record<string, "CONFIRMED_ABSENT" | "STILL_AVAILABLE" | "UNREACHABLE"> = {};

    await Promise.all(
      relayUrls.map(async (url) => {
        try {
          const events = await this.transport.queryRelay(url, { ids: [eventId], limit: 1 });
          result[url] = events.some((e) => e.id === eventId)
            ? "STILL_AVAILABLE"
            : "CONFIRMED_ABSENT";
        } catch {
          result[url] = "UNREACHABLE";
        }
      }),
    );

    return result;
  }

  private async publishItemToPendingRelays(
    item: SyncQueueItem,
    event: VerifiedEvent,
  ): Promise<SyncQueueItem> {
    const pendingUrls = Object.entries(item.relayLedger)
      .filter(([, entry]) => entry.state !== "ACKED")
      .map(([url]) => url);

    const now = Date.now();
    await Promise.all(
      pendingUrls.map(async (url) => {
        const res = await this.transport.publish(url, event);
        const state: RelayAckState = res.ok
          ? "ACKED"
          : res.timedOut
            ? "TIMEOUT"
            : res.message?.toLowerCase().includes("reject") ||
                res.message?.toLowerCase().includes("blocked")
              ? "REJECTED"
              : "OFFLINE";

        item.relayLedger[url] = {
          state,
          message: res.message,
          updatedAt: Date.now(),
        };

        await this.db.relays.update(url, {
          status: res.ok ? "connected" : res.timedOut ? "delayed" : "offline",
          lastSeenAt: res.ok ? Date.now() : undefined,
          lastError: res.ok ? undefined : res.message,
        });
      }),
    );

    const states = Object.values(item.relayLedger).map((e) => e.state);
    const ackedCount = states.filter((s) => s === "ACKED").length;

    item.attempts += 1;
    item.updatedAt = Date.now();

    if (states.length > 0 && ackedCount === states.length) {
      item.status = "completed";
      item.nextRetryAt = 0;
    } else if (ackedCount > 0) {
      item.status = "partial";
      item.nextRetryAt = now + this.computeBackoffMs(item.attempts);
    } else {
      item.status = "failed";
      item.nextRetryAt = now + this.computeBackoffMs(item.attempts);
    }

    await this.db.sync_queue.put(item);
    return item;
  }

  private computeBackoffMs(attempts: number): number {
    const idx = Math.min(Math.max(attempts - 1, 0), RETRY_BACKOFF_MS.length - 1);
    return RETRY_BACKOFF_MS[idx];
  }
}
