import type { BranchSession } from "@repo/api/src/types/branch";
import {
  aggregateBranchCostCompleteness,
  type BranchCostCompletenessResult,
  type BranchCostEvidenceContribution,
} from "@repo/api/src/types/branch-usage";
import type { HarnessType } from "@repo/api/src/types/compute-target";
import {
  TokenCostBasis,
  TokenCostCompleteness,
  TokenSourceIdentityAvailability,
  TokenSourceIdentityUnavailableReason,
} from "@repo/api/src/types/token-cost-provenance";
import { attributeBranchSessionActivity } from "../activity-attribution";
import {
  type BranchActivityRollup,
  rollupBranchActivity,
} from "../activity-rollup";
import { MERGED_TRACE_IDLE_THRESHOLD_MS } from "../merged-trace";

export const CROSS_SURFACE_REPO_FULL_NAME = "acme/parity";
export const CROSS_SURFACE_BRANCH_NAME = "feature/cross-surface-parity";

export const CROSS_SURFACE_SECOND_BRANCH_NAME =
  "feature/cross-surface-parity-secondary";
export const CROSS_SURFACE_BOUNDED_START = "2026-06-15T10:04:00.000Z";
export const CROSS_SURFACE_BOUNDED_END = "2099-01-01T00:00:00.000Z";

export const CROSS_SURFACE_MULTI_BRANCH_SESSION_ID = "parity-session-beta";

export const CROSS_SURFACE_USER_A = "parity-user-a";
export const CROSS_SURFACE_USER_B = "parity-user-b";

export type ParityTokenUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number;
};

export type ParitySessionSpec = {
  externalSessionId: string;
  userId: string;
  harness: HarnessType;
  model: string;
  startedAt: string;
  endedAt: string;
  usage: ParityTokenUsage;
  branchCount?: number;
};

export const CROSS_SURFACE_SESSIONS: readonly ParitySessionSpec[] = [
  {
    externalSessionId: "parity-session-alpha",
    userId: CROSS_SURFACE_USER_A,
    harness: "claude",
    model: "claude-sonnet-4-6",
    startedAt: "2026-06-15T10:00:00.000Z",
    endedAt: "2026-06-15T10:20:00.000Z",
    usage: {
      inputTokens: 100,
      outputTokens: 200,
      cacheReadTokens: 300,
      cacheWriteTokens: 40,
      estimatedCostUsd: 0.5,
    },
  },
  {
    externalSessionId: CROSS_SURFACE_MULTI_BRANCH_SESSION_ID,
    userId: CROSS_SURFACE_USER_B,
    harness: "codex",
    model: "gpt-5.5",
    startedAt: "2026-06-15T10:05:00.000Z",
    endedAt: "2026-06-15T10:15:00.000Z",
    usage: {
      inputTokens: 50,
      outputTokens: 80,
      cacheReadTokens: 120,
      cacheWriteTokens: 10,
      estimatedCostUsd: 0.25,
    },
    branchCount: 2,
  },
  {
    externalSessionId: "parity-session-gamma",
    userId: CROSS_SURFACE_USER_A,
    harness: "claude",
    model: "claude-haiku-4-5-20251001",
    startedAt: "2026-06-15T10:40:00.000Z",
    endedAt: "2026-06-15T10:45:00.000Z",
    usage: {
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostUsd: 0.25,
    },
  },
];

export const CROSS_SURFACE_PR = {
  number: 4242,
  state: "merged" as const,
  additions: 120,
  deletions: 30,
  filesChanged: 5,
  openedAt: "2026-06-15T09:00:00.000Z",
  mergedAt: "2026-06-15T12:00:00.000Z",
} as const;

export type ParityPerSessionUsage = ParityTokenUsage;

export type ExpectedBranchRollup = {
  sessionCount: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCostUsd: number | null;
  perSession: readonly ParityPerSessionUsage[];
};

export function paritySessionUsageSortKey(u: ParityPerSessionUsage): string {
  return [
    u.inputTokens,
    u.outputTokens,
    u.cacheReadTokens,
    u.cacheWriteTokens,
    u.estimatedCostUsd,
  ].join("|");
}

export const CROSS_SURFACE_IDLE_THRESHOLD_MS = MERGED_TRACE_IDLE_THRESHOLD_MS;

export type ExpectedTraceItem = {
  type: string;
  tMs: number;
  gapMs: number | null;
};

export function computeExpectedMergedTrace(): ExpectedTraceItem[] {
  const sorted = [...CROSS_SURFACE_SESSIONS].sort(
    (a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt)
  );
  const items: ExpectedTraceItem[] = [];
  let previousMs: number | null = null;
  for (const spec of sorted) {
    const ms = Date.parse(spec.startedAt);
    if (
      previousMs !== null &&
      ms - previousMs >= CROSS_SURFACE_IDLE_THRESHOLD_MS
    ) {
      items.push({ type: "idle", tMs: previousMs, gapMs: ms - previousMs });
    }
    items.push({ type: "sessionstart", tMs: ms, gapMs: null });
    previousMs = ms;
  }
  return items;
}

function paritySessionDivisor(spec: ParitySessionSpec): number {
  return spec.branchCount != null && spec.branchCount > 0
    ? spec.branchCount
    : 1;
}

export function computeExpectedBranchRollup(): ExpectedBranchRollup {
  const sessions = CROSS_SURFACE_SESSIONS;
  const sum = (pick: (u: ParityTokenUsage) => number): number =>
    sessions.reduce((acc, s) => acc + pick(s.usage), 0);

  const costTotal = sessions.reduce(
    (acc, s) => acc + s.usage.estimatedCostUsd / paritySessionDivisor(s),
    0
  );
  return {
    sessionCount: sessions.length,
    inputTokens: sum((u) => u.inputTokens),
    outputTokens: sum((u) => u.outputTokens),
    cacheReadTokens: sum((u) => u.cacheReadTokens),
    cacheWriteTokens: sum((u) => u.cacheWriteTokens),
    estimatedCostUsd: costTotal > 0 ? costTotal : null,
    perSession: sessions.map((s) => ({ ...s.usage })),
  };
}

const ALPHA_START_MS = Date.parse("2026-06-15T10:00:00.000Z");
const BETA_START_MS = Date.parse("2026-06-15T10:05:00.000Z");
const TEN_MIN_MS = 10 * 60_000;

export type ParityActivitySegment = {
  phase: string;
  startMs: number;
  endMs: number;
  confidence: number;
};

export type ParityTokenEvent = {
  createdAt: string;
  costUsd: number | null;
  inputTokens: number;
  outputTokens: number;
};

export type ParitySessionActivity = {
  segments: readonly ParityActivitySegment[];
  tokenEvents: readonly ParityTokenEvent[];
};

export const CROSS_SURFACE_ACTIVITY: Readonly<
  Record<string, ParitySessionActivity>
> = {
  "parity-session-alpha": {
    segments: [
      {
        phase: "implement",
        startMs: ALPHA_START_MS,
        endMs: ALPHA_START_MS + TEN_MIN_MS,
        confidence: 0.9,
      },
      {
        phase: "review",
        startMs: ALPHA_START_MS + TEN_MIN_MS,
        endMs: ALPHA_START_MS + 2 * TEN_MIN_MS,
        confidence: 0.8,
      },
    ],
    tokenEvents: [
      {
        createdAt: "2026-06-15T10:05:00.000Z",
        costUsd: 0.3,
        inputTokens: 60,
        outputTokens: 120,
      },
      {
        createdAt: "2026-06-15T10:03:00.000Z",
        costUsd: null,
        inputTokens: 0,
        outputTokens: 0,
      },
      {
        createdAt: "2026-06-15T10:15:00.000Z",
        costUsd: 0.2,
        inputTokens: 40,
        outputTokens: 80,
      },
    ],
  },
  "parity-session-beta": {
    segments: [
      {
        phase: "implement",
        startMs: BETA_START_MS,
        endMs: BETA_START_MS + TEN_MIN_MS,
        confidence: 0.95,
      },
    ],
    tokenEvents: [
      {
        createdAt: "2026-06-15T10:10:00.000Z",
        costUsd: 0.25,
        inputTokens: 50,
        outputTokens: 80,
      },
    ],
  },
};

function paritySessionForRollup(
  spec: (typeof CROSS_SURFACE_SESSIONS)[number]
): BranchSession {
  const activity = CROSS_SURFACE_ACTIVITY[spec.externalSessionId];
  const activitySegments = activity
    ? attributeBranchSessionActivity(
        activity.segments,
        activity.tokenEvents.map((event) => ({
          tMs: Date.parse(event.createdAt),
          costUsd: event.costUsd,
          inputTokens: event.inputTokens,
          outputTokens: event.outputTokens,
        }))
      )
    : undefined;
  return {
    sessionId: spec.externalSessionId,
    slug: null,
    name: spec.externalSessionId,
    harness: spec.harness,
    startedAt: spec.startedAt,
    endedAt: spec.endedAt,
    isPrimary: false,
    branchCount: paritySessionDivisor(spec),
    ownerUserName: null,
    estimatedCostUsd: spec.usage.estimatedCostUsd,
    inputTokens: spec.usage.inputTokens,
    outputTokens: spec.usage.outputTokens,
    cacheReadTokens: spec.usage.cacheReadTokens,
    cacheWriteTokens: spec.usage.cacheWriteTokens,
    ...(activitySegments === undefined ? {} : { activitySegments }),
  };
}

export function computeExpectedActivityRollup(): BranchActivityRollup {
  const sessions = CROSS_SURFACE_SESSIONS.map(paritySessionForRollup);
  const costTotal = CROSS_SURFACE_SESSIONS.reduce(
    (acc, spec) =>
      acc + spec.usage.estimatedCostUsd / paritySessionDivisor(spec),
    0
  );
  return rollupBranchActivity({
    sessions,
    estimatedCostUsd: costTotal > 0 ? costTotal : null,
  });
}

export function parityCostEvidenceForEvent(
  sessionId: string,
  index: number,
  costUsd: number | null
) {
  const sourceIdentity = {
    availability: TokenSourceIdentityAvailability.Available,
    scheme: "parity-fixture",
    sourceRecordIds: [`${sessionId}:${index}`],
  };
  return {
    sourceIdentity,
    ...(costUsd === null
      ? {}
      : {
          costSummary: {
            completeness: TokenCostCompleteness.Complete,
            subtotalUsd: costUsd,
            lanes: [
              { basis: TokenCostBasis.ApiEstimated, subtotalUsd: costUsd },
            ],
          },
        }),
  };
}

export function computeExpectedCostCompleteness(): BranchCostCompletenessResult {
  const contributions: BranchCostEvidenceContribution[] = [];
  for (const spec of CROSS_SURFACE_SESSIONS) {
    const events = CROSS_SURFACE_ACTIVITY[spec.externalSessionId]?.tokenEvents;
    if (!events) {
      contributions.push({
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Unavailable,
          reason: TokenSourceIdentityUnavailableReason.LegacyRecord,
        },
        fallbackSubtotalUsd: spec.usage.estimatedCostUsd,
        coverageIncomplete: true,
      });
      continue;
    }
    const eventTokenTotal = events.reduce(
      (total, event) => total + event.inputTokens + event.outputTokens,
      0
    );
    const lifetimeTokenTotal =
      spec.usage.inputTokens +
      spec.usage.outputTokens +
      spec.usage.cacheReadTokens +
      spec.usage.cacheWriteTokens;
    for (const [index, event] of events.entries()) {
      contributions.push({
        ...parityCostEvidenceForEvent(
          spec.externalSessionId,
          index,
          event.costUsd
        ),
        ...(event.costUsd === null
          ? {}
          : { fallbackSubtotalUsd: event.costUsd }),
        ...(eventTokenTotal === lifetimeTokenTotal
          ? {}
          : { coverageIncomplete: true }),
      });
    }
  }
  return aggregateBranchCostCompleteness(contributions);
}

export function computeExpectedBoundedCostCompleteness(): BranchCostCompletenessResult {
  const startMs = Date.parse(CROSS_SURFACE_BOUNDED_START);
  const endMs = Date.parse(CROSS_SURFACE_BOUNDED_END);
  const contributions: BranchCostEvidenceContribution[] = [];
  for (const spec of CROSS_SURFACE_SESSIONS) {
    const events = CROSS_SURFACE_ACTIVITY[spec.externalSessionId]?.tokenEvents;
    if (!events) {
      continue;
    }
    for (const [index, event] of events.entries()) {
      const eventMs = Date.parse(event.createdAt);
      if (eventMs < startMs || eventMs > endMs) {
        continue;
      }
      contributions.push({
        ...parityCostEvidenceForEvent(
          spec.externalSessionId,
          index,
          event.costUsd
        ),
        ...(event.costUsd === null
          ? {}
          : { fallbackSubtotalUsd: event.costUsd }),
      });
    }
  }
  return aggregateBranchCostCompleteness(contributions);
}
