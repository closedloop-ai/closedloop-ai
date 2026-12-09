import { SESSION_DETAIL_EVENT_MAX_ROWS } from "@repo/api/src/types/agent-session-detail-limits";
import { LinkType } from "@repo/api/src/types/artifact";
import type { ArtifactTagPermissions } from "@repo/api/src/types/tag";
import type { BasicUser } from "@repo/api/src/types/user";
import {
  ArtifactType,
  type Prisma,
  type TransactionClient,
} from "@repo/database";
import {
  artifactTagsSelect,
  artifactTagsSelectForOrganization,
} from "@/app/tags/artifact-tag-projection";
import { basicUserSelect } from "@/lib/db-utils";
import {
  SessionPrLinkAudience,
  sessionPrLinkKindWhere,
} from "@/lib/session-pr-links";
import type {
  AgentSessionListQuery,
  AgentSessionUsageQuery,
} from "../validators";
import { SESSION_DOCUMENT_LINK_TARGET_WHERE } from "./session-document-link-where";

const computeTargetSummarySelect = {
  select: {
    id: true,
    machineName: true,
    isOnline: true,
    lastSeenAt: true,
    lastAgentSessionSyncAt: true,
    lastAgentSessionSyncAttemptAt: true,
  },
} as const;

const projectSummarySelect = {
  select: {
    id: true,
    name: true,
    slug: true,
  },
} as const;

export const SESSION_SOURCE_LINK_ORDER_BY = [
  { createdAt: "asc" },
  { id: "asc" },
] as const satisfies Prisma.ArtifactLinkOrderByWithRelationInput[];

const sessionArtifactSummarySelect = {
  select: {
    organizationId: true,
    name: true,
    status: true,
    priority: true,
    assignee: basicUserSelect,
    updatedAt: true,
    slug: true,
    project: projectSummarySelect,
    tagArtifacts: artifactTagsSelect,
    sourceLinks: {
      where: {
        linkType: LinkType.RelatesTo,
        OR: [
          sessionPrLinkKindWhere(SessionPrLinkAudience.Evidence),
          SESSION_DOCUMENT_LINK_TARGET_WHERE,
          { target: { is: { type: ArtifactType.BRANCH } } },
        ],
      },
      orderBy: SESSION_SOURCE_LINK_ORDER_BY,
      select: {
        metadata: true,
        branchParticipation: true,
        branchParticipationObservedAt: true,
        createdAt: true,
        id: true,
        target: {
          select: {
            id: true,
            name: true,
            slug: true,
            type: true,
            subtype: true,
            branch: {
              select: {
                repository: {
                  select: {
                    fullName: true,
                  },
                },
                currentPullRequestDetail: {
                  select: {
                    number: true,
                    title: true,
                    prState: true,
                    closedAt: true,
                    mergedAt: true,
                    lastVerifiedAt: true,
                    githubCreatedAt: true,
                    isCurrent: true,
                    additions: true,
                    deletions: true,
                    repositoryFullName: true,
                    repository: {
                      select: {
                        fullName: true,
                      },
                    },
                  },
                },
              },
            },
            pullRequestDetails: {
              select: {
                number: true,
                repositoryId: true,
                title: true,
                prState: true,
                closedAt: true,
                mergedAt: true,
                isCurrent: true,
                lastVerifiedAt: true,
                githubCreatedAt: true,
                additions: true,
                deletions: true,
                repositoryFullName: true,
                repository: {
                  select: {
                    fullName: true,
                  },
                },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.ArtifactDefaultArgs;

const sessionArtifactOwnershipSelect = {
  createdAt: true,
  createdBy: basicUserSelect,
  dueDate: true,
} satisfies Prisma.ArtifactSelect;

const sessionArtifactDetailSummarySelect = {
  select: {
    ...sessionArtifactSummarySelect.select,
    ...sessionArtifactOwnershipSelect,
  },
} satisfies Prisma.ArtifactDefaultArgs;

export const agentSessionListSelect = {
  artifactId: true,
  nameOverride: true,
  externalSessionId: true,
  harness: true,
  origin: true,
  cwd: true,
  repositoryFullName: true,
  worktreePath: true,
  model: true,
  pullRequests: true,
  wallClock: true,
  activeAgent: true,
  waitingUser: true,
  linesAdded: true,
  linesRemoved: true,
  filesChanged: true,
  locSource: true,
  branchLinesAdded: true,
  branchLinesRemoved: true,
  branchFilesChanged: true,
  branchLocSource: true,
  turns: true,
  steeringEpisodes: true,
  autonomy: true,
  activityBuckets: true,
  sessionSpan: true,
  markers: true,
  throttles: true,
  phases: true,
  phaseIterations: true,
  phaseLoopbacks: true,
  sessionStartedAt: true,
  sessionUpdatedAt: true,
  updatedAt: true,
  lastActivityAt: true,
  mergedLastActivityAt: true,
  canonicalCopyId: true,
  sessionEndedAt: true,
  awaitingInputSince: true,
  endsWithError: true,
  lastSyncedAt: true,
  inputTokens: true,
  outputTokens: true,
  cacheReadTokens: true,
  cacheWriteTokens: true,
  estimatedCost: true,
  billingMode: true,
  agentCount: true,
  toolUseCount: true,
  componentInvocationCount: true,
  errorCount: true,
  computeTarget: computeTargetSummarySelect,
  artifact: sessionArtifactSummarySelect,
} satisfies Prisma.SessionDetailSelect;

const agentSessionDetailSelectBase = {
  ...agentSessionListSelect,
  artifact: sessionArtifactDetailSummarySelect,
  metadata: true,
  dataSyncLevel: true,
  authoritativeCostUsd: true,
  tokenUsageByModel: {
    orderBy: {
      model: "asc",
    },
  },
  agents: true,
  // row set. Projected to the five columns the detail actually serves rather
  // than the whole row, so the bounded read doesn't
  events: {
    select: {
      externalEventId: true,
      agentExternalId: true,
      eventType: true,
      toolName: true,
      eventCreatedAt: true,
    },
    orderBy: [
      { eventCreatedAt: "asc" },
      { externalEventId: "asc" },
      { id: "asc" },
    ],
    take: SESSION_DETAIL_EVENT_MAX_ROWS + 1,
  },
  tracePhaseSources: true,
  throttleSources: true,
  correctionSources: true,
} satisfies Prisma.SessionDetailSelect;

/**
 * FEA-3568: the detail select WITHOUT the activity-segment tiling. The branch
 * merged-trace fan-out (`buildBranchMergedTrace`) hydrates up to
 * MERGED_TRACE_MAX_SESSIONS sessions through `findSessionDetail` and never reads
 * `activitySegmentRows`, so it opts into this variant — dropping the relation
 * from the query entirely rather than fetching + BigInt/array-mapping thousands
 * of rows only to discard them. The single-session detail path uses the full select below.
 */
export const agentSessionDetailSelectWithoutActivitySegments =
  agentSessionDetailSelectBase;

export const agentSessionDetailSelect = {
  ...agentSessionDetailSelectBase,
  activitySegmentRows: {
    select: {
      phase: true,
      startMs: true,
      endMs: true,
      confidence: true,
      evidenceLayers: true,
      classifierVersion: true,
      workItemRef: true,
      subagentId: true,
    },
    orderBy: {
      startMs: "asc",
    },
  },
  activityMetrics: {
    select: {
      autonomyBand: true,
      coverage: true,
      spendLowConfUsd: true,
      spendMediumConfUsd: true,
      spendHighConfUsd: true,
      segmentCount: true,
      coveredSegmentCount: true,
      classifierVersion: true,
      metricVersion: true,
    },
  },
} satisfies Prisma.SessionDetailSelect;

export const agentSessionExportSelect = {
  sessionStartedAt: true,
  harness: true,
  model: true,
  deviceTimeZone: true,
  artifact: {
    select: {
      createdBy: {
        select: {
          ...basicUserSelect.select,
          teamMemberships: {
            orderBy: {
              team: {
                name: "asc",
              },
            },
            select: {
              team: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      },
      project: {
        select: {
          name: true,
        },
      },
    },
  },
  tokenUsageByModel: {
    orderBy: {
      model: "asc",
    },
  },
} satisfies Prisma.SessionDetailSelect;

export const analyticsSessionSelect = {
  artifactId: true,
  agents: true,
  events: true,
  inputTokens: true,
  outputTokens: true,
  estimatedCost: true,
} satisfies Prisma.SessionDetailSelect;

export const analyticsProjectSummarySelect =
  projectSummarySelect.select satisfies Prisma.ProjectSelect;

export type AgentSessionListRecord = Prisma.SessionDetailGetPayload<{
  select: typeof agentSessionListSelect;
}>;

export type AgentSessionDetailRecord = Prisma.SessionDetailGetPayload<{
  select: typeof agentSessionDetailSelect;
}>;

export type AgentSessionExportRecord = Prisma.SessionDetailGetPayload<{
  select: typeof agentSessionExportSelect;
}>;

export type SourceArtifactSummaryRecord = Prisma.ArtifactGetPayload<{
  select: { type: true; subtype: true };
}>;

export type SessionArtifactOwnershipRecord = Prisma.ArtifactGetPayload<{
  select: typeof sessionArtifactOwnershipSelect;
}>;

export type AnalyticsSessionRecord = Prisma.SessionDetailGetPayload<{
  select: typeof analyticsSessionSelect;
}>;

export type AnalyticsProjectAssignmentRecord = {
  id: string;
  projectId: string | null;
};

export type AnalyticsProjectSummaryRecord = Prisma.ProjectGetPayload<{
  select: typeof analyticsProjectSummarySelect;
}>;

export type AgentSessionUpsertTx = TransactionClient;

export type AgentSessionScope = {
  organizationId: string;
  viewerId?: string;
};

export type SessionListInput = AgentSessionScope & {
  filters: AgentSessionListQuery;
  clerkUserId?: string | null;
  tagPermissions?: ArtifactTagPermissions;
};

export type SessionUsageInput = AgentSessionScope & {
  filters: AgentSessionUsageQuery;
};

export type SessionDetailInput = AgentSessionScope & {
  id: string;
  tagPermissions?: ArtifactTagPermissions;
};

export type UpsertSessionsContext = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
};

export type SessionTotals = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estimatedCost: number;
};

export type LastSyncTargetRecord = {
  id: string;
  machineName: string;
  isOnline: boolean;
  lastSeenAt: Date;
  lastAgentSessionSyncAt: Date | null;
  lastAgentSessionSyncAttemptAt: Date | null;
  user: BasicUser;
};

function sessionArtifactSummarySelectForOrganization(organizationId: string) {
  return {
    select: {
      ...sessionArtifactSummarySelect.select,
      tagArtifacts: artifactTagsSelectForOrganization(organizationId),
    },
  };
}

export function agentSessionListSelectForOrganization(organizationId: string) {
  return {
    ...agentSessionListSelect,
    artifact: sessionArtifactSummarySelectForOrganization(organizationId),
  } satisfies Prisma.SessionDetailSelect;
}

function sessionArtifactDetailSummarySelectForOrganization(
  organizationId: string
) {
  return {
    select: {
      ...sessionArtifactSummarySelectForOrganization(organizationId).select,
      ...sessionArtifactOwnershipSelect,
    },
  };
}

export function agentSessionDetailSelectForOrganization(
  organizationId: string
) {
  return {
    ...agentSessionDetailSelect,
    artifact: sessionArtifactDetailSummarySelectForOrganization(organizationId),
  } satisfies Prisma.SessionDetailSelect;
}

export function agentSessionDetailSelectWithoutActivitySegmentsForOrganization(
  organizationId: string
) {
  return {
    ...agentSessionDetailSelectWithoutActivitySegments,
    artifact: sessionArtifactDetailSummarySelectForOrganization(organizationId),
  } satisfies Prisma.SessionDetailSelect;
}
