/**
 * @file version-content-hash-lookup.ts
 * @description ISS-10183: the `contentHash` an EXISTING `AgentComponentVersion`
 * row is stored under — the version-table half of the legacy-aware identity
 * `component-identity-lookup.ts` resolves for `AgentComponent` (ISS-8285).
 *
 * The version UNIQUE is `(organizationId, componentKind, componentKey, source,
 * contentHash)`. ISS-8285 took the first three from the STORED component
 * identity, but `contentHash` was still projected from the wire every time, so
 * a pre-ISS-8069 row sitting under its RAW over-budget hash was missed and the
 * upsert created a second row for the same revision. This resolves the hash the
 * same way: an existing row keeps the key it is stored under
 * ({@link resolveStoredIndexKey}), the projected key wins when both exist.
 *
 * ONE set read per component, covering the primary and every variant hash, and
 * only when a hash actually bound the byte budget — an ordinary 64-char hex hash
 * has a single candidate, itself, so ordinary traffic pays nothing (the same gate
 * `resolveStoredComponentIdentity` applies to its own probe).
 */
import type { TransactionClient } from "@repo/database";
import {
  type IndexKeyProjection,
  indexKeyCandidates,
  projectIndexKey,
  resolveStoredIndexKey,
} from "@/lib/index-key-projection";

/** The version-row identity a component's hashes are resolved within. */
export type VersionHashScope = {
  organizationId: string;
  componentKind: string;
  componentKey: string;
};

/** Maps a wire `contentHash` to the key its version row is (or will be) stored under. */
export type VersionContentHashResolver = (
  wireHash: string
) => IndexKeyProjection;

/**
 * Resolve every `wireHashes` entry against the version rows already stored for
 * `scope`. The returned resolver is total: a hash that was not probed, or whose
 * row does not exist yet, resolves to its projection.
 */
export async function resolveStoredVersionContentHashes(
  db: TransactionClient,
  scope: VersionHashScope,
  wireHashes: readonly string[]
): Promise<VersionContentHashResolver> {
  const probed = wireHashes
    .map((hash) => indexKeyCandidates(hash))
    .filter((candidates) => candidates.length > 1);
  if (probed.length === 0) {
    return (wireHash) => projectIndexKey(wireHash);
  }
  const rows = await db.agentComponentVersion.findMany({
    where: {
      organizationId: scope.organizationId,
      componentKind: scope.componentKind,
      componentKey: scope.componentKey,
      source: "",
      contentHash: { in: [...new Set(probed.flat())] },
    },
    select: { contentHash: true },
  });
  const stored = new Set(rows.map((row) => row.contentHash));
  return (wireHash) =>
    resolveStoredIndexKey(
      wireHash,
      firstStoredCandidate(indexKeyCandidates(wireHash), stored)
    );
}

/** The first candidate, in probe order (projected first), that a row holds. */
function firstStoredCandidate(
  candidates: readonly string[],
  stored: ReadonlySet<string>
): string | null {
  return candidates.find((candidate) => stored.has(candidate)) ?? null;
}
