import type { SyncedActivitySegmentRow } from "@repo/api/src/types/agent-session";
import type { BranchRow } from "@repo/api/src/types/branch";
import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import { BranchMetricAvailability } from "@repo/api/src/types/branch-metrics";
import { branchCostEvidenceFixedRowBytes } from "@repo/api/src/types/branch-usage";
import { GitHubPRState } from "@repo/api/src/types/github";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import type { SyncedAgentSession } from "../src/main/agent-sync/agent-session-sync-contract.js";
import type { BranchSyncSource } from "../src/main/branch/shared-branches-api.js";
import { ACTIVITY_CLASSIFIER_VERSION } from "../src/main/collectors/parsing/activity-segment-classifier.js";
import type {
  BranchCanonicalActivityReadRequest,
  BranchCanonicalActivityRow,
} from "../src/main/database/branch-activity-read.js";
import { createBranchMetricEventEvidenceMethods } from "../src/main/database/branch-metric-event-provenance.js";
import type { BranchPrRow } from "../src/main/database/branch-reads.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";

export type CannedRows = {
  links?: Record<string, unknown>[];
  prs?: Record<string, unknown>[];
  commits?: Record<string, unknown>[];
  tokenAgg?: Record<string, unknown>[];
  usageTokens?: Record<string, unknown>[];
  usageEvents?: Record<string, unknown>[];
  branchCounts?: Record<string, unknown>[];
  activitySegments?: Record<string, unknown>[];
  lifecycleEvents?: Record<string, unknown>[];
  sessionTokens?: Record<string, unknown>[];
  sessions?: SyncedAgentSession[];
  canonicalActivity?: BranchCanonicalActivityRow[];
};

type CannedUsageEventRow = {
  [column: string]: unknown;
  event_row_id: string;
  event_fingerprint: string;
};

export const SQL_SECRET = /SELECT|secret/;
export const KIND_BRANCH_RE = /kind = 'branch'/;
export const EVENT_WINDOW_START_RE = /te\.created_at >= \$1/;

export function makeSource(
  rows: CannedRows,
  onQuery?: (sql: string, parameters?: readonly unknown[]) => void
): BranchSyncSource {
  const sessionArtifactLink = {
    findMany: (args?: {
      distinct?: string[];
      where?: {
        artifact?: {
          branchName?: unknown;
          repoFullName?: string | null;
        };
      };
    }) => {
      onQuery?.("links");
      let mapped = (rows.links ?? []).map((r) => ({
        sessionId: r.session_id,
        isPrimary: r.is_primary,
        observedAt: r.observed_at,
        artifact: {
          repoFullName: r.repo_full_name,
          branchName: r.branch_name,
          firstPushedAt:
            r.has_local_publication === false
              ? null
              : (r.first_pushed_at ?? r.observed_at),
          artifactLinks: [],
        },
        session: {
          lastActivityAt: r.last_activity_at ?? null,
          endedAt: r.activity_at ?? null,
          name: r.session_name ?? null,
          startedAt: null,
          billingMode: r.billing_mode ?? null,
          userId: r.user_id ?? null,
        },
      }));
      const wantBranch = args?.where?.artifact?.branchName;
      if (typeof wantBranch === "string") {
        const wantRepo = args?.where?.artifact?.repoFullName ?? null;
        mapped = mapped.filter(
          (m) =>
            m.artifact.branchName === wantBranch &&
            (m.artifact.repoFullName ?? null) === wantRepo
        );
      }
      if (args?.distinct?.includes("sessionId")) {
        const seen = new Set<unknown>();
        return Promise.resolve(
          mapped.filter((m) => {
            if (seen.has(m.sessionId)) {
              return false;
            }
            seen.add(m.sessionId);
            return true;
          })
        );
      }
      return Promise.resolve(mapped);
    },
  };
  const artifact = {
    findMany: () => Promise.resolve([]),
  };
  const pullRequest = {
    findMany: () => {
      onQuery?.("prs");
      return Promise.resolve(
        (rows.prs ?? []).map((r) => ({
          repoFullName: r.repo_full_name,
          branchName: r.branch_name,
          prNumber: r.pr_number ?? null,
          prUrl: r.pr_url,
          title: r.title ?? null,
          closedAt: r.closed_at ?? null,
          openedAt: r.opened_at ?? null,
          observedAt: r.observed_at ?? null,
        }))
      );
    },
  };
  const mapUsageTokenRows = (withBilling: boolean) => {
    onQuery?.("usageTokens");
    const linkSet = new Set(
      (rows.links ?? []).map((r) => r.session_id as string)
    );
    const billingBySession = new Map<string, string | null>();
    const startBySession = new Map<string, string | null>();
    for (const l of rows.links ?? []) {
      const sid = l.session_id as string;
      if (withBilling && !billingBySession.has(sid)) {
        billingBySession.set(sid, (l.billing_mode as string) ?? null);
      }
      if (!startBySession.has(sid)) {
        startBySession.set(sid, (l.activity_at as string) ?? null);
      }
    }
    return (rows.usageTokens ?? [])
      .filter((r) => linkSet.has(r.session_id as string))
      .map((r) => ({
        session_id: r.session_id,
        model: r.model,
        input_tokens: r.input_tokens,
        output_tokens: r.output_tokens,
        cache_read_tokens: r.cache_read_tokens,
        cache_write_tokens: r.cache_write_tokens,
        cache_write_5m_tokens: r.cache_write_5m_tokens ?? null,
        cache_write_1h_tokens: r.cache_write_1h_tokens ?? null,
        ...(withBilling
          ? {
              billing_mode:
                billingBySession.get(r.session_id as string) ?? null,
            }
          : {}),
        created_at: r.created_at ?? null,
        session_started_at:
          (r.session_started_at as string | null | undefined) ??
          (r.created_at as string | null | undefined) ??
          startBySession.get(r.session_id as string) ??
          null,
        cost_usd_estimated: r.cost_usd_estimated ?? null,
      }));
  };
  const passthroughReads: [
    string,
    (canned: CannedRows) => Record<string, unknown>[],
  ][] = [
    ["FROM session_activity_segments", (c) => c.activitySegments ?? []],
    ["pr_branch AS (", (c) => c.lifecycleEvents ?? []],
    ["branch_session_counts AS (", (c) => c.sessionTokens ?? []],
    ["kind = 'commit'", (c) => c.commits ?? []],
    ["FROM pull_requests", (c) => c.prs ?? []],
    ["GROUP BY l.repo_full_name", (c) => c.tokenAgg ?? []],
    ["GROUP BY session_id", (c) => c.branchCounts ?? []],
    ["latest_push_observed_at", (c) => cannedBranchLinkRawRows(c.links ?? [])],
    ["has_push_link", (c) => cannedBranchKeyRawRows(c.links ?? [])],
  ];
  const queryRaw = (sql: string, ...parameters: unknown[]) => {
    onQuery?.(sql, parameters);
    if (sql.includes("canonical_outside_events AS")) {
      return Promise.resolve(
        (rows.activitySegments ?? []).map((row, index) => ({
          row_kind: "segment",
          segment_id: String(row.id ?? `segment-${index + 1}`),
          session_id: row.session_id,
          phase: row.phase,
          sort_start_ms: Number(row.start_ms),
          start_ms: String(row.start_ms),
          end_ms: String(row.end_ms),
          confidence: row.confidence,
          event_side: null,
          representative_occurred_at: null,
          source_event_count: null,
          valid_cost_event_count: null,
          positive_cost_event_count: null,
          invalid_cost_value_present: null,
          cost_micro_cents: null,
          input_tokens: null,
          output_tokens: null,
          cache_read_tokens: null,
          cache_write_tokens: null,
          token_counts_invalid: null,
        }))
      );
    }
    if (sql.includes("FROM token_events")) {
      const eventRows = (rows.usageEvents ?? []).map<CannedUsageEventRow>(
        (row, index) => ({
          ...row,
          event_row_id: String(index + 1),
          event_fingerprint: `fingerprint-${index + 1}`,
        })
      );
      if (sql.includes("WITH evidence_size AS MATERIALIZED")) {
        const retainedBytes = eventRows.reduce(
          (total, row) =>
            total +
            Buffer.byteLength(
              `${String(row.source_identity ?? "")}${String(row.cost_summary ?? "")}`
            ) +
            branchCostEvidenceFixedRowBytes,
          0
        );
        return Promise.resolve(
          eventRows.map((row) => ({
            event_row_id: row.event_row_id,
            event_fingerprint: row.event_fingerprint,
            source_identity: row.source_identity ?? null,
            cost_summary: row.cost_summary ?? null,
            evidence_count: eventRows.length,
            retained_bytes: retainedBytes,
          }))
        );
      }
      return Promise.resolve(eventRows);
    }
    for (const [fragment, build] of passthroughReads) {
      if (sql.includes(fragment)) {
        return Promise.resolve(build(rows));
      }
    }
    if (sql.includes("FROM token_usage tu")) {
      return Promise.resolve(mapUsageTokenRows(sql.includes("s.billing_mode")));
    }
    throw new Error(`unexpected SQL in test: ${sql.slice(0, 60)}`);
  };
  const sessions = rows.sessions;
  const syncSource = sessions
    ? {
        loadSyncedSessions: (ids: string[]) =>
          sessions.filter((session) => ids.includes(session.externalSessionId)),
      }
    : undefined;
  const client = {
    sessionArtifactLink,
    artifact,
    pullRequest,
    $queryRawUnsafe: queryRaw,
  };
  const prisma = {
    client,
    read: (read: (reader: typeof client) => Promise<unknown>) => read(client),
  } as unknown as DesktopPrisma;
  return {
    prisma,
    ...createBranchMetricEventEvidenceMethods(prisma),
    readBranchCanonicalActivityRows: (
      request: BranchCanonicalActivityReadRequest
    ) => {
      const branchKeys = request.branchKeys;
      onQuery?.(
        "canonicalActivity",
        branchKeys.flatMap((key) => [key.repoFullName, key.branchName])
      );
      const wanted = new Set(
        branchKeys.map(
          (key) => `${key.repoFullName ?? ""}\u0000${key.branchName}`
        )
      );
      return Promise.resolve(
        (rows.canonicalActivity ?? []).filter((row) =>
          wanted.has(`${row.repoFullName ?? ""}\u0000${row.branchName}`)
        )
      );
    },
    syncSource,
  } as unknown as BranchSyncSource;
}

export const syncedSession = (
  over: Partial<SyncedAgentSession> & { externalSessionId: string }
): SyncedAgentSession =>
  ({
    name: null,
    status: "completed",
    harness: "claude",
    model: "claude-sonnet-4-5",
    startedAt: "2026-06-10T10:00:00.000Z",
    updatedAt: "2026-06-10T10:00:00.000Z",
    endedAt: null,
    metadata: null,
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...over,
  }) as SyncedAgentSession;

const throwSecret = () => {
  throw new Error("SELECT secret_column FROM secret_table");
};
export const throwingSource = {
  prisma: {
    client: new Proxy(
      {},
      {
        get: (_target, prop) =>
          prop === "$queryRawUnsafe" ? throwSecret : { findMany: throwSecret },
      }
    ),
  },
} as unknown as BranchSyncSource;

const throwDbHostExited = () => {
  throw new Error("db-host exited (code: 1)");
};
export const dbHostLifecycleThrowingSource = {
  prisma: {
    client: new Proxy(
      {},
      {
        get: (_target, prop) =>
          prop === "$queryRawUnsafe"
            ? throwDbHostExited
            : { findMany: throwDbHostExited },
      }
    ),
  },
} as unknown as BranchSyncSource;

export const link = (over: Record<string, unknown>) => ({
  repo_full_name: "acme/web",
  branch_name: "feature/x",
  session_id: "s1",
  session_name: null,
  is_primary: true,
  observed_at: "2026-06-10T10:00:00.000Z",
  activity_at: "2026-06-10T10:00:00.000Z",
  has_local_publication: true,
  ...over,
});

export const commit = (over: Record<string, unknown>) => ({
  repo_full_name: "acme/web",
  branch_name: "feature/x",
  sha: "abc1234def5678",
  committed_at: "2026-06-12T08:00:00.000Z",
  message: "Do the thing",
  ...over,
});

export const canonicalActivity = (
  over: Partial<BranchCanonicalActivityRow> = {}
): BranchCanonicalActivityRow => ({
  repoFullName: "acme/web",
  branchName: "feature/x",
  sourceEventId: "monitored:activity-1",
  occurredAt: "2026-06-10T10:00:00.000Z",
  completeness: BranchActivityEvidenceCompleteness.Complete,
  ...over,
});

export const eventFromToken = (
  sessionId: string,
  createdAt: string | null,
  inputTokens: number,
  outputTokens: number,
  cost: number | null = null
) => ({
  session_id: sessionId,
  model: "unknown-model",
  input_tokens: inputTokens,
  output_tokens: outputTokens,
  cache_read_tokens: 0,
  cache_write_tokens: 0,
  billing_mode: null,
  created_at: createdAt,
  session_started_at: createdAt,
  cost_usd_estimated: cost,
});

export const lifecycleEvent = (over: Record<string, unknown>) => ({
  link_id: "lifecycle-link",
  repo_full_name: "acme/web",
  branch_name: "feature/x",
  session_id: "s1",
  session_started_at: "2026-06-10T10:00:00.000Z",
  session_ended_at: "2026-06-10T11:00:00.000Z",
  ...over,
});

export function openPullRequestRow(prUrl = "https://gh/acme/web/pull/42") {
  return {
    repo_full_name: "acme/web",
    branch_name: "feature/x",
    pr_number: 42,
    pr_url: prUrl,
    title: "Feature X",
    opened_at: "2026-06-10T10:20:00.000Z",
    closed_at: null,
    observed_at: "2026-06-10T10:20:00.000Z",
  };
}

export function phaseProjectionRows(): CannedRows {
  return {
    links: [link({ branch_name: "feature/x", session_id: "s1" })],
    prs: [openPullRequestRow()],
    tokenAgg: [
      {
        repo_full_name: "acme/web",
        branch_name: "feature/x",
        model: "claude-sonnet-4-5",
        input_tokens: 600,
        output_tokens: 300,
        cache_read_tokens: 60,
        cache_write_tokens: 30,
        raw_cost_usd_estimated: 0.9,
        cost_usd_estimated: 0.9,
      },
    ],
    sessionTokens: [
      {
        session_id: "s1",
        branch_count: 1,
        input_tokens: 600,
        output_tokens: 300,
        cache_read_tokens: 60,
        cache_write_tokens: 30,
        cost_usd_estimated: 0.9,
        even_split_cost_usd: 0.9,
      },
    ],
    lifecycleEvents: [
      lifecycleEvent({
        link_id: "branch-build",
        relation: ArtifactRefRelation.Created,
        method: "git_push",
        target_kind: ArtifactRefTargetKind.Branch,
        observed_at: "2026-06-10T10:05:00.000Z",
      }),
      lifecycleEvent({
        link_id: "pr-created",
        relation: ArtifactRefRelation.Created,
        method: "gh_pr_create",
        target_kind: ArtifactRefTargetKind.PullRequest,
        observed_at: "2026-06-10T10:20:00.000Z",
      }),
      lifecycleEvent({
        link_id: "pr-feedback",
        relation: ArtifactRefRelation.Reviewed,
        method: ArtifactRefMethod.PrReviewFeedbackCommand,
        target_kind: ArtifactRefTargetKind.PullRequest,
        observed_at: "2026-06-10T10:40:00.000Z",
      }),
      lifecycleEvent({
        link_id: "branch-rework",
        relation: ArtifactRefRelation.Output,
        method: "git_push",
        target_kind: ArtifactRefTargetKind.Branch,
        observed_at: "2026-06-10T10:50:00.000Z",
      }),
    ],
    sessions: [
      syncedSession({
        externalSessionId: "s1",
        startedAt: "2026-06-10T10:00:00.000Z",
        endedAt: "2026-06-10T11:00:00.000Z",
        tokenUsageByModel: [
          {
            model: "claude-sonnet-4-5",
            inputTokens: 600,
            outputTokens: 300,
            cacheReadTokens: 60,
            cacheWriteTokens: 30,
            estimatedCostUsd: 0.9,
          },
        ],
        activitySegmentRows: [
          phaseActivitySegment("plan", "10:00", "10:20"),
          phaseActivitySegment("other", "10:20", "10:45"),
          phaseActivitySegment("idle", "10:45", "11:00"),
        ],
        tokenEvents: [
          phaseTokenEvent("build", "10:05"),
          phaseTokenEvent("review", "10:40"),
          phaseTokenEvent("rework", "10:50"),
        ],
      }),
    ],
  };
}

export function almostEqual(actual: number, expected: number): boolean {
  return Math.abs(actual - expected) < 0.000_000_001;
}

export function sumStackCost(
  stacks: readonly { estimatedCostUsd: number }[]
): number {
  return stacks.reduce((sum, stack) => sum + stack.estimatedCostUsd, 0);
}

function phaseActivitySegment(
  phase: string,
  start: string,
  end: string
): SyncedActivitySegmentRow {
  return {
    phase,
    startMs: Date.parse(`2026-06-10T${start}:00.000Z`),
    endMs: Date.parse(`2026-06-10T${end}:00.000Z`),
    confidence: 0.9,
    evidenceLayers: [],
    version: ACTIVITY_CLASSIFIER_VERSION,
  };
}

function phaseTokenEvent(externalEventId: string, time: string) {
  return {
    externalEventId,
    model: "claude-sonnet-4-5",
    inputTokens: 200,
    outputTokens: 100,
    cacheReadTokens: 20,
    cacheWriteTokens: 10,
    estimatedCostUsd: 0.3,
    createdAt: `2026-06-10T${time}:00.000Z`,
  };
}

export function makeBranchRowFixture(
  over: Partial<BranchRow> & { id: string }
): BranchRow {
  const lastActivityAt = over.lastActivityAt ?? "2026-06-10T12:00:00.000Z";
  return {
    branchName: `feature/${over.id}`,
    baseBranch: null,
    repoFullName: "acme/web",
    owner: "alice",
    status: BranchStatus.Open,
    prNumber: null,
    prTitle: null,
    prState: null,
    prUrl: null,
    multiPrWarning: false,
    checksStatus: null,
    checksPassed: null,
    checksTotal: null,
    reviewDecision: null,
    ahead: null,
    behind: null,
    additions: null,
    deletions: null,
    filesChanged: null,
    estimatedCostUsd: null,
    lastActivityAt,
    canonicalLastActiveAt: {
      state: BranchMetricAvailability.Complete,
      value: lastActivityAt,
    },
    sessionIds: [],
    ...over,
  };
}

export type RawQueryClient = {
  $queryRawUnsafe: (sql: string, ...values: unknown[]) => unknown;
};

export function rawQueryClientOf(source: BranchSyncSource): RawQueryClient {
  return (source as unknown as { prisma: { client: RawQueryClient } }).prisma
    .client;
}

export function makeBranchPrRowFixture(): BranchPrRow {
  return {
    repoFullName: "acme/web",
    branchName: "feature/merged-branch",
    prNumber: 1,
    prUrl: null,
    title: null,
    state: GitHubPRState.Merged,
    isDraft: false,
    mergedAt: "2026-08-01T00:00:00.000Z",
    closedAt: "2026-08-01T00:00:00.000Z",
    openedAt: "2026-07-30T00:00:00.000Z",
    observedAt: "2026-08-01T01:00:00.000Z",
    linesAdded: 10,
    linesRemoved: 2,
    filesChanged: 1,
  };
}

function cannedBranchLinkRawRows(
  links: Record<string, unknown>[]
): Record<string, unknown>[] {
  return links.map((row) => ({
    session_id: row.session_id,
    is_primary: row.is_primary,
    observed_at: row.observed_at,
    repo_full_name: row.repo_full_name,
    branch_name: row.branch_name,
    first_pushed_at:
      row.has_local_publication === false
        ? null
        : (row.first_pushed_at ?? row.observed_at),
    last_activity_at: row.last_activity_at ?? null,
    ended_at: row.activity_at ?? null,
    session_name: row.session_name ?? null,
    started_at: null,
    user_id: row.user_id ?? null,
    latest_push_observed_at: null,
  }));
}

function cannedBranchKeyRawRows(
  links: Record<string, unknown>[]
): Record<string, unknown>[] {
  const seen = new Set<string>();
  const keys: Record<string, unknown>[] = [];
  for (const row of links) {
    const dedupeKey = JSON.stringify([row.repo_full_name, row.branch_name]);
    if (seen.has(dedupeKey)) {
      continue;
    }
    seen.add(dedupeKey);
    keys.push({
      repo_full_name: row.repo_full_name,
      branch_name: row.branch_name,
      first_pushed_at:
        row.has_local_publication === false
          ? null
          : (row.first_pushed_at ?? row.observed_at),
      has_push_link: 0,
    });
  }
  return keys;
}
