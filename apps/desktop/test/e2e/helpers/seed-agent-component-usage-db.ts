import { createClient } from "@libsql/client";
import {
  applyDesktopSeedPragmas,
  branchesDbPath,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForMigrationsApplied,
} from "./desktop-seed-core";
import {
  pricedTokenUsageBatchItem,
  substantiveToolEventBatchItem,
} from "./seed-branches-db";

export type SeedBatchItem = {
  sql: string;
  args: Array<string | number | null>;
};

export type AgentComponentUsageSessionSeed = {
  sessionId: string;
  name?: string | null;
  repoFullName?: string;
  costUsd?: number;
};

export type AgentComponentUsageComponentSeed = {
  id: string;
  kind?: string;
  key: string;
  name: string;
  harness?: string;
  sourceUrl?: string | null;
  packId?: string | null;
  uninstalledAt?: string | null;
  usage: readonly { sessionId: string; invocations: number }[];
};

export type AgentComponentUsageCorpus = {
  sessions: readonly AgentComponentUsageSessionSeed[];
  components: readonly AgentComponentUsageComponentSeed[];
};

const VERIFIABLE_KIND = "subagent";

const INVOCATION_RELATIONSHIP = "direct";
const INVOCATION_ANCHOR_KIND = "timestamp";
const INVOCATION_ATTRIBUTION_STATUS = "unresolved";
const INVOCATION_EVIDENCE_CLASS = "none";

export function seededInvocationLiterals(): {
  anchorKind: string;
  attributionStatus: string;
  evidenceClass: string;
  relationship: string;
} {
  return {
    anchorKind: INVOCATION_ANCHOR_KIND,
    attributionStatus: INVOCATION_ATTRIBUTION_STATUS,
    evidenceClass: INVOCATION_EVIDENCE_CLASS,
    relationship: INVOCATION_RELATIONSHIP,
  };
}

const DEFAULT_REPO_FULL_NAME = "acme/seeded-repo";

const DEFAULT_HARNESS = "claude";

export const SEEDED_DATA_REVISION = 115;

export async function seedAgentComponentUsage(
  userDataDir: string,
  corpus: AgentComponentUsageCorpus,
  options: { schemaTimeoutMs?: number; observedAt?: string } = {}
): Promise<void> {
  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(
      client,
      options.schemaTimeoutMs ?? SEED_SCHEMA_TIMEOUT_MS
    );

    await client.batch(
      agentComponentUsageBatchItems(
        corpus,
        options.observedAt ?? new Date().toISOString()
      ),
      "write"
    );

    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

export function agentComponentUsageBatchItems(
  corpus: AgentComponentUsageCorpus,
  observedAt: string
): SeedBatchItem[] {
  const items: SeedBatchItem[] = [];
  for (const session of corpus.sessions) {
    items.push(...sessionBatchItems(session, observedAt));
  }
  for (const component of corpus.components) {
    items.push(...componentBatchItems(component, observedAt));
  }
  return items;
}

function sessionBatchItems(
  seed: AgentComponentUsageSessionSeed,
  observedAt: string
): SeedBatchItem[] {
  const repoFullName = seed.repoFullName ?? DEFAULT_REPO_FULL_NAME;
  const artifactId = `artifact-commit-${seed.sessionId}`;
  const sha = `${seed.sessionId}#`.padEnd(40, "0").slice(0, 40);
  return [
    {
      sql: `INSERT INTO sessions
              (id, name, status, started_at, ended_at, updated_at,
               last_activity_at, data_revision)
            VALUES (?, ?, 'completed', ?, ?, ?, ?, ?)`,
      args: [
        seed.sessionId,
        seed.name ?? null,
        observedAt,
        observedAt,
        observedAt,
        observedAt,
        SEEDED_DATA_REVISION,
      ],
    },
    substantiveToolEventBatchItem(seed.sessionId, observedAt),
    {
      sql: `INSERT INTO artifacts
              (id, identity_key, kind, repo_full_name, sha,
               created_at, last_seen_at, observed_at)
            VALUES (?, ?, 'commit', ?, ?,
                    ?, ?, ?)`,
      args: [
        artifactId,
        `commit:${repoFullName}:${sha}`,
        repoFullName,
        sha,
        observedAt,
        observedAt,
        observedAt,
      ],
    },
    {
      sql: `INSERT INTO session_artifact_links
              (id, session_id, artifact_id, relation, method, evidence,
               is_primary, status, extractor_version, observed_at, created_at)
            VALUES (?, ?, ?, 'created', 'git_push', '{}',
                    1, 'confirmed', 1, ?, ?)`,
      args: [
        `link-commit-${seed.sessionId}`,
        seed.sessionId,
        artifactId,
        observedAt,
        observedAt,
      ],
    },
    ...(seed.costUsd === undefined
      ? []
      : [pricedTokenUsageBatchItem(seed.sessionId, seed.costUsd)]),
  ];
}

function componentBatchItems(
  seed: AgentComponentUsageComponentSeed,
  observedAt: string
): SeedBatchItem[] {
  const kind = seed.kind ?? VERIFIABLE_KIND;
  const harness = seed.harness ?? DEFAULT_HARNESS;
  return [
    {
      sql: `INSERT INTO agent_components
              (id, component_kind, external_id, component_key, name, harness,
               source_url, pack_id, description, resolved_state,
               first_seen_at, last_seen_at, uninstalled_at)
            VALUES (?, ?, ?, ?, ?, ?,
                    ?, ?, ?, 'resolved', ?, ?, ?)`,
      args: [
        seed.id,
        kind,
        `${kind}:${seed.key}`,
        seed.key,
        seed.name,
        harness,
        seed.sourceUrl ?? null,
        seed.packId ?? null,
        seed.name,
        observedAt,
        observedAt,
        seed.uninstalledAt ?? null,
      ],
    },
    ...seed.usage.flatMap((usage) =>
      Array.from({ length: usage.invocations }, (_unused, index) => ({
        sql: `INSERT INTO agent_component_invocations
                (id, session_id, external_invocation_id, component_kind,
                 component_key, raw_name, normalized_name, relationship,
                 invoked_at, sequence, anchor_kind, anchor_value,
                 attribution_status, evidence_class, definition_hash,
                 local_component_id, git_branch, succeeded,
                 created_at, updated_at)
              VALUES (?, ?, ?, ?,
                      ?, ?, ?, '${INVOCATION_RELATIONSHIP}',
                      ?, ?, '${INVOCATION_ANCHOR_KIND}', ?,
                      '${INVOCATION_ATTRIBUTION_STATUS}', '${INVOCATION_EVIDENCE_CLASS}', NULL,
                      ?, '', NULL,
                      ?, ?)`,
        args: [
          `invocation-${usage.sessionId}-${seed.id}-${index}`,
          usage.sessionId,
          `${seed.key}#${index}`,
          kind,
          seed.key,
          seed.key,
          seed.key,
          observedAt,
          index,
          observedAt,
          seed.id,
          observedAt,
          observedAt,
        ],
      }))
    ),
    ...seed.usage.map((usage) => ({
      sql: `INSERT INTO agent_component_session_usage
              (session_id, component_kind, component_key, git_branch,
               agent_component_id, harness, invocations, error_count,
               component_version_hash, first_invoked_at, last_invoked_at,
               started_day)
            VALUES (?, ?, ?, '',
                    ?, ?, ?, 0,
                    NULL, ?, ?, ?)`,
      args: [
        usage.sessionId,
        kind,
        seed.key,
        seed.id,
        harness,
        usage.invocations,
        observedAt,
        observedAt,
        observedAt.slice(0, 10),
      ],
    })),
  ];
}
