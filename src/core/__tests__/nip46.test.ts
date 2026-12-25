import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  clearSavedNip46Session,
  createNostrConnectSession,
  DEFAULT_NIP46_RELAYS,
  loadSavedNip46Session,
  NIP46_REQUESTED_PERMS,
  Nip46Signer,
  saveNip46Session,
} from "../../nostr/signer/nip46";

describe("NIP-46 Nostr Connect & Session Persistence", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => store.set(key, value),
        removeItem: (key: string) => store.delete(key),
        clear: () => store.clear(),
      },
    });
  });

  afterEach(() => {
    clearSavedNip46Session();
  });

  it("generates a valid nostrconnect:// URI with client pubkey, relays, secret, perms, and metadata", () => {
    const session = createNostrConnectSession();
    expect(session.uri.startsWith(`nostrconnect://${session.clientPubkey}?`)).toBe(true);

    const parsed = new URL(session.uri);
    expect(parsed.searchParams.get("secret")).toBe(session.secret);
    expect(session.secret).toMatch(/^[0-9a-f]{32}$/);
    expect(parsed.searchParams.getAll("relay")).toEqual(DEFAULT_NIP46_RELAYS);
    expect(parsed.searchParams.get("name")).toBe("NostrPC");

    const perms = parsed.searchParams.get("perms");
    expect(perms).toBeTruthy();
    for (const perm of NIP46_REQUESTED_PERMS) {
      expect(perms).toContain(perm);
    }
  });

  it("generates distinct client keypairs and secrets on refresh", () => {
    const first = createNostrConnectSession();
    const second = createNostrConnectSession();
    expect(first.clientPubkey).not.toBe(second.clientPubkey);
    expect(first.secret).not.toBe(second.secret);
    expect(first.uri).not.toBe(second.uri);
  });

  it("saves, loads, and clears persisted NIP-46 bunker sessions", () => {
    expect(loadSavedNip46Session()).toBeNull();

    const sample = {
      clientSecretKeyHex: "a".repeat(64),
      bunkerPubkey: "b".repeat(64),
      relays: ["wss://relay.nsec.app"],
      userPubkey: "c".repeat(64),
      savedAt: 1700000000000,
    };

    saveNip46Session(sample);
    expect(loadSavedNip46Session()).toEqual(sample);

    clearSavedNip46Session();
    expect(loadSavedNip46Session()).toBeNull();
  });

  it("rejects nostrconnect:// URIs pasted into the bunker:// connect input with a helpful message", async () => {
    const session = createNostrConnectSession();
    await expect(Nip46Signer.connect(session.uri)).rejects.toThrow(
      /Nostr Connect URL tab/i,
    );
  });
});
