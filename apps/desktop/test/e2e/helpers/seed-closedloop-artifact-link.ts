import type { ClosedAtOnlyBranchSeed } from "./seed-branches-db";

export type SeedBatchItem = {
  sql: string;
  args: Array<string | number>;
};

export function closedloopArtifactBatchItems(
  seed: ClosedAtOnlyBranchSeed,
  observedAt: string,
  slug: string
): SeedBatchItem[] {
  const artifactId = `artifact-doc-${seed.sessionId}`;
  return [
    {
      sql: `INSERT INTO artifacts
              (id, identity_key, kind, slug, title,
               created_at, last_seen_at, observed_at)
            VALUES (?, ?, 'closedloop_artifact', ?, NULL,
                    ?, ?, ?)`,
      args: [
        artifactId,
        `closedloop_artifact:${slug}`,
        slug,
        observedAt,
        observedAt,
        observedAt,
      ],
    },
    {
      sql: `INSERT INTO session_artifact_links
              (id, session_id, artifact_id, relation, method, evidence,
               is_primary, status, extractor_version, observed_at, created_at)
            VALUES (?, ?, ?, 'referenced', 'slug_in_branch', '{}',
                    0, 'confirmed', 1, ?, ?)`,
      args: [
        `link-doc-${seed.sessionId}`,
        seed.sessionId,
        artifactId,
        observedAt,
        observedAt,
      ],
    },
  ];
}
