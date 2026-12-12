import { describe, expect, it } from "vitest";
import { LocalKeySigner } from "../../nostr/signer";
import {
  createGroupChatEvent,
  createGroupDocRevisionEvent,
  createGroupInviteEvent,
  decodeGroupChatEvent,
  decodeGroupDocRevisionEvent,
  decodeGroupInviteEvent,
  generateGroupKeyBase64,
  mergeGroupDocContent,
  type GroupInvitePayload,
} from "../sharing/groupDocs";

describe("v0.5 Multi-Person Group Docs & Group Chat", () => {
  it("allows Alice, Bob, and Carol to co-edit one encrypted group doc and share one encrypted group chat", async () => {
    const alice = new LocalKeySigner();
    const bob = new LocalKeySigner();
    const carol = new LocalKeySigner();
    const alicePk = await alice.getPublicKey();
    const bobPk = await bob.getPublicKey();
    const carolPk = await carol.getPublicKey();

    const groupId = crypto.randomUUID();
    const groupKeyBase64 = generateGroupKeyBase64();
    const now = Date.now();

    // 1. Alice creates group doc and invites Bob
    const inviteBobPayload: GroupInvitePayload = {
      type: "group_invite",
      groupId,
      fileId: "file-1",
      fileName: "team-plan.md",
      mimeType: "text/markdown",
      ownerPubkey: alicePk,
      groupKeyBase64,
      members: [alicePk, bobPk],
      permission: "edit",
      createdAt: now,
      updatedAt: now,
    };

    const bobInviteEv = await createGroupInviteEvent(alice, inviteBobPayload, bobPk);
    const bobGroup = await decodeGroupInviteEvent(bob, bobPk, bobInviteEv);
    expect(bobGroup).not.toBeNull();
    expect(bobGroup!.fileName).toBe("team-plan.md");

    // 2. Bob edits the shared doc to rev 2
    const bobRevEv = await createGroupDocRevisionEvent(bob, bobGroup!.groupKeyBase64, {
      type: "group_doc_rev",
      groupId,
      revision: 2,
      content: "# Team Plan\nUpdated by Bob!",
      updatedBy: bobPk,
      updatedAt: now + 1000,
    });
    expect(bobRevEv.content).not.toContain("Updated by Bob");

    // 3. Alice adds Carol to the SAME group doc
    const inviteCarolPayload: GroupInvitePayload = {
      ...inviteBobPayload,
      members: [alicePk, bobPk, carolPk],
      updatedAt: now + 2000,
    };
    const carolInviteEv = await createGroupInviteEvent(alice, inviteCarolPayload, carolPk);
    const carolGroup = await decodeGroupInviteEvent(carol, carolPk, carolInviteEv);
    expect(carolGroup!.members).toHaveLength(3);

    // 4. Carol decrypts Bob's rev 2 immediately using the shared DocGroupKey
    const decodedByCarol = await decodeGroupDocRevisionEvent(
      carolGroup!.groupKeyBase64,
      bobRevEv,
    );
    expect(decodedByCarol!.content).toBe("# Team Plan\nUpdated by Bob!");
    expect(decodedByCarol!.updatedBy).toBe(bobPk);

    // 5. Carol sends an encrypted group chat message -> both Alice and Bob decrypt it
    const carolChatEv = await createGroupChatEvent(
      carol,
      groupId,
      carolGroup!.groupKeyBase64,
      "Hey Alice and Bob, looks great!",
    );
    expect(carolChatEv.content).not.toContain("looks great");

    const msgForAlice = await decodeGroupChatEvent(groupKeyBase64, carolChatEv);
    const msgForBob = await decodeGroupChatEvent(bobGroup!.groupKeyBase64, carolChatEv);
    expect(msgForAlice!.text).toBe("Hey Alice and Bob, looks great!");
    expect(msgForBob!.senderPubkey).toBe(carolPk);
  });

  it("merges concurrent edits without overwriting collaborator work", () => {
    const base = "# Notes\nLine 1";
    const remote = "# Notes\nLine 1\nBob's addition";
    const localAppended = "# Notes\nLine 1\nAlice's addition";

    // Clean append: keeps Bob's addition and tacks Alice's new line below
    const mergedClean = mergeGroupDocContent(base, remote, localAppended, "Alice");
    expect(mergedClean).toBe("# Notes\nLine 1\nBob's addition\n\nAlice's addition");

    // Divergent edit: preserves Bob's full version and appends Alice's below a divider
    const localRewritten = "# Rewritten Title\nAlice changed line 1";
    const mergedDivergent = mergeGroupDocContent(base, remote, localRewritten, "Alice");
    expect(mergedDivergent).toContain("Bob's addition");
    expect(mergedDivergent).toContain("Alice changed line 1");
    expect(mergedDivergent).toContain("--- [Appended edits by Alice");
  });

  it("rotates DocGroupKey on member removal so removed member cannot decrypt future edits or chat", async () => {
    const alice = new LocalKeySigner();
    const bob = new LocalKeySigner();
    const carol = new LocalKeySigner();
    const alicePk = await alice.getPublicKey();
    const bobPk = await bob.getPublicKey();
    const carolPk = await carol.getPublicKey();

    const groupId = crypto.randomUUID();
    const oldKey = generateGroupKeyBase64();
    const newKey = generateGroupKeyBase64();
    expect(newKey).not.toBe(oldKey);

    const now = Date.now();
    // Alice removes Carol and rotates to keyEpoch 2 for [alice, bob]
    const rotatedInvite: GroupInvitePayload = {
      type: "group_invite",
      groupId,
      fileId: "file-rotate",
      fileName: "secret-plan.md",
      mimeType: "text/markdown",
      ownerPubkey: alicePk,
      groupKeyBase64: newKey,
      keyEpoch: 2,
      members: [alicePk, bobPk],
      permission: "edit",
      createdAt: now,
      updatedAt: now + 5000,
    };

    const bobRotatedEv = await createGroupInviteEvent(alice, rotatedInvite, bobPk);
    const bobGroupV2 = await decodeGroupInviteEvent(bob, bobPk, bobRotatedEv);
    expect(bobGroupV2!.keyEpoch).toBe(2);
    expect(bobGroupV2!.members).toEqual([alicePk, bobPk]);
    expect(bobGroupV2!.members).not.toContain(carolPk);

    // Alice publishes a new revision and chat under the rotated key
    const postRotateRev = await createGroupDocRevisionEvent(alice, newKey, {
      type: "group_doc_rev",
      groupId,
      revision: 3,
      content: "Confidential post-rotation update",
      updatedBy: alicePk,
      updatedAt: now + 6000,
    });
    const postRotateChat = await createGroupChatEvent(
      bob,
      groupId,
      bobGroupV2!.groupKeyBase64,
      "Only Alice and Bob can read this",
    );

    // Bob can decrypt Alice's revision; Alice can decrypt Bob's chat
    expect((await decodeGroupDocRevisionEvent(bobGroupV2!.groupKeyBase64, postRotateRev))!.content).toBe(
      "Confidential post-rotation update",
    );
    expect((await decodeGroupChatEvent(newKey, postRotateChat))!.text).toBe(
      "Only Alice and Bob can read this",
    );

    // Carol (who only has oldKey) CANNOT decrypt either event
    expect(await decodeGroupDocRevisionEvent(oldKey, postRotateRev)).toBeNull();
    expect(await decodeGroupChatEvent(oldKey, postRotateChat)).toBeNull();
  });
});
