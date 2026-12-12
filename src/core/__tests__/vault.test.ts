import { describe, expect, it, vi } from "vitest";
import { LocalKeySigner } from "../../nostr/signer";
import { createVault, unlockVault } from "../identity/vault";
import { decryptContentEnvelope, encryptJsonWithFmk } from "../crypto";
import { NOSTRPC_EVENT_KIND, VAULT_D_TAG } from "../types";

describe("Vault Identity & Single-Decrypt FMK Flow", () => {
  it("creates a vault event and unlocks FMK with a single NIP-44 decrypt call", async () => {
    const signer = new LocalKeySigner();
    const decryptSpy = vi.spyOn(signer, "nip44Decrypt");

    const { vault: created, signedEvent } = await createVault(signer, {
      defaultReplication: 3,
    });

    expect(signedEvent.kind).toBe(NOSTRPC_EVENT_KIND);
    expect(signedEvent.tags).toContainEqual(["d", VAULT_D_TAG]);
    expect(signedEvent.content).not.toContain(created.rootFolderId);

    // Unlocking the vault on a new session
    const unlocked = await unlockVault(signer, signedEvent);
    expect(unlocked.pubkey).toBe(created.pubkey);
    expect(unlocked.rootFolderId).toBe(created.rootFolderId);
    expect(unlocked.defaultReplication).toBe(3);

    // Encrypt 50 private folder records with created FMK, decrypt all 50 with unlocked FMK
    for (let i = 0; i < 50; i++) {
      const env = await encryptJsonWithFmk(created.fmk, {
        id: `folder-${i}`,
        name: `Folder ${i}`,
      });
      const out = await decryptContentEnvelope<{ id: string; name: string }>(
        JSON.stringify(env),
        unlocked.fmk,
      );
      expect(out.name).toBe(`Folder ${i}`);
    }

    // Crucial invariant: only ONE NIP-44 decrypt call regardless of file/folder count
    expect(decryptSpy).toHaveBeenCalledTimes(1);
  });

  it("refuses to unlock a vault belonging to a different pubkey", async () => {
    const alice = new LocalKeySigner();
    const bob = new LocalKeySigner();

    const { signedEvent } = await createVault(alice);
    await expect(unlockVault(bob, signedEvent)).rejects.toThrow(
      /does not match active signer pubkey/,
    );
  });
});
