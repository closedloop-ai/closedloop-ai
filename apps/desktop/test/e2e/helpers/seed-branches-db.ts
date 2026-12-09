import { createClient } from "@libsql/client";
import type { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link.ts";
import {
  applyDesktopBusyTimeout,
  applyDesktopSeedPragmas,
  branchesDbPath,
  waitForMigrationsApplied,
  waitForTablesPresent,
} from "./desktop-seed-core";
import { closedloopArtifactBatchItems } from "./seed-closedloop-artifact-link";

export function branchArtifactId(sessionId: string): string {
  return `artifact-branch-${sessionId}`;
}

export type ClosedAtOnlyBranchSeed = {
  repoFullName: string;
  branchName: string;
  sessionId: string;
  prNumber: number;
  closedAt: string;
};

export type AdditionalPullRequestSeed = {
  repoFullName: string;
  branchName: string;
  sessionId: string;
  prNumber: number;
  closedAt: string;
};

export type NoPullRequestBranchSeed = {
  repoFullName: string;
  branchName: string;
  sessionId: string;
  activityAt: string;
  canonicalActivityEvidenceJson?: string;
  costUsd?: number;
};

export async function waitForBranchesSchema(
  userDataDir: string,
  timeoutMs = 30_000
): Promise<void> {
  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopBusyTimeout(client);
    await waitForBranchSchema(client, timeoutMs);
  } finally {
    client.close();
  }
}

export async function seedClosedAtOnlySinglePrBranch(
  userDataDir: string,
  seed: ClosedAtOnlyBranchSeed,
  options: {
    schemaTimeoutMs?: number;
    sessionLastActivityAt?: string;
    linkPullRequestArtifact?: boolean;
    linkClosedloopArtifactSlug?: string;
  } = {}
): Promise<void> {
  const dbPath = branchesDbPath(userDataDir);
  const client = createClient({ url: `file:${dbPath}`, intMode: "number" });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForBranchSchema(client, options.schemaTimeoutMs ?? 30_000);

    const artifactId = branchArtifactId(seed.sessionId);
    const now = seed.closedAt;
    const sessionLastActivity =
      options.sessionLastActivityAt ?? new Date().toISOString();
    await client.batch(
      [
        {
          sql: `INSERT INTO sessions
                  (id, status, started_at, ended_at, updated_at,
                   last_activity_at, data_revision)
                VALUES (?, 'completed', ?, ?, ?, ?, 1)`,
          args: [
            seed.sessionId,
            seed.closedAt,
            seed.closedAt,
            seed.closedAt,
            sessionLastActivity,
          ],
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
                VALUES (?, ?, ?, 'authored', 'git_push', '{}',
                        1, 'confirmed', 1, ?, ?)`,
          args: [
            `link-${seed.sessionId}`,
            seed.sessionId,
            artifactId,
            now,
            now,
          ],
        },
        {
          sql: `INSERT INTO pull_requests
                  (id, session_id, pr_url, pr_number, repo_full_name, branch_name,
                   closed_at, observed_at, created_at)
                VALUES (?, ?, ?, ?, ?, ?,
                        ?, ?, ?)`,
          args: [
            `pr-${seed.sessionId}`,
            seed.sessionId,
            `https://github.com/${seed.repoFullName}/pull/${seed.prNumber}`,
            seed.prNumber,
            seed.repoFullName,
            seed.branchName,
            seed.closedAt,
            now,
            now,
          ],
        },
        ...(options.linkPullRequestArtifact
          ? pullRequestArtifactBatchItems(seed, now)
          : []),
        ...(options.linkClosedloopArtifactSlug
          ? closedloopArtifactBatchItems(
              seed,
              now,
              options.linkClosedloopArtifactSlug
            )
          : []),
      ],
      "write"
    );

    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

export async function seedNoPullRequestBranch(
  userDataDir: string,
  seed: NoPullRequestBranchSeed,
  options: {
    branchRelation?: ArtifactRefRelation;
    schemaTimeoutMs?: number;
    sessionLastActivityAt?: string;
  } = {}
): Promise<void> {
  const dbPath = branchesDbPath(userDataDir);
  const client = createClient({ url: `file:${dbPath}`, intMode: "number" });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForBranchSchema(client, options.schemaTimeoutMs ?? 30_000);

    const artifactId = branchArtifactId(seed.sessionId);
    const now = new Date().toISOString();
    const sessionLastActivity = options.sessionLastActivityAt ?? now;

    await client.batch(
      [
        {
          sql: `INSERT INTO sessions
                  (id, status, started_at, ended_at, updated_at,
                   last_activity_at, data_revision)
                VALUES (?, 'completed', ?, ?, ?, ?, 1)`,
          args: [
            seed.sessionId,
            seed.activityAt,
            seed.activityAt,
            seed.activityAt,
            sessionLastActivity,
          ],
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
                VALUES (?, ?, ?, ?, 'git_push', ?,
                        1, 'confirmed', 1, ?, ?)`,
          args: [
            `link-${seed.sessionId}`,
            seed.sessionId,
            artifactId,
            options.branchRelation ?? "authored",
            seed.canonicalActivityEvidenceJson ?? "{}",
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

export type SessionListSeed = {
  sessionId: string;
  name?: string;
  status?: string;
  at?: string;
  endedAt?: string | null;
  lastActivityAt?: string;
  updatedAt?: string;
  awaitingInputSince?: string | null;
  createdAt?: string;
  idle?: boolean;
  cwd?: string | null;
  repoFullName?: string | null;
  estimatedCost?: number | null;
  billingMode?: string | null;
  activityEventAt?: string;
  traceMessageAt?: string;
  cacheWriteTtlSplit?: CacheWriteTtlSplitSeed;
};

export type CacheWriteTtlSplitSeed = {
  ephemeral1h: number;
  ephemeral5m: number;
};

export async function seedSessionsList(
  userDataDir: string,
  sessions: SessionListSeed[],
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const dbPath = branchesDbPath(userDataDir);
  const client = createClient({ url: `file:${dbPath}`, intMode: "number" });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForBranchSchema(client, options.schemaTimeoutMs ?? 30_000);

    const now = new Date().toISOString();
    const batchItems = sessions.flatMap((session) => {
      const at = session.at ?? now;
      const row = sessionRowBatchItem(session, at, now);
      if (session.idle) {
        return [row];
      }
      const items = [row, substantiveToolEventBatchItem(session.sessionId, at)];
      if (session.activityEventAt) {
        items.push(
          substantiveToolEventBatchItem(
            session.sessionId,
            session.activityEventAt,
            "activity-end"
          )
        );
      }
      if (session.traceMessageAt) {
        items.push(
          traceMessageMetadataBatchItem(
            session.sessionId,
            session.traceMessageAt
          )
        );
      }
      if (
        session.estimatedCost !== undefined &&
        session.estimatedCost !== null
      ) {
        items.push(
          pricedTokenUsageBatchItem(
            session.sessionId,
            session.estimatedCost,
            session.cacheWriteTtlSplit
          )
        );
      }
      return items;
    });
    await client.batch(batchItems, "write");

    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

async function waitForBranchSchema(
  client: ReturnType<typeof createClient>,
  timeoutMs: number
): Promise<void> {
  await waitForMigrationsApplied(client, timeoutMs);
}

export function substantiveToolEventBatchItem(
  sessionId: string,
  observedAt: string,
  slot = "substantive"
): { sql: string; args: string[] } {
  return {
    sql: `INSERT INTO events
            (id, session_id, event_type, tool_name, summary, created_at)
          VALUES (?, ?, 'PreToolUse', 'SeedTool', 'Seeded substantive tool invocation', ?)`,
    args: [`event-${slot}-${sessionId}`, sessionId, observedAt],
  };
}

export function pricedTokenUsageBatchItem(
  sessionId: string,
  estimatedCost: number,
  cacheWriteTtlSplit?: CacheWriteTtlSplitSeed
): { sql: string; args: Array<string | number | null> } {
  return {
    sql: `INSERT INTO token_usage
            (session_id, model, input_tokens, output_tokens, cost_usd_estimated,
             cache_write_tokens, cache_write_5m_tokens, cache_write_1h_tokens)
          VALUES (?, 'seed-model', 1000, 500, ?, ?, ?, ?)`,
    args: [
      sessionId,
      estimatedCost,
      cacheWriteTtlSplit
        ? cacheWriteTtlSplit.ephemeral5m + cacheWriteTtlSplit.ephemeral1h
        : 0,
      cacheWriteTtlSplit?.ephemeral5m ?? null,
      cacheWriteTtlSplit?.ephemeral1h ?? null,
    ],
  };
}

function traceMessageMetadataBatchItem(
  sessionId: string,
  traceMessageAt: string
): { sql: string; args: Array<string | number> } {
  return {
    sql: "UPDATE sessions SET metadata = ? WHERE id = ?",
    args: [
      JSON.stringify({
        messages: [
          { model: "seed-model", role: "assistant", timestamp: traceMessageAt },
        ],
      }),
      sessionId,
    ],
  };
}

export const FUTURE_MIGRATION_NAME = "9999_from_the_future";

export async function seedFutureMigrationRow(
  userDataDir: string,
  timeoutMs = 30_000
): Promise<void> {
  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopBusyTimeout(client);
    await waitForTablesPresent(client, ["_desktop_migrations"], timeoutMs);
    await client.execute({
      sql: `INSERT OR REPLACE INTO "_desktop_migrations" ("name", "checksum", "applied_at")
            VALUES (?, ?, ?)`,
      args: [FUTURE_MIGRATION_NAME, "f".repeat(64), new Date().toISOString()],
    });
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

function pullRequestArtifactBatchItems(
  seed: ClosedAtOnlyBranchSeed,
  observedAt: string
): Array<{ sql: string; args: Array<string | number> }> {
  const artifactId = `artifact-pr-${seed.sessionId}`;
  return [
    {
      sql: `INSERT INTO artifacts
              (id, identity_key, kind, repo_full_name, branch_name, pr_number,
               url, title, created_at, last_seen_at, observed_at)
            VALUES (?, ?, 'pull_request', ?, ?, ?,
                    ?, ?, ?, ?, ?)`,
      args: [
        artifactId,
        `pull_request:${seed.repoFullName}:${seed.prNumber}`,
        seed.repoFullName,
        seed.branchName,
        seed.prNumber,
        `https://github.com/${seed.repoFullName}/pull/${seed.prNumber}`,
        `Seeded PR #${seed.prNumber}`,
        observedAt,
        observedAt,
        observedAt,
      ],
    },
    {
      sql: `INSERT INTO session_artifact_links
              (id, session_id, artifact_id, relation, method, evidence,
               is_primary, status, extractor_version, observed_at, created_at)
            VALUES (?, ?, ?, 'created', 'harness_pr_link', '{}',
                    0, 'confirmed', 1, ?, ?)`,
      args: [
        `link-pr-${seed.sessionId}`,
        seed.sessionId,
        artifactId,
        observedAt,
        observedAt,
      ],
    },
  ];
}

export type SessionPrLinkSeed = {
  sessionId: string;
  repoFullName: string;
  prNumber: number;
  relation: "created" | "referenced" | "reviewed";
  method?: string;
};

export async function seedSessionPullRequestLinks(
  userDataDir: string,
  links: SessionPrLinkSeed[],
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForBranchSchema(client, options.schemaTimeoutMs ?? 30_000);

    const now = new Date().toISOString();
    const batchItems = links.flatMap((link) => {
      const identityKey = `pr:${link.repoFullName}:${link.prNumber}`;
      const artifactId = `artifact-pr-${link.repoFullName.replace("/", "-")}-${link.prNumber}`;
      return [
        {
          sql: `INSERT OR IGNORE INTO artifacts
                  (id, identity_key, kind, repo_full_name, pr_number, url, title,
                   created_at, last_seen_at, observed_at)
                VALUES (?, ?, 'pull_request', ?, ?, ?, ?, ?, ?, ?)`,
          args: [
            artifactId,
            identityKey,
            link.repoFullName,
            link.prNumber,
            `https://github.com/${link.repoFullName}/pull/${link.prNumber}`,
            `Seeded PR #${link.prNumber}`,
            now,
            now,
            now,
          ],
        },
        {
          sql: `INSERT INTO session_artifact_links
                  (id, session_id, artifact_id, relation, method, evidence,
                   is_primary, status, extractor_version, observed_at, created_at)
                VALUES (?, ?, ?, ?, ?, '{}', 0, 'confirmed', 1, ?, ?)`,
          args: [
            `link-pr-${link.sessionId}-${link.prNumber}`,
            link.sessionId,
            artifactId,
            link.relation,
            link.method ?? "url_in_message",
            now,
            now,
          ],
        },
      ];
    });
    await client.batch(batchItems, "write");
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

function sessionRowBatchItem(
  session: SessionListSeed,
  at: string,
  now: string
) {
  return {
    sql: `INSERT INTO sessions
            (id, name, status, started_at, ended_at, updated_at,
             last_activity_at, awaiting_input_since, cwd, repo_full_name,
             cost_usd_estimated, billing_mode, created_at, data_revision)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    args: [
      session.sessionId,
      session.name ?? null,
      session.status ?? "inactive",
      at,
      session.endedAt === undefined ? at : session.endedAt,
      session.updatedAt ?? at,
      session.lastActivityAt ?? now,
      session.awaitingInputSince ?? null,
      session.cwd ?? null,
      session.repoFullName ?? null,
      session.estimatedCost ?? null,
      session.billingMode ?? null,
      session.createdAt ?? null,
    ],
  };
}

export async function seedAdditionalPullRequest(
  userDataDir: string,
  seed: AdditionalPullRequestSeed
): Promise<void> {
  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopSeedPragmas(client);
    await client.execute({
      sql: `INSERT INTO pull_requests
              (id, session_id, pr_url, pr_number, repo_full_name, branch_name,
               closed_at, observed_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        `pr-${seed.sessionId}-${seed.prNumber}`,
        seed.sessionId,
        `https://github.com/${seed.repoFullName}/pull/${seed.prNumber}`,
        seed.prNumber,
        seed.repoFullName,
        seed.branchName,
        seed.closedAt,
        seed.closedAt,
        seed.closedAt,
      ],
    });
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}
