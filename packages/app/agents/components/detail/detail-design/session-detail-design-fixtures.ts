// gardener-support: test and story data, not shipped
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { resolveSessionDetailDisplayStatus } from "@repo/app/agents/lib/session-detail-display-status";
import type { GenericCommentRecord } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-comments-rail";
import type { SessionDetailsTabInput } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-fixtures";
import { detailsAssociatedRecord } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-fixtures";
import {
  DetailsLinkEnd,
  DetailsLinkType,
} from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import {
  ArtifactKind,
  ArtifactStatus,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  formatCostPrecise,
  formatLocPerDollar,
} from "@repo/app/shared/lib/format-utils";
import { populatedAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import { deriveCacheWriteTtlBreakdown } from "../session-cache-write-ttl";

export const SESSION_DESIGN_SESSION = populatedAgentSessionDetailFixture;

const COMMENT_ROW = 0;
const COMMENT_ANCHOR_TEXT = "Please inspect the shared session detail screen.";

export const SESSION_DESIGN_ARTIFACT: GenericArtifact = {
  id: `session-design-${SESSION_DESIGN_SESSION.id}`,
  slug: SESSION_DESIGN_SESSION.slug ?? SESSION_DESIGN_SESSION.id,
  title: SESSION_DESIGN_SESSION.name ?? SESSION_DESIGN_SESSION.id,
  summary: "Fixture: a desktop implementation session.",
  kind: ArtifactKind.Session,
  status: ArtifactStatus.Completed,
  owner: "Ada Lovelace",
  ownerInitials: "AL",
  collaborators: ["Morgan Fixture", "Pascoe Fixture", "Sam Fixture"],
  repository: SESSION_DESIGN_SESSION.repositoryFullName ?? null,
  project: null,
  tags: [],
  commentCount: 2,
  currentVersion: "1",
  updated: "Jun 10",
  updatedAgoMinutes: 0,
  createdAgoDays: 0,
  aiSpend: SESSION_DESIGN_SESSION.estimatedCost ?? 0,
  timeToReadyMinutes: 0,
  outcomeScore: 0,
  activityCount: SESSION_DESIGN_SESSION.turnItems?.length ?? 0,
  relationshipCount: 0,
};

function traceComment(
  id: string,
  body: string,
  status: "open" | "resolved"
): GenericCommentRecord {
  return {
    id,
    author: "Morgan Fixture",
    body,
    anchorPreview: COMMENT_ANCHOR_TEXT,
    context: "Session trace",
    time: "Jun 10",
    traceRow: COMMENT_ROW,
    anchor: {
      kind: CommentAnchorKind.Trace,
      row: COMMENT_ROW,
      selectedText: COMMENT_ANCHOR_TEXT,
    },
    source: { provider: "native" },
    status,
  };
}

export const SESSION_DESIGN_COMMENTS: readonly GenericCommentRecord[] = [
  traceComment(
    "session-design-trace-comment",
    "Fixture: can we confirm the vitest failure is unrelated?",
    "open"
  ),
  traceComment(
    "session-design-trace-comment-resolved",
    "Fixture: the prompt reads clearly now.",
    "resolved"
  ),
];

const iso = (value: Date | string | null | undefined) =>
  value ? new Date(value).toISOString() : "";

const LINES_CHANGED = {
  additions: SESSION_DESIGN_SESSION.linesAdded ?? 0,
  deletions: SESSION_DESIGN_SESSION.linesRemoved ?? 0,
};
const CACHE_WRITE_TTL = deriveCacheWriteTtlBreakdown(
  SESSION_DESIGN_SESSION.tokenUsageByModel
);
const SESSION_COST_USD = SESSION_DESIGN_SESSION.estimatedCost ?? 0;

export const SESSION_DESIGN_DETAILS_INPUT: SessionDetailsTabInput = {
  name: SESSION_DESIGN_SESSION.name ?? SESSION_DESIGN_SESSION.id,
  slug: SESSION_DESIGN_ARTIFACT.slug,
  sessionId:
    SESSION_DESIGN_SESSION.externalSessionId ?? SESSION_DESIGN_SESSION.id,
  status: resolveSessionDetailDisplayStatus({
    awaitingInputSince: SESSION_DESIGN_SESSION.awaitingInputSince,
    endedAt: SESSION_DESIGN_SESSION.endedAt,
    lastActivityAt: SESSION_DESIGN_SESSION.lastActivityAt,
    startedAt: SESSION_DESIGN_SESSION.startedAt,
    status: SESSION_DESIGN_SESSION.status,
  }),
  owner: SESSION_DESIGN_ARTIFACT.owner,
  collaborators: SESSION_DESIGN_ARTIFACT.collaborators,
  createdBy: SESSION_DESIGN_ARTIFACT.owner,
  createdAt: iso(SESSION_DESIGN_SESSION.startedAt),
  updatedAt: iso(SESSION_DESIGN_SESSION.updatedAt),
  autonomy: `${SESSION_DESIGN_SESSION.autonomy}%`,
  harness: SESSION_DESIGN_SESSION.harness ?? "",
  model: SESSION_DESIGN_SESSION.model ?? "",
  repository: SESSION_DESIGN_SESSION.repositoryFullName ?? "",
  otherRepositories: [],
  startedAt: iso(SESSION_DESIGN_SESSION.startedAt),
  lastActiveAt: iso(SESSION_DESIGN_SESSION.lastActivityAt),
  duration: {
    evidence: "Fixture: first to last event, 12:00 → 12:20",
    text: SESSION_DESIGN_SESSION.wallClock ?? "",
  },
  inputTokens: SESSION_DESIGN_SESSION.inputTokens ?? 0,
  outputTokens: SESSION_DESIGN_SESSION.outputTokens ?? 0,
  cacheReadTokens: SESSION_DESIGN_SESSION.cacheReadTokens ?? 0,
  cacheWriteTokens: SESSION_DESIGN_SESSION.cacheWriteTokens ?? 0,
  cost: formatCostPrecise(SESSION_DESIGN_SESSION.estimatedCost ?? undefined),
  project: SESSION_DESIGN_ARTIFACT.project,
  priority: null,
  tags: SESSION_DESIGN_ARTIFACT.tags,
  associated: [
    ...(SESSION_DESIGN_SESSION.branch
      ? [
          detailsAssociatedRecord({
            end: DetailsLinkEnd.Source,
            href: null,
            linkType: DetailsLinkType.Produces,
            name: SESSION_DESIGN_SESSION.branch,
            slug: SESSION_DESIGN_SESSION.branch,
            type: "BR",
          }),
        ]
      : []),
  ],
  branches: SESSION_DESIGN_SESSION.branch
    ? [
        {
          id: SESSION_DESIGN_SESSION.branch,
          label: SESSION_DESIGN_SESSION.branch,
        },
      ]
    : [],
  pullRequests: [],
  subagents: Math.max(0, (SESSION_DESIGN_SESSION.agentCount ?? 0) - 1),
  toolUses: SESSION_DESIGN_SESSION.toolUseCount ?? 0,
  errors: SESSION_DESIGN_SESSION.errorCount ?? 0,
  linesChanged: LINES_CHANGED,
  cacheWriteTtl: CACHE_WRITE_TTL
    ? {
        fiveMinute: CACHE_WRITE_TTL.ephemeral5mInputTokens,
        oneHour: CACHE_WRITE_TTL.ephemeral1hInputTokens,
      }
    : undefined,
  locPerDollar:
    SESSION_COST_USD > 0
      ? formatLocPerDollar(
          (LINES_CHANGED.additions + LINES_CHANGED.deletions) / SESSION_COST_USD
        )
      : undefined,
  turns: SESSION_DESIGN_SESSION.turns ?? undefined,
  steers: SESSION_DESIGN_SESSION.steeringEpisodes ?? undefined,
};
