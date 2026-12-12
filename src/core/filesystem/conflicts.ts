import type { FileRecord, FolderRecord, VersionRecord } from "../types";

export interface VersionConflictEvaluation {
  outcome: "noop" | "fast_forward" | "local_ahead" | "diverged";
  winner: "local" | "remote";
}

/**
 * Checks whether `ancestorId` appears in the parentVersionId chain of `startVersionId`.
 */
export function isVersionAncestor(
  ancestorId: string,
  startVersionId: string,
  versionsById: Map<string, VersionRecord>,
): boolean {
  let cursor: string | null = startVersionId;
  const visited = new Set<string>();
  while (cursor) {
    if (cursor === ancestorId) return true;
    if (visited.has(cursor)) return false;
    visited.add(cursor);
    const rec = versionsById.get(cursor);
    cursor = rec?.parentVersionId ?? null;
  }
  return false;
}

/**
 * Evaluates an incoming FileRecord against the local FileRecord to detect
 * clean fast-forwards vs. concurrent offline version divergence.
 */
export function evaluateFileConflict(
  local: FileRecord,
  remote: FileRecord,
  versionsById: Map<string, VersionRecord>,
): VersionConflictEvaluation {
  if (
    local.currentVersionId === remote.currentVersionId &&
    local.revision === remote.revision &&
    local.updatedAt === remote.updatedAt
  ) {
    return { outcome: "noop", winner: "local" };
  }

  // Same content version (metadata-only update like rename/move/trash)
  if (local.currentVersionId === remote.currentVersionId) {
    if (remote.revision > local.revision) {
      return { outcome: "fast_forward", winner: "remote" };
    }
    if (remote.revision < local.revision) {
      return { outcome: "local_ahead", winner: "local" };
    }
    const remoteWins =
      remote.updatedAt > local.updatedAt ||
      (remote.updatedAt === local.updatedAt &&
        (remote.eventId ?? "") > (local.eventId ?? ""));
    return {
      outcome: remoteWins ? "fast_forward" : "local_ahead",
      winner: remoteWins ? "remote" : "local",
    };
  }

  // Remote directly builds on local or has local in its ancestry
  if (
    remote.parentVersionId === local.currentVersionId ||
    isVersionAncestor(local.currentVersionId, remote.currentVersionId, versionsById)
  ) {
    return { outcome: "fast_forward", winner: "remote" };
  }

  // Local already includes remote in its ancestry
  if (
    local.parentVersionId === remote.currentVersionId ||
    isVersionAncestor(remote.currentVersionId, local.currentVersionId, versionsById)
  ) {
    return { outcome: "local_ahead", winner: "local" };
  }

  // True concurrent divergence: both devices edited from a common ancestor.
  // Pick a deterministic winner so all clients converge, while preserving both versions.
  const remoteWins =
    remote.revision > local.revision ||
    (remote.revision === local.revision &&
      (remote.updatedAt > local.updatedAt ||
        (remote.updatedAt === local.updatedAt &&
          (remote.eventId ?? "") > (local.eventId ?? ""))));

  return {
    outcome: "diverged",
    winner: remoteWins ? "remote" : "local",
  };
}

/**
 * Returns true if setting `folderId.parentId = newParentId` would introduce a cycle
 * in the folder tree.
 */
export function wouldCreateFolderCycle(
  folderId: string,
  newParentId: string | null,
  foldersById: Map<string, Pick<FolderRecord, "id" | "parentId">>,
): boolean {
  if (newParentId === null) return false;
  if (newParentId === folderId) return true;

  let cursor: string | null = newParentId;
  const visited = new Set<string>([folderId]);

  while (cursor !== null) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    const parent = foldersById.get(cursor);
    if (!parent) return false;
    cursor = parent.parentId;
  }

  return false;
}
