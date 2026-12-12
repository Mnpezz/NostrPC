import { describe, expect, it } from "vitest";
import { crc32, createZipArchive } from "../export/zip";

describe("v0.6 Portable .zip Drive Export", () => {
  it("computes standard IEEE CRC-32 checksums", () => {
    const bytes = new TextEncoder().encode("123456789");
    expect(crc32(bytes)).toBe(0xcbf43926);
  });

  it("produces a valid PKZIP archive with local headers, central directory, and EOCD", () => {
    const noteBytes = new TextEncoder().encode("# Hello NostrPC\nBackup works!");
    const binBytes = new Uint8Array([0, 1, 2, 3, 255, 128, 64]);

    const zip = createZipArchive([
      { path: "Documents/hello.md", data: noteBytes },
      { path: "Media/sample.bin", data: binBytes },
    ]);

    const view = new DataView(zip.buffer);
    // Local file header signature PK\x03\x04
    expect(view.getUint32(0, true)).toBe(0x04034b50);

    // EOCD signature PK\x05\x06 at end - 22 bytes
    const eocdOffset = zip.byteLength - 22;
    expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50);
    // Total entries = 2
    expect(view.getUint16(eocdOffset + 10, true)).toBe(2);

    // Verify filename and plaintext content are embedded intact
    const asText = new TextDecoder("latin1").decode(zip);
    expect(asText).toContain("Documents/hello.md");
    expect(asText).toContain("Media/sample.bin");
    expect(asText).toContain("Backup works!");
  });
});
