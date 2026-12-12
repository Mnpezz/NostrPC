import { describe, expect, it } from "vitest";
import { nip19 } from "nostr-tools";
import { LocalKeySigner } from "../../nostr/signer";
import { decryptBlobEnvelope, encryptBlobEnvelope } from "../crypto";
import {
  createDocChatEvent,
  createShareGrantEvent,
  decodeDocChatEvent,
  decodeShareGrantEvent,
  type ShareGrantPayload,
} from "../sharing/sharing";
import { parseProfileEvent, resolvePubkeyInput } from "../../nostr/social/contacts";

describe("v0.4 NIP-44 Sharing, Document Chat & Contacts", () => {
  it("wraps an AES-256-GCM file key via NIP-44 so Bob decrypts Alice's blob without re-uploading", async () => {
    const alice = new LocalKeySigner();
    const bob = new LocalKeySigner();
    const alicePk = await alice.getPublicKey();
    const bobPk = await bob.getPublicKey();

    // Alice encrypts a file locally
    const secretDoc = new TextEncoder().encode("# Project Alpha\nShared roadmap");
    const encrypted = await encryptBlobEnvelope(secretDoc);

    const payload: ShareGrantPayload = {
      type: "share_grant",
      fileId: "file-shared-1",
      fileName: "project-alpha.md",
      mimeType: "text/markdown",
      ownerPubkey: alicePk,
      recipientPubkey: bobPk,
      permission: "edit",
      versionId: "ver-1",
      revision: 1,
      blobSha256: encrypted.blobSha256,
      plaintextSha256: encrypted.plaintextSha256,
      plaintextSize: secretDoc.byteLength,
      encryption: encrypted.encryption,
      blossomServers: ["https://blossom.example.com"],
      updatedBy: alicePk,
      updatedAt: Date.now(),
    };

    const shareEvent = await createShareGrantEvent(alice, payload, bobPk);
    expect(shareEvent.content).not.toContain("project-alpha.md");

    // Bob unwraps the share grant and decrypts the exact same Blossom ciphertext
    const unwrappedByBob = await decodeShareGrantEvent(bob, bobPk, shareEvent);
    expect(unwrappedByBob).not.toBeNull();
    expect(unwrappedByBob!.direction).toBe("incoming");
    expect(unwrappedByBob!.permission).toBe("edit");

    const decrypted = await decryptBlobEnvelope(
      encrypted.ciphertext,
      unwrappedByBob!.blobSha256,
      unwrappedByBob!.plaintextSha256,
      unwrappedByBob!.encryption,
    );
    expect(new TextDecoder().decode(decrypted)).toBe("# Project Alpha\nShared roadmap");
  });

  it("encrypts and decrypts side-by-side document chat messages between collaborators", async () => {
    const alice = new LocalKeySigner();
    const bob = new LocalKeySigner();
    const alicePk = await alice.getPublicKey();
    const bobPk = await bob.getPublicKey();

    const ev = await createDocChatEvent(
      alice,
      "file-shared-1",
      bobPk,
      "Hey Bob, check paragraph 2!",
    );
    expect(ev.content).not.toContain("paragraph 2");

    const decodedByBob = await decodeDocChatEvent(bob, bobPk, alicePk, ev);
    expect(decodedByBob).not.toBeNull();
    expect(decodedByBob!.text).toBe("Hey Bob, check paragraph 2!");
    expect(decodedByBob!.senderPubkey).toBe(alicePk);

    // Alice can also decrypt her own sent message
    const decodedByAlice = await decodeDocChatEvent(alice, alicePk, bobPk, ev);
    expect(decodedByAlice!.text).toBe("Hey Bob, check paragraph 2!");
  });

  it("resolves npub1 and hex pubkeys and parses Kind 0 profiles", async () => {
    const signer = new LocalKeySigner();
    const pk = await signer.getPublicKey();
    const npub = nip19.npubEncode(pk);

    expect(resolvePubkeyInput(npub)).toBe(pk);
    expect(resolvePubkeyInput(pk)).toBe(pk);

    const profileEv = await signer.signEvent({
      kind: 0,
      created_at: Math.floor(Date.now() / 1000),
      tags: [],
      content: JSON.stringify({
        display_name: "Satoshi",
        nip05: "satoshi@nostr.example",
      }),
    });
    const parsed = parseProfileEvent(profileEv);
    expect(parsed.displayName).toBe("Satoshi");
    expect(parsed.nip05).toBe("satoshi@nostr.example");
  });
});
