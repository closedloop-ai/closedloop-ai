import assert from "node:assert/strict";
import { sessionCostIsNumeric } from "@repo/api/src/agent-session-filters";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "@repo/api/src/types/artifact-status-display";
import { SESSION_STATUS_MAPPING } from "@repo/api/src/types/artifact-status-mapping";
import {
  normalizeSessionStatus,
  resolveSessionDurationLifecycle,
  SESSION_STATUS,
  SessionDurationLifecycle,
} from "@repo/api/src/types/session-status";
import { describe, it } from "vitest";
import type {
  SyncedAgentSession,
  SyncedAgentSessionTokenUsage,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import { localSubstantiveCounts } from "../src/main/session/session-usage-totals.js";
import { sortSyncedSessions } from "../src/main/session/session-working-set-sort.js";
import { resolveDisplayedSharedSessionStatus } from "../src/main/session/shared-agent-session-status.js";
import type { SanitizedQuery } from "../src/main/session/shared-agent-sessions-query.js";
import { sessionSortQuery } from "./helpers/session-sort-query.js";

const SORT_KEYS = [
  "status",
  "repo",
  "harness",
  "model",
  "cost",
  "duration",
  "lastActivity",
  "started",
] as const;

describe("sortSyncedSessions decorate-sort-undecorate parity", () => {
  it("returns the incoming order untouched when sortBy is unset", () => {
    const sessions = [
      session({ externalSessionId: "a" }),
      session({ externalSessionId: "b" }),
      session({ externalSessionId: "c" }),
    ];

    const sorted = sortSyncedSessions(sessions, query({ sortBy: null }));

    assert.deepEqual(ids(sorted), ["a", "b", "c"]);
    assert.equal(sorted, sessions);
  });

  it("matches the reference comparator for every sort column, both directions", () => {
    const sessions = mixedSessions();

    for (const sortBy of SORT_KEYS) {
      for (const sortDir of ["asc", "desc"] as const) {
        const actual = ids(
          sortSyncedSessions(sessions, query({ sortBy, sortDir }))
        );
        const expected = ids(referenceSort(sessions, sortBy, sortDir));
        assert.deepEqual(
          actual,
          expected,
          `order diverged for sortBy=${sortBy} sortDir=${sortDir}`
        );
      }
    }
  });

  it("preserves incoming order for tied keys (stable sort tiebreak)", () => {
    const sessions = [
      session({ externalSessionId: "first", harness: "claude" }),
      session({ externalSessionId: "second", harness: "claude" }),
      session({ externalSessionId: "third", harness: "claude" }),
    ];

    assert.deepEqual(
      ids(sortSyncedSessions(sessions, query({ sortBy: "harness" }))),
      ["first", "second", "third"]
    );
    assert.deepEqual(
      ids(
        sortSyncedSessions(
          sessions,
          query({ sortBy: "harness", sortDir: "desc" })
        )
      ),
      ["first", "second", "third"]
    );
  });

  it("orders cost by summed per-model estimated cost", () => {
    const sessions = [
      session({
        externalSessionId: "cheap",
        tokenUsageByModel: [usage({ estimatedCostUsd: 0.5 })],
      }),
      session({
        externalSessionId: "expensive",
        tokenUsageByModel: [
          usage({ estimatedCostUsd: 10 }),
          usage({ estimatedCostUsd: 5 }),
        ],
      }),
      session({
        externalSessionId: "mid",
        tokenUsageByModel: [usage({ estimatedCostUsd: 2 })],
      }),
    ];

    assert.deepEqual(
      ids(
        sortSyncedSessions(sessions, query({ sortBy: "cost", sortDir: "asc" }))
      ),
      ["cheap", "mid", "expensive"]
    );
  });

  it("orders lastActivity by activity timestamp, falling back to startedAt", () => {
    const sessions = [
      session({
        externalSessionId: "no-activity-old-start",
        startedAt: "2026-01-01T00:00:00.000Z",
        lastActivityAt: null,
      }),
      session({
        externalSessionId: "recent-activity",
        startedAt: "2026-01-01T00:00:00.000Z",
        lastActivityAt: "2026-03-01T00:00:00.000Z",
      }),
      session({
        externalSessionId: "mid-activity",
        startedAt: "2026-01-01T00:00:00.000Z",
        lastActivityAt: "2026-02-01T00:00:00.000Z",
      }),
    ];

    assert.deepEqual(
      ids(
        sortSyncedSessions(
          sessions,
          query({ sortBy: "lastActivity", sortDir: "asc" })
        )
      ),
      ["no-activity-old-start", "mid-activity", "recent-activity"]
    );
  });

  it("ISS-5131: keys the eventless-ended row on its own endedAt, closing the ISS-4989 divergence", () => {
    const sessions = [
      session({
        externalSessionId: "ended-10h",
        status: SESSION_STATUS.INACTIVE,
        startedAt: "2026-01-01T00:00:00.000Z",
        lastActivityAt: "2026-01-01T10:00:00.000Z",
        endedAt: "2026-01-01T10:00:00.000Z",
      }),
      session({
        externalSessionId: "eventless-ended-5h",
        status: SESSION_STATUS.INACTIVE,
        startedAt: "2026-01-01T00:00:00.000Z",
        lastActivityAt: null,
        endedAt: "2026-01-01T05:00:00.000Z",
      }),
      session({
        externalSessionId: "ended-1h",
        status: SESSION_STATUS.INACTIVE,
        startedAt: "2026-01-01T00:00:00.000Z",
        lastActivityAt: "2026-01-01T01:00:00.000Z",
        endedAt: "2026-01-01T01:00:00.000Z",
      }),
    ];

    assert.deepEqual(
      ids(
        sortSyncedSessions(
          sessions,
          query({ sortBy: "duration", sortDir: "desc" })
        )
      ),
      ["ended-10h", "eventless-ended-5h", "ended-1h"]
    );
  });

  it("ISS-5131: floats a terminal row with no end instant to the end in BOTH directions", () => {
    const sessions = [
      session({
        externalSessionId: "ended-5h",
        status: SESSION_STATUS.INACTIVE,
        startedAt: "2026-01-01T00:00:00.000Z",
        endedAt: "2026-01-01T05:00:00.000Z",
      }),
      session({
        externalSessionId: "no-end-instant",
        status: SESSION_STATUS.INACTIVE,
        startedAt: "2026-01-01T00:00:00.000Z",
        lastActivityAt: null,
        endedAt: null,
      }),
      session({
        externalSessionId: "ended-1h",
        status: SESSION_STATUS.INACTIVE,
        startedAt: "2026-01-01T00:00:00.000Z",
        endedAt: "2026-01-01T01:00:00.000Z",
      }),
    ];

    assert.deepEqual(
      ids(
        sortSyncedSessions(
          sessions,
          query({ sortBy: "duration", sortDir: "desc" })
        )
      ),
      ["ended-5h", "ended-1h", "no-end-instant"]
    );
    assert.deepEqual(
      ids(
        sortSyncedSessions(
          sessions,
          query({ sortBy: "duration", sortDir: "asc" })
        )
      ),
      ["ended-1h", "ended-5h", "no-end-instant"]
    );
  });

  it("keeps a null-owner user sort as a stable no-op (all unresolved)", () => {
    const sessions = [
      session({ externalSessionId: "s-perrin", userId: "user-perrin" }),
      session({ externalSessionId: "s-alex", userId: "user-alex" }),
      session({ externalSessionId: "s-zara", userId: "user-zara" }),
    ];

    assert.deepEqual(
      ids(
        sortSyncedSessions(sessions, query({ sortBy: "user", sortDir: "asc" }))
      ),
      ["s-perrin", "s-alex", "s-zara"]
    );
  });

  it("orders identically to the reference comparator at working-set scale", () => {
    const sessions = Array.from({ length: 1000 }, (_, index) =>
      session({
        externalSessionId: `s-${String(index).padStart(4, "0")}`,
        tokenUsageByModel: [usage({ estimatedCostUsd: (index * 7) % 13 })],
      })
    );

    for (const sortDir of ["asc", "desc"] as const) {
      assert.deepEqual(
        ids(sortSyncedSessions(sessions, query({ sortBy: "cost", sortDir }))),
        ids(referenceSort(sessions, "cost", sortDir))
      );
    }
  });
});

function referenceSort(
  sessions: SyncedAgentSession[],
  sortBy: string,
  sortDir: "asc" | "desc"
): SyncedAgentSession[] {
  const factor = sortDir === "asc" ? 1 : -1;
  return [...sessions].sort((a, b) => {
    if (sortBy === "repo") {
      return compareNullsLast(repoName(a), repoName(b), sortDir);
    }
    if (sortBy === "duration") {
      return compareNumericNullsLast(
        referenceDuration(a),
        referenceDuration(b),
        sortDir
      );
    }
    if (sortBy === "model") {
      return compareNullsLast(a.model ?? null, b.model ?? null, sortDir);
    }
    if (sortBy === "cost") {
      return compareNumericNullsLast(
        referenceCost(a),
        referenceCost(b),
        sortDir
      );
    }
    if (sortBy === "status") {
      return (
        referenceStatusLabel(a).localeCompare(referenceStatusLabel(b)) *
          factor || referenceIdentityDescending(a, b)
      );
    }
    return referenceCompare(a, b, sortBy) * factor;
  });
}

function referenceCompare(
  a: SyncedAgentSession,
  b: SyncedAgentSession,
  sortBy: string
): number {
  switch (sortBy) {
    case "harness":
      return (a.harness ?? "").localeCompare(b.harness ?? "");
    case "lastActivity":
      return (
        timestamp(a.lastActivityAt ?? a.startedAt) -
        timestamp(b.lastActivityAt ?? b.startedAt)
      );
    default:
      return timestamp(a.startedAt) - timestamp(b.startedAt);
  }
}

function referenceCost(session: SyncedAgentSession): number | null {
  const cost = session.tokenUsageByModel.reduce(
    (total, row) => total + (row.estimatedCostUsd ?? 0),
    0
  );
  const numeric = sessionCostIsNumeric({
    estimatedCost: cost,
    billingMode: session.billingMode ?? null,
    ...localSubstantiveCounts(session),
  });
  return numeric ? cost : null;
}

function referenceDuration(session: SyncedAgentSession): number | null {
  const running =
    resolveSessionDurationLifecycle(
      resolveDisplayedSharedSessionStatus(session)
    ) === SessionDurationLifecycle.Running;
  const endMs = session.endedAt ? timestamp(session.endedAt) : null;
  const end = running ? Date.now() : endMs;
  if (end === null) {
    return null;
  }
  const span = end - timestamp(session.startedAt);
  return span > 0 ? span : null;
}

function timestamp(value: string): number {
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? 0 : ms;
}

function repoName(session: SyncedAgentSession): string | null {
  return session.attribution?.repositoryFullName ?? null;
}

function compareNullsLast(
  a: string | null,
  b: string | null,
  dir: "asc" | "desc"
): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  const cmp = a.localeCompare(b);
  return dir === "asc" ? cmp : -cmp;
}

function compareNumericNullsLast(
  a: number | null,
  b: number | null,
  dir: "asc" | "desc"
): number {
  if (a === null && b === null) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return dir === "asc" ? a - b : b - a;
}

function mixedSessions(): SyncedAgentSession[] {
  return [
    session({
      externalSessionId: "alpha",
      status: "completed",
      harness: "claude",
      model: "opus",
      cwd: "/repo/zeta",
      attribution: { repositoryFullName: "closedloop-ai/closedloop-ai" },
      startedAt: "2026-01-05T00:00:00.000Z",
      lastActivityAt: "2026-01-06T00:00:00.000Z",
      endedAt: "2026-01-05T01:00:00.000Z",
      tokenUsageByModel: [usage({ estimatedCostUsd: 3 })],
    }),
    session({
      externalSessionId: "bravo",
      status: "running",
      harness: "codex",
      model: "sonnet",
      cwd: "/repo/alpha",
      startedAt: "2026-01-02T00:00:00.000Z",
      lastActivityAt: null,
      endedAt: null,
      tokenUsageByModel: [usage({ estimatedCostUsd: 12 })],
    }),
    session({
      externalSessionId: "charlie",
      status: "error",
      harness: "claude",
      model: "haiku",
      cwd: "/repo/mid",
      attribution: { repositoryFullName: "example-org/infrastructure" },
      startedAt: "2026-01-10T00:00:00.000Z",
      lastActivityAt: "2026-01-11T00:00:00.000Z",
      endedAt: "2026-01-10T03:00:00.000Z",
      tokenUsageByModel: [usage({ estimatedCostUsd: 0.25 })],
    }),
    session({
      externalSessionId: "delta",
      status: "completed",
      harness: "amp",
      model: "opus",
      cwd: "/repo/beta",
      attribution: { repositoryFullName: "acme/web" },
      startedAt: "2026-01-01T00:00:00.000Z",
      lastActivityAt: "2026-01-01T00:30:00.000Z",
      endedAt: "2026-01-01T00:10:00.000Z",
      tokenUsageByModel: [],
    }),
  ];
}

function session(
  overrides: Partial<SyncedAgentSession> & { externalSessionId: string }
): SyncedAgentSession {
  return {
    status: "completed",
    startedAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...overrides,
  };
}

function usage(
  overrides: Partial<SyncedAgentSessionTokenUsage>
): SyncedAgentSessionTokenUsage {
  return {
    model: "opus",
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...overrides,
  };
}

function query({
  sortBy = null,
  sortDir = "desc",
}: Partial<Pick<SanitizedQuery, "sortBy" | "sortDir">>): SanitizedQuery {
  return sortBy === null
    ? { ...sessionSortQuery("", sortDir), sortBy: null, sortRules: [] }
    : sessionSortQuery(sortBy, sortDir);
}

function ids(sessions: SyncedAgentSession[]): string[] {
  return sessions.map((session) => session.externalSessionId);
}

function referenceStatusLabel(session: SyncedAgentSession): string {
  const { root, detail } =
    SESSION_STATUS_MAPPING[normalizeSessionStatus(session.status)];
  const detailLabel = detail ? ARTIFACT_STATUS_DETAIL_LABELS[detail] : "";
  return `${ARTIFACT_STATUS_DISPLAY_LABELS[root]} ${detailLabel}`;
}

function referenceIdentityDescending(
  a: SyncedAgentSession,
  b: SyncedAgentSession
): number {
  if (a.externalSessionId === b.externalSessionId) {
    return 0;
  }
  return a.externalSessionId < b.externalSessionId ? 1 : -1;
}
