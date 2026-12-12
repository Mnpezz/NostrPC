# NostrPC

**A browser-based, local-first personal computing environment built on Nostr and Blossom.**

**Live Demo:** [https://nostrpc.vercel.app](https://nostrpc.vercel.app)

> *Your Nostr identity owns your filesystem. Relays synchronize its structure. Blossom servers store its contents. Your browser provides the desktop experience.*

![NostrPC Desktop](./docs/assets/nostrpc-desktop.png)

> **Alpha 0.1 Notice:** NostrPC is early open-source software. Protocol schemas and encryption formats may evolve before v1.0—always keep backups of critical files.

---

## What is NostrPC?

NostrPC reimagines Nostr not as another social media feed, but as a **sovereign desktop OS in the browser**:

- **Desktop OS Shell (Installable PWA)** — Draggable, maximizable, minimizable windows, Start Menu, interactive preview landing page, and a quick-launch bottom Taskbar. Sign in with **NIP-07 browser extensions**, **NIP-46 Remote Signers (`bunker://` — Amber, nsecBunker, Primal)**, or Instant Demo mode.
- **My Drive (Encrypted Cloud Filesystem)** — Create folders, write **encrypted personal notes** (`.md`/`.txt`), duplicate files via **Make a Copy**, upload any file with per-file privacy (`Private`, `Shared`, `Public`), publish private drafts or Blossom photos straight to Nostr, browse immutable version history with one-click restore, and download a **portable `.zip` offline backup** of your entire Drive.
- **Multi-Person Encrypted Group Docs & Group Chat** — Share any Drive text/markdown file with 2, 3, or more collaborators using a shared **AES-256-GCM `DocGroupKey`** wrapped per member via **NIP-44**. Includes smart 5s auto-sync, pre-save conflict protection with one-click append-merge, immutable Version History, **Save to Drive** snapshots, and **Remove Member + Key Rotation** (rotating to a new `keyEpoch` so removed members cannot decrypt future edits or chat).
- **Contacts & Public PCs** — Browse your Nostr follows (`Kind 3` + `Kind 0`) or paste any `npub1…` to open a read-only **Public PC** window showing their public Drive files, Notes, and Media Gallery.
- **Nostr Library (Public Virtual Folders)** — Projects your existing Nostr activity directly into familiar OS folders:
  - **Notes** (`Kind 1` root posts & `Kind 30023` long-form articles as `.txt`/`.md` files that open in Notepad)
  - **Replies** (NIP-10 replies separated into their own folder)
  - **Reposts** (`Kind 6` / `Kind 16` NIP-18 reposts)
  - **Media Gallery** (images, videos, and audio discovered from `Kind 1`, NIP-92 `imeta`, NIP-94 `Kind 1063`, NIP-68 `Kind 20`, NIP-71 `Kind 21/22`, and Blossom BUD-02 `/list/<pubkey>`)
- **Inline Shadow Files (Deletion Transparency)** — Deleting or replacing a note/file does not pretend it vanished from the internet. Items stay greyed out in-place as **Shadow Files** with expandable per-relay (NIP-09) and per-Blossom (BUD-02) deletion verification until relays confirm absence.
- **Local-First Persistence** — Backed by IndexedDB (`Dexie`) with persistent outbound sync, upload, and deletion queues that survive browser restarts, plus two-device offline conflict & folder-cycle resolution.

---

## Cryptography & Privacy Model

NostrPC uses a **two-tier encryption architecture** documented in [docs/SPEC.md](./docs/SPEC.md):

1. **Filesystem Master Key (FMK):** A random 256-bit `AES-256-GCM` key wrapped **once** via NIP-44 to your own pubkey in `nostrpc:vault:v1`. Unlocking your vault requires only a single NIP-07 `nip44.decrypt` call—avoiding extension decrypt storms.
2. **Envelope Encryption for Blobs:** Private files and personal notes are encrypted locally with a fresh per-version 256-bit `AES-256-GCM` Content Encryption Key (CEK) before uploading to Blossom, bypassing NIP-44's 64 KB plaintext limit. Blossom servers only ever store encrypted ciphertext verified by SHA-256.
3. **No raw keys stored:** Production login uses NIP-07 browser signers (`window.nostr`, e.g. Alby, nos2x, Nostore). An ephemeral local dev session mode is included for quick testing.

---

## Nostr & Blossom Standards Used

| Standard | Usage in NostrPC |
| :--- | :--- |
| **NIP-01** | Core event signing, relay communication, `Kind 1` notes |
| **NIP-07** | Browser extension signing (`getPublicKey`, `signEvent`, `nip44`, `getRelays`) |
| **NIP-09** | `Kind 5` deletion requests + independent relay absence verification |
| **NIP-10 / NIP-18** | Reply separation & `Kind 6`/`16` reposts |
| **NIP-23** | `Kind 30023` long-form Markdown articles |
| **NIP-44** | Single-call vault FMK encryption/decryption |
| **NIP-65** | `Kind 10002` relay list auto-discovery |
| **NIP-68 / NIP-71 / NIP-92 / NIP-94** | Media discovery (`Kind 20`, `21`, `22`, `1063`, `imeta`) |
| **NIP-78** | `Kind 30078` namespaced addressable records (`nostrpc:vault:v1`, `folder`, `file`, immutable `version`) |
| **Blossom BUD-01 / BUD-02 / BUD-03** | Content-addressed blob upload/download/delete (`Kind 24242` auth), `/list/<pubkey>`, and `Kind 10063` server list discovery |

---

## Getting Started

### Prerequisites
- Node.js `>= 20`
- A NIP-07 browser extension (optional — you can also use the built-in **Ephemeral Local Dev Session**)

### Install & Run

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

### Scripts

```bash
npm run dev        # Start Vite dev server
npm run test       # Run Vitest unit & integration test suite
npm run typecheck  # Run strict TypeScript check (tsc --noEmit)
npm run build      # Production build (dist/)
```

---

## Project Structure

```text
src/
├── core/
│   ├── crypto/          # Web Crypto SHA-256, AES-256-GCM, FMK & blob envelope encryption
│   ├── filesystem/      # NostrPCFS engine, Kind 30078 events, conflict & folder-cycle resolution
│   ├── identity/        # Single-decrypt NIP-44 vault bootstrap & unlock
│   └── __tests__/       # Unit & multi-device offline sync tests (Vitest + fake-indexeddb)
├── nostr/
│   ├── signer/          # NIP-07 adapter & local dev/test signer
│   ├── relays/          # Equal multi-relay sync engine & SimplePool transport
│   └── social/          # Notes, Replies, Reposts & Media extraction
├── blossom/             # BUD-01/02/03 client & multi-server replication manager
├── storage/database/    # Dexie IndexedDB schema (12 local-first stores)
├── state/               # Zustand store bridging UI exclusively to NostrPCFS
├── desktop/             # OS Desktop shell, WindowFrame, Notepad, DriveNoteEditor, MediaViewer
└── applications/        # Explorer, Notes, Reposts, Media, Shadow Files, Relays & Blossom
```

---

## Specification & Portability

NostrPC is designed so your data is **never locked into a single client**. See [docs/SPEC.md](./docs/SPEC.md) for the full NostrPC Protocol v0.3 specification (event schemas, envelope formats, conflict resolution, and Shadow Files state machine).

---

## License

[MIT](./LICENSE)
