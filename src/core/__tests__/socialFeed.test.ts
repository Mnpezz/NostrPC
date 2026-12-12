import { describe, expect, it } from "vitest";
import { LocalKeySigner } from "../../nostr/signer";
import {
  extractMediaItems,
  extractNotesFromEvents,
  KIND_FILE_METADATA,
  KIND_LONG_FORM,
  KIND_TEXT_NOTE,
} from "../../nostr/social/feed";

describe("Nostr Notes & Media Feed Extractor", () => {
  it("extracts Kind 1 notes, Kind 30023 articles, imeta, NIP-94, and Blossom media", async () => {
    const signer = new LocalKeySigner();
    const now = Math.floor(Date.now() / 1000);

    const note1 = await signer.signEvent({
      kind: KIND_TEXT_NOTE,
      created_at: now - 10,
      tags: [["imeta", "url https://cdn.example.com/photo1.jpg", "m image/jpeg"]],
      content: "Check out this photo https://cdn.example.com/photo1.jpg and https://cdn.example.com/clip.mp4",
    });

    const article = await signer.signEvent({
      kind: KIND_LONG_FORM,
      created_at: now,
      tags: [
        ["d", "hello-nostrpc"],
        ["title", "Hello NostrPC"],
      ],
      content: "# Long-form article body",
    });

    const nip94 = await signer.signEvent({
      kind: KIND_FILE_METADATA,
      created_at: now - 5,
      tags: [
        ["url", "https://files.example.com/song.mp3"],
        ["m", "audio/mpeg"],
        ["x", "a".repeat(64)],
      ],
      content: "My audio track",
    });

    const presence = new Map<string, string[]>([
      [note1.id, ["wss://relay1.test"]],
      [article.id, ["wss://relay1.test", "wss://relay2.test"]],
    ]);

    const notes = extractNotesFromEvents([note1, article, nip94], presence);
    expect(notes).toHaveLength(2);
    expect(notes[0].title).toBe("Hello NostrPC");
    expect(notes[1].mediaUrls).toEqual([
      "https://cdn.example.com/photo1.jpg",
      "https://cdn.example.com/clip.mp4",
    ]);

    const media = extractMediaItems(
      [note1, article, nip94],
      [
        {
          url: "https://blossom.example.com/pic.webp",
          sha256: "b".repeat(64),
          size: 2048,
          type: "image/webp",
          uploaded: now - 20,
        },
      ],
    );

    expect(media).toHaveLength(4);
    expect(media.find((m) => m.url.endsWith("song.mp3"))?.mediaKind).toBe("audio");
    expect(media.find((m) => m.url.endsWith("clip.mp4"))?.mediaKind).toBe("video");
    expect(media.find((m) => m.url.endsWith("pic.webp"))?.source).toBe("blossom");
  });
});
