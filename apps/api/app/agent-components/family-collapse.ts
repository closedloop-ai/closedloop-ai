import type { MergedComponent } from "./identity";

export function collapseToCanonicalFamilies(
  mergedMap: Map<string, MergedComponent>
): MergedComponent[] {
  const byFamily = new Map<string, FamilyAccumulator>();

  for (const entry of mergedMap.values()) {
    const existing = byFamily.get(entry.slug);
    if (existing) {
      // let it lose the `lastSeenAt` tiebreak — leaving stale id/name/sourceUrl
      if (isFresherThanRepresentative(entry, existing)) {
        adoptRepresentativeFields(existing.canonical, entry);
        existing.repLastInvokedAt = entry.lastInvokedAt;
        existing.repLastSeenAt = entry.lastSeenAt;
      }
      foldVersionIntoFamily(existing.canonical, entry);
      existing.versionFingerprints.add(entry.versionFingerprint);
    } else {
      byFamily.set(entry.slug, {
        canonical: cloneMergedComponent(entry),
        versionFingerprints: new Set<string | null>([entry.versionFingerprint]),
        repLastInvokedAt: entry.lastInvokedAt,
        repLastSeenAt: entry.lastSeenAt,
      });
    }
  }

  const families: MergedComponent[] = [];
  for (const { canonical, versionFingerprints } of byFamily.values()) {
    canonical.familyFingerprints = [...versionFingerprints];
    canonical.versionCount = versionFingerprints.size;
    if (versionFingerprints.size > 1) {
      canonical.versionFingerprint = null;
    }
    families.push(canonical);
  }
  return families;
}

export function authorFingerprintsOf(entry: MergedComponent): string[] {
  const source = entry.familyFingerprints ?? [entry.versionFingerprint];
  const fingerprints: string[] = [];
  const seen = new Set<string>();
  for (const fingerprint of source) {
    if (fingerprint && !seen.has(fingerprint)) {
      seen.add(fingerprint);
      fingerprints.push(fingerprint);
    }
  }
  return fingerprints;
}

function cloneMergedComponent(entry: MergedComponent): MergedComponent {
  return {
    ...entry,
    usageHarnesses: new Set(entry.usageHarnesses),
    computeTargetIds: [...new Set(entry.computeTargetIds)],
    packIds: new Set(entry.packIds),
    sessionIds: new Set(entry.sessionIds),
  };
}

function foldVersionIntoFamily(
  canonical: MergedComponent,
  version: MergedComponent
): void {
  canonical.totalInvocations += version.totalInvocations;
  canonical.totalErrors += version.totalErrors;
  for (const sessionId of version.sessionIds) {
    canonical.sessionIds.add(sessionId);
  }
  for (const targetId of version.computeTargetIds) {
    if (!canonical.computeTargetIds.includes(targetId)) {
      canonical.computeTargetIds.push(targetId);
    }
  }
  for (const packId of version.packIds) {
    canonical.packIds.add(packId);
  }
  for (const harness of version.usageHarnesses) {
    canonical.usageHarnesses.add(harness);
  }
  if (
    version.firstSeenAt &&
    (!canonical.firstSeenAt || version.firstSeenAt < canonical.firstSeenAt)
  ) {
    canonical.firstSeenAt = version.firstSeenAt;
  }
  if (
    version.lastSeenAt &&
    (!canonical.lastSeenAt || version.lastSeenAt > canonical.lastSeenAt)
  ) {
    canonical.lastSeenAt = version.lastSeenAt;
  }
  if (
    version.lastInvokedAt &&
    (!canonical.lastInvokedAt ||
      version.lastInvokedAt > canonical.lastInvokedAt)
  ) {
    canonical.lastInvokedAt = version.lastInvokedAt;
  }
}

function isFresherThanRepresentative(
  candidate: MergedComponent,
  family: FamilyAccumulator
): boolean {
  const byInvoked = compareNullableDates(
    candidate.lastInvokedAt,
    family.repLastInvokedAt
  );
  if (byInvoked !== 0) {
    return byInvoked > 0;
  }
  const bySeen = compareNullableDates(
    candidate.lastSeenAt,
    family.repLastSeenAt
  );
  if (bySeen !== 0) {
    return bySeen > 0;
  }
  return candidate.id.localeCompare(family.canonical.id) < 0;
}

function compareNullableDates(a: Date | null, b: Date | null): number {
  if (a && b) {
    return a.getTime() - b.getTime();
  }
  if (a) {
    return 1;
  }
  if (b) {
    return -1;
  }
  return 0;
}

/**
 * Adopt the display-identity fields of a fresher representative version onto the
 * family's canonical row. Only the fields that describe the CHOSEN revision
 * (`id`, `name`, `harness`, `sourceUrl`, `scope`, `projectPath`,
 * `versionFingerprint`) move; the aggregated usage/provenance folded by
 * {@link foldVersionIntoFamily} is left intact.
 *
 * ISS-5009: the provenance columns move as ONE unit with `sourceUrl`. They are
 * read together by `resolveMergedHonestSource`, so adopting a subset would let
 * the family row describe a revision it is not otherwise showing — the newest
 * version's `sourceUrl` beside an older version's `scope`, resolving a
 * provenance neither revision actually has.
 */
function adoptRepresentativeFields(
  canonical: MergedComponent,
  version: MergedComponent
): void {
  canonical.id = version.id;
  canonical.name = version.name;
  canonical.harness = version.harness;
  canonical.sourceUrl = version.sourceUrl;
  canonical.packId = version.packId;
  canonical.scope = version.scope;
  canonical.projectPath = version.projectPath;
  canonical.versionFingerprint = version.versionFingerprint;
  canonical.routableKey = version.routableKey;
}

type FamilyAccumulator = {
  canonical: MergedComponent;
  versionFingerprints: Set<string | null>;
  repLastInvokedAt: Date | null;
  repLastSeenAt: Date | null;
};
