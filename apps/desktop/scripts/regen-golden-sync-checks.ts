export const KNOWN_NULL_NORMALIZED_DOSSIER_ID =
  "ses_0ffde2471ffe6DynttjfK0Yp3H";

export type ManifestEntryKind = "session" | "chunked" | "skipped";

export type ManifestEntry = {
  sessionId: string;
  kind: ManifestEntryKind;
  skipReason?: string;
  chunks: number;
  harness?: string;
  dataRevision?: number;
  schemaVersion?: number;
  payloadBytes?: number;
};

export type ManifestProvenance = {
  compress: false;
  activityChunkingSupported: false;
  maxBytes: number;
  regenCommand: string;
  generatedBy: string;
};

export type SyncFixtureManifest = {
  manifestVersion: number;
  provenance: ManifestProvenance;
  entries: ManifestEntry[];
};

export const SYNC_FIXTURE_MANIFEST_VERSION = 1;

export function classifyDossier(dossier: {
  sessionId: string;
  normalized: unknown;
}): { kind: "syncable" } | { kind: "skipped"; reason: string } {
  const isNullNormalized =
    dossier.normalized === null || dossier.normalized === undefined;
  if (!isNullNormalized) {
    return { kind: "syncable" };
  }
  if (dossier.sessionId === KNOWN_NULL_NORMALIZED_DOSSIER_ID) {
    return {
      kind: "skipped",
      reason:
        "normalized.json is null (empty-session DROP case) — the collector emits no session, so there is nothing to sync",
    };
  }
  throw new Error(
    `${dossier.sessionId}: normalized.json is null, but the only dossier allowed to be null-normalized is ${KNOWN_NULL_NORMALIZED_DOSSIER_ID}. A newly-null dossier is a collector regression or an intake that needs its own ticket — it must not silently shrink the golden corpus.`
  );
}

export function manifestSanityViolations(
  manifest: SyncFixtureManifest,
  expected: { dossiers: number; syncable: number }
): string[] {
  const violations: string[] = [];
  const syncable = manifest.entries.filter((e) => e.kind !== "skipped");
  const chunked = manifest.entries.filter((e) => e.kind === "chunked");

  if (manifest.entries.length !== expected.dossiers) {
    violations.push(
      `manifest covers ${manifest.entries.length} dossiers but the SIGNED corpus-expectations.yaml records corpus.dossiers_total=${expected.dossiers} — the corpus changed, or a dossier vanished from the run`
    );
  }
  if (syncable.length !== expected.syncable) {
    violations.push(
      `manifest holds ${syncable.length} syncable fixtures but the SIGNED corpus-expectations.yaml records corpus.sessions_imported=${expected.syncable} — Layer 5 would assert against a shrunken population`
    );
  }
  if (chunked.length === 0) {
    violations.push(
      'no fixture is kind:"chunked", so the chunk-faithful ingest path has ZERO corpus coverage. Either the production cap moved above every dossier or the chunker regressed; if the former is genuinely intended, freeze a forced-chunk variant for the largest dossiers with a lowered maxBytes rather than leaving the path uncovered'
    );
  }
  for (const entry of manifest.entries) {
    if (entry.kind === "skipped" && entry.skipReason === undefined) {
      violations.push(
        `${entry.sessionId}: skipped without a recorded reason — an unexplained skip is indistinguishable from a silent drop`
      );
    }
    if (entry.kind === "chunked" && entry.chunks < 2) {
      violations.push(
        `${entry.sessionId}: kind:"chunked" with ${entry.chunks} chunk(s) — a chunked fixture must carry at least two parts`
      );
    }
  }
  return violations;
}

export function expectedFixtureFileNames(
  manifest: SyncFixtureManifest
): string[] {
  return manifest.entries
    .filter((entry) => entry.kind !== "skipped")
    .map((entry) => `${entry.sessionId}.synced-session.json`);
}

export const OWNED_FIXTURE_SUFFIX = ".synced-session.json";

export function fixtureFilesToPrune(
  present: readonly string[],
  manifest: SyncFixtureManifest
): string[] {
  const keep = new Set(expectedFixtureFileNames(manifest));
  return present.filter(
    (name) => name.endsWith(OWNED_FIXTURE_SUFFIX) && !keep.has(name)
  );
}
