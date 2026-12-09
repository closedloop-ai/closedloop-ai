import type {
  TokenCapitalizationReportResponse,
  TokenCapitalizationUsageRow,
} from "@repo/api/src/types/token-capitalization";

// The shape `GET /insights/token-capitalization` returns. Synthetic values,
// for tests only: two projects (one on a single team), a session with no
// project, an unpriced group and a group no unique activity phase covered.

export const PROJECT_LEDGER = {
  id: "project-ledger",
  name: "Ledger",
  teamName: "Platform",
} as const;
export const PROJECT_SEARCH = {
  id: "project-search",
  name: "Search",
  teamName: null,
} as const;
export const ARTIFACT_PRD = {
  id: "artifact-prd",
  kind: "prd",
  slug: "PRD-12",
  title: "Ledger export",
} as const;

function usageRow(
  overrides: Partial<TokenCapitalizationUsageRow> &
    Pick<TokenCapitalizationUsageRow, "id" | "sessionId">
): TokenCapitalizationUsageRow {
  return {
    sessionName: "Build the ledger export",
    actorId: "user-1",
    actorName: "Dana Whitaker",
    repositoryFullName: "acme/ledger",
    harness: "claude",
    model: "claude-opus-4",
    phase: "implementation",
    projectId: PROJECT_LEDGER.id,
    firstEventAt: "2026-10-20T09:00:00.000Z",
    lastEventAt: "2026-10-20T09:30:00.000Z",
    eventCount: 4,
    inputTokens: 1000,
    outputTokens: 500,
    cacheReadTokens: 200,
    cacheWriteTokens: 100,
    estimatedCostUsd: 1.5,
    ...overrides,
  };
}

export const tokenCapitalizationResponse: TokenCapitalizationReportResponse = {
  windowStart: "2026-09-29T00:00:00.000Z",
  windowEnd: "2026-10-29T00:00:00.000Z",
  asOf: "2026-10-28T12:00:00.000Z",
  usage: [
    usageRow({ id: "ledger-impl", sessionId: "session-ledger" }),
    usageRow({
      id: "ledger-unpriced",
      sessionId: "session-ledger",
      firstEventAt: "2026-10-21T10:00:00.000Z",
      lastEventAt: "2026-10-21T10:05:00.000Z",
      eventCount: 2,
      estimatedCostUsd: null,
    }),
    usageRow({
      id: "search-review",
      sessionId: "session-search",
      sessionName: "Tune search ranking",
      projectId: PROJECT_SEARCH.id,
      phase: "review",
      firstEventAt: "2026-10-22T11:00:00.000Z",
      lastEventAt: "2026-10-22T11:10:00.000Z",
      eventCount: 3,
      estimatedCostUsd: 0.75,
    }),
    usageRow({
      id: "loose-unclassified",
      sessionId: "session-loose",
      sessionName: null,
      actorId: null,
      actorName: null,
      projectId: null,
      phase: null,
      firstEventAt: "2026-10-23T12:00:00.000Z",
      lastEventAt: "2026-10-23T12:00:00.000Z",
      eventCount: 1,
      estimatedCostUsd: 0.25,
    }),
  ],
  projects: [PROJECT_LEDGER, PROJECT_SEARCH],
  artifacts: [ARTIFACT_PRD],
  sessionArtifacts: [
    {
      sessionId: "session-ledger",
      artifactId: ARTIFACT_PRD.id,
      provenTokens: 1200,
      estimatedTokens: 300,
      lastAllocatedAt: "2026-10-21T11:00:00.000Z",
    },
  ],
};
