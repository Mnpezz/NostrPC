import "fake-indexeddb/auto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Filter, VerifiedEvent } from "nostr-tools";
import { createDatabase, type NostrPCDatabase } from "../../storage/database/db";
import { LocalKeySigner } from "../../nostr/signer";
import {
  parseRelayListEvent,
  RelaySyncEngine,
  type RelayPublishResult,
  type RelayTransport,
} from "../../nostr/relays";
import { RELAY_LIST_KIND } from "../types";

class MockRelayTransport implements RelayTransport {
  readonly stored = new Map<string, Map<string, VerifiedEvent>>();
  readonly offline = new Set<string>();
  readonly publishCalls: Array<{ relayUrl: string; eventId: string }> = [];

  async publish(relayUrl: string, event: VerifiedEvent): Promise<RelayPublishResult> {
    this.publishCalls.push({ relayUrl, eventId: event.id });
    if (this.offline.has(relayUrl)) {
      return { ok: false, message: "connection refused" };
    }
    const bucket = this.stored.get(relayUrl) ?? new Map<string, VerifiedEvent>();
    bucket.set(event.id, event);
    this.stored.set(relayUrl, bucket);
    return { ok: true, message: "ok" };
  }

  async queryRelay(relayUrl: string, filter: Filter): Promise<VerifiedEvent[]> {
    if (this.offline.has(relayUrl)) {
      throw new Error("relay offline");
    }
    const bucket = this.stored.get(relayUrl);
    if (!bucket) return [];
    const all = Array.from(bucket.values());
    return all.filter((ev) => {
      if (filter.ids && !filter.ids.includes(ev.id)) return false;
      if (filter.authors && !filter.authors.includes(ev.pubkey)) return false;
      if (filter.kinds && !filter.kinds.includes(ev.kind)) return false;
      return true;
    });
  }

  close(): void {}
}

describe("Equal Multi-Relay Sync Engine", () => {
  let db: NostrPCDatabase;
  let transport: MockRelayTransport;
  let engine: RelaySyncEngine;
  let signer: LocalKeySigner;
  let pubkey: string;

  const relays = [
    "wss://relay-a.example.com",
    "wss://relay-b.example.com",
    "wss://relay-c.example.com",
  ];

  beforeEach(async () => {
    db = createDatabase(`nostrpc_sync_test_${crypto.randomUUID()}`);
    transport = new MockRelayTransport();
    engine = new RelaySyncEngine(db, transport);
    signer = new LocalKeySigner();
    pubkey = await signer.getPublicKey();
    await engine.configureRelays(pubkey, relays);
  });

  afterEach(async () => {
    await db.delete();
  });

  it("tracks partial relay sync and retries only unacked relays", async () => {
    transport.offline.add("wss://relay-c.example.com");

    const event = await signer.signEvent({
      kind: 30078,
      created_at: Math.floor(Date.now() / 1000),
      tags: [["d", "nostrpc:folder:test"]],
      content: "{}",
    });

    const handle = await engine.enqueueAndPublish(pubkey, event);
    expect(handle.status).toBe("partial");
    expect(handle.result?.relayLedger["wss://relay-a.example.com"].state).toBe("ACKED");
    expect(handle.result?.relayLedger["wss://relay-b.example.com"].state).toBe("ACKED");
    expect(handle.result?.relayLedger["wss://relay-c.example.com"].state).toBe("OFFLINE");
    expect(transport.publishCalls).toHaveLength(3);

    // Relay C comes back online
    transport.offline.delete("wss://relay-c.example.com");
    const retried = await engine.processRetryQueue(pubkey, Date.now() + 60_000);
    expect(retried).toHaveLength(1);
    expect(retried[0].status).toBe("completed");
    expect(retried[0].relayLedger["wss://relay-c.example.com"].state).toBe("ACKED");

    // Crucial: retry only published to relay-c (total 4 calls, not 6)
    expect(transport.publishCalls).toHaveLength(4);
    expect(transport.publishCalls[3].relayUrl).toBe("wss://relay-c.example.com");
  });

  it("fetches and deduplicates events across relays with per-relay presence", async () => {
    const event = await signer.signEvent({
      kind: 30078,
      created_at: Math.floor(Date.now() / 1000),
      tags: [["d", "nostrpc:file:123"]],
      content: "{}",
    });

    await engine.enqueueAndPublish(pubkey, event);
    const fetched = await engine.fetchEvents(pubkey, { authors: [pubkey], kinds: [30078] });

    expect(fetched.events).toHaveLength(1);
    expect(fetched.events[0].id).toBe(event.id);
    expect(fetched.presence.get(event.id)).toHaveLength(3);

    // Simulate deletion on relay-a only
    transport.stored.get("wss://relay-a.example.com")?.delete(event.id);
    const presence = await engine.checkEventPresence(relays, event.id);
    expect(presence["wss://relay-a.example.com"]).toBe("CONFIRMED_ABSENT");
    expect(presence["wss://relay-b.example.com"]).toBe("STILL_AVAILABLE");
    expect(presence["wss://relay-c.example.com"]).toBe("STILL_AVAILABLE");
  });

  it("parses NIP-65 Kind 10002 relay lists", async () => {
    const listEvent = await signer.signEvent({
      kind: RELAY_LIST_KIND,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ["r", "wss://relay1.example.com/"],
        ["r", "wss://relay2.example.com", "read"],
        ["r", "wss://relay3.example.com", "write"],
      ],
      content: "",
    });

    const parsed = parseRelayListEvent(listEvent);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]).toMatchObject({ url: "wss://relay1.example.com", read: true, write: true });
    expect(parsed[1]).toMatchObject({ url: "wss://relay2.example.com", read: true, write: false });
    expect(parsed[2]).toMatchObject({ url: "wss://relay3.example.com", read: false, write: true });
  });
});
