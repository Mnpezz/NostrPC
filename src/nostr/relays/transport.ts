import { SimplePool, type Filter, type VerifiedEvent } from "nostr-tools";

export interface RelayPublishResult {
  ok: boolean;
  message?: string;
  timedOut?: boolean;
}

/**
 * Abstract transport for communicating with Nostr relays.
 * Allows swapping SimplePool with deterministic mock relays in unit tests.
 */
export interface RelayTransport {
  publish(
    relayUrl: string,
    event: VerifiedEvent,
    timeoutMs?: number,
  ): Promise<RelayPublishResult>;

  queryRelay(
    relayUrl: string,
    filter: Filter,
    timeoutMs?: number,
  ): Promise<VerifiedEvent[]>;

  close(): void;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

/**
 * Production RelayTransport backed by nostr-tools SimplePool.
 */
export class NostrToolsRelayTransport implements RelayTransport {
  private readonly pool: SimplePool;
  private readonly seenRelays = new Set<string>();

  constructor(pool?: SimplePool) {
    this.pool = pool ?? new SimplePool();
  }

  async publish(
    relayUrl: string,
    event: VerifiedEvent,
    timeoutMs = 8000,
  ): Promise<RelayPublishResult> {
    this.seenRelays.add(relayUrl);
    try {
      const promises = this.pool.publish([relayUrl], event);
      const message = await withTimeout(promises[0], timeoutMs, `Publish to ${relayUrl}`);
      return { ok: true, message: typeof message === "string" ? message : "ok" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const timedOut = msg.toLowerCase().includes("timed out");
      return { ok: false, message: msg, timedOut };
    }
  }

  async queryRelay(
    relayUrl: string,
    filter: Filter,
    timeoutMs = 8000,
  ): Promise<VerifiedEvent[]> {
    this.seenRelays.add(relayUrl);
    const events = await withTimeout(
      this.pool.querySync([relayUrl], filter, { maxWait: Math.max(timeoutMs - 500, 3000) }),
      timeoutMs,
      `Query ${relayUrl}`,
    );
    return events as VerifiedEvent[];
  }

  close(): void {
    if (this.seenRelays.size > 0) {
      this.pool.close(Array.from(this.seenRelays));
      this.seenRelays.clear();
    }
  }
}
