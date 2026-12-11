import { createClient } from "@libsql/client";
import {
  applyDesktopSeedPragmas,
  branchesDbPath,
  type SeedClient,
  waitForMigrationsApplied,
} from "./desktop-seed-core";
import {
  pricedTokenUsageBatchItem,
  substantiveToolEventBatchItem,
} from "./seed-branches-db";

async function waitForLocPerDollarSchema(
  client: SeedClient,
  timeoutMs: number
): Promise<void> {
  await waitForMigrationsApplied(client, timeoutMs);
}

export type SharedSessionBranchSeed = {
  branchId: string;
  branchName: string;
  prNumber: number;
  mergedAt: string;
};

export type SharedSessionLocPerDollarSeed = {
  repoFullName: string;
  sessionId: string;
  costUsd: number;
  branches: readonly [SharedSessionBranchSeed, SharedSessionBranchSeed];
};

export async function seedSharedSessionLocPerDollarBranches(
  userDataDir: string,
  seed: SharedSessionLocPerDollarSeed,
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const dbPath = branchesDbPath(userDataDir);
  const client = createClient({ url: `file:${dbPath}`, intMode: "number" });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForLocPerDollarSchema(client, options.schemaTimeoutMs ?? 30_000);

    const endedAt = new Date();
    const earliestMergeAt = Math.min(
      ...seed.branches.map((branch) => Date.parse(branch.mergedAt))
    );
    const startedAt = new Date(earliestMergeAt - 60 * 60 * 1000);
    const startedAtIso = startedAt.toISOString();
    const observedAt = endedAt.toISOString();
    await client.batch(
      [
        {
          sql: `INSERT INTO sessions
                  (id, status, started_at, ended_at, updated_at,
                   last_activity_at, data_revision)
                VALUES (?, 'completed', ?, ?, ?, ?, 1)`,
          args: [
            seed.sessionId,
            startedAtIso,
            observedAt,
            observedAt,
            observedAt,
          ],
        },
        substantiveToolEventBatchItem(seed.sessionId, startedAtIso, "start"),
        substantiveToolEventBatchItem(seed.sessionId, observedAt, "end"),
        {
          sql: `INSERT INTO session_activity_segments
                  (id, session_id, phase, start_ms, end_ms, confidence,
                   evidence_layers, version, work_item_ref, subagent_id, observed_at)
                VALUES (?, ?, 'implement', ?, ?, 1,
                        '[]', 1, NULL, NULL, ?)`,
          args: [
            `${seed.sessionId}-segment-build`,
            seed.sessionId,
            startedAt.getTime(),
            endedAt.getTime() + 1,
            observedAt,
          ],
        },
        {
          sql: `INSERT INTO token_events
                  (session_id, transport_id, model, created_at,
                   input_tokens, output_tokens, cache_read_tokens,
                   cache_write_tokens, cost_usd_estimated)
                VALUES (?, ?, 'seed-model', ?, 1000, 500, 0, 0, ?)`,
          args: [
            seed.sessionId,
            `${seed.sessionId}-canonical-cost`,
            observedAt,
            seed.costUsd,
          ],
        },
        ...seed.branches.flatMap((branch) =>
          sharedSessionBranchBatchItems(seed, branch, observedAt)
        ),
        pricedTokenUsageBatchItem(seed.sessionId, seed.costUsd),
      ],
      "write"
    );

    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

function sharedSessionBranchBatchItems(
  seed: SharedSessionLocPerDollarSeed,
  branch: SharedSessionBranchSeed,
  observedAt: string
): Array<{ sql: string; args: Array<string | number> }> {
  const artifactId = `artifact-branch-${branch.branchId}`;
  const pushObservedAt = new Date(
    Date.parse(branch.mergedAt) - 30 * 60 * 1000
  ).toISOString();
  return [
    {
      sql: `INSERT INTO artifacts
              (id, identity_key, kind, repo_full_name, branch_name,
               created_at, last_seen_at, observed_at)
            VALUES (?, ?, 'branch', ?, ?,
                    ?, ?, ?)`,
      args: [
        artifactId,
        `branch:${seed.repoFullName}:${branch.branchName}`,
        seed.repoFullName,
        branch.branchName,
        observedAt,
        observedAt,
        observedAt,
      ],
    },
    {
      sql: `INSERT INTO artifacts
              (id, identity_key, kind, repo_full_name, branch_name, pr_number,
               url, title, created_at, last_seen_at, observed_at)
            VALUES (?, ?, 'pull_request', ?, ?, ?,
                    ?, ?, ?, ?, ?)`,
      args: [
        `artifact-pr-${branch.branchId}`,
        `pull_request:${seed.repoFullName}:${branch.prNumber}`,
        seed.repoFullName,
        branch.branchName,
        branch.prNumber,
        `https://github.com/${seed.repoFullName}/pull/${branch.prNumber}`,
        `Seeded merged PR #${branch.prNumber}`,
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
        `link-${branch.branchId}`,
        seed.sessionId,
        artifactId,
        pushObservedAt,
        pushObservedAt,
      ],
    },
    {
      sql: `INSERT INTO pull_requests
              (id, session_id, pr_url, pr_number, repo_full_name, branch_name,
               opened_at, closed_at, observed_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?)`,
      args: [
        `pr-${branch.branchId}`,
        seed.sessionId,
        `https://github.com/${seed.repoFullName}/pull/${branch.prNumber}`,
        branch.prNumber,
        seed.repoFullName,
        branch.branchName,
        new Date(Date.parse(branch.mergedAt) - 60 * 60 * 1000).toISOString(),
        branch.mergedAt,
        observedAt,
        observedAt,
      ],
    },
  ];
}

export type SessionDetailLocPerDollarSeed = {
  sessionId: string;
  repoFullName: string;
  branchName: string;
  costUsd?: number;
};

export async function seedSessionDetailLocPerDollarBranch(
  userDataDir: string,
  seed: SessionDetailLocPerDollarSeed,
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const dbPath = branchesDbPath(userDataDir);
  const client = createClient({ url: `file:${dbPath}`, intMode: "number" });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForLocPerDollarSchema(client, options.schemaTimeoutMs ?? 30_000);

    const now = new Date().toISOString();
    const artifactId = `artifact-branch-loc-${seed.sessionId}`;
    await client.batch(
      [
        {
          sql: `INSERT INTO sessions
                  (id, status, started_at, ended_at, updated_at,
                   last_activity_at, data_revision)
                VALUES (?, 'completed', ?, ?, ?, ?, 1)`,
          args: [seed.sessionId, now, now, now, now],
        },
        substantiveToolEventBatchItem(seed.sessionId, now),
        {
          sql: `INSERT INTO artifacts
                  (id, identity_key, kind, repo_full_name, branch_name,
                   created_at, last_seen_at, observed_at)
                VALUES (?, ?, 'branch', ?, ?,
                        ?, ?, ?)`,
          args: [
            artifactId,
            `branch:${seed.repoFullName}:${seed.branchName}`,
            seed.repoFullName,
            seed.branchName,
            now,
            now,
            now,
          ],
        },
        {
          sql: `INSERT INTO session_artifact_links
                  (id, session_id, artifact_id, relation, method, evidence,
                   is_primary, status, extractor_version, observed_at, created_at)
                VALUES (?, ?, ?, 'created', 'git_push', '{}',
                        1, 'confirmed', 1, ?, ?)`,
          args: [
            `link-loc-${seed.sessionId}`,
            seed.sessionId,
            artifactId,
            now,
            now,
          ],
        },
        ...(seed.costUsd === undefined
          ? []
          : [pricedTokenUsageBatchItem(seed.sessionId, seed.costUsd)]),
      ],
      "write"
    );

    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}
