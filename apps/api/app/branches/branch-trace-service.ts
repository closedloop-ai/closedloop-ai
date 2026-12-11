import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import {
  BranchTraceCompletenessState,
  type BranchTraceResult,
  type BranchTraceSessionHydration,
  BranchTraceSessionHydrationState,
  type BranchTraceSessionIdentity,
  BranchTraceUnavailableReason,
  partitionReadableTraceItems,
  withUnreadableItemCount,
} from "@repo/api/src/types/branch-trace";
import type { PrismaClient } from "@repo/database";
import {
  collectSessionTraceItems,
  type MergedTraceSessionInput,
  mergeCollectedTraceSessions,
} from "@repo/lib/branches/merged-trace";
import { log } from "@repo/observability/log";
import { z } from "zod";
import {
  type AgentSessionDetailProjectionInput,
  projectAgentSessionDetail,
  readAgentSessionDetailInputs,
} from "@/app/agent-sessions/service/session-detail-read";
import { sessionLinkWhere } from "./branch-read-service/session-usage-link-read";
import { branchParticipationForLink } from "./branch-read-service/session-usage-window";
import {
  warnOnUnreadableTraceItems,
  warnOnUntrustworthyTraceExtents,
} from "./merged-trace-extent-report";

type BranchTraceReadClient = Pick<PrismaClient, "artifactLink">;

export type QualifyingBranchTraceSession = {
  identity: BranchTraceSessionIdentity;
  observedAtMs: number;
  updatedAt?: string;
};

type HydrationResult = {
  session: BranchTraceSessionHydration;
  detail: AgentSessionDetail | null;
  collected?: ReturnType<typeof collectSessionTraceItems> & {
    sessionId: string;
  };
};

const requiredSessionDetailSchema = z
  .object({
    id: z.string().min(1),
    startedAt: z.date(),
    harness: z.string(),
    name: z.string().nullable(),
    primaryModel: z.string().nullable().optional(),
    model: z.string().nullable(),
    turnItems: z.array(z.unknown()).optional(),
  })
  .loose();

const errorEvidenceSchema = z
  .object({
    name: z.string().optional(),
    status: z.number().int().optional(),
  })
  .loose();

async function buildCompleteBranchTrace(
  organizationId: string,
  qualifyingSessions: readonly QualifyingBranchTraceSession[],
  signal?: AbortSignal
): Promise<BranchTraceResult> {
  const result = await buildSessionTimelineTrace(
    organizationId,
    qualifyingSessions,
    signal
  );
  return result.trace;
}

async function buildSessionTimelineTrace(
  organizationId: string,
  qualifyingSessions: readonly QualifyingBranchTraceSession[],
  signal?: AbortSignal
): Promise<{ trace: BranchTraceResult; details: AgentSessionDetail[] }> {
  const hydrationResults = await hydrateSessionsBatched(
    organizationId,
    qualifyingSessions,
    signal
  );
  const loadedDetails = hydrationResults.flatMap((result) =>
    result.detail ? [result.detail] : []
  );
  const built = mergeCollectedTraceSessions(
    hydrationResults.flatMap((result) =>
      result.collected ? [result.collected] : []
    )
  );
  warnOnUntrustworthyTraceExtents(built.items, { organizationId });
  const { items, unreadableCountBySession } = partitionReadableTraceItems(
    built.items,
    built.unstampedCountBySession
  );
  warnOnUnreadableTraceItems(unreadableCountBySession, { organizationId });
  const states = completenessForHydration(
    qualifyingSessions.length,
    loadedDetails.length,
    loadedDetails.some((detail) => detail.eventsTruncated === true),
    unreadableCountBySession.size > 0
  );
  const trace: BranchTraceResult = {
    items,
    sessions: hydrationResults.map((result) =>
      withUnreadableItemCount(result.session, unreadableCountBySession)
    ),
    qualifyingSessionCount: qualifyingSessions.length,
    completeness: states.completeness,
    aggregateCompleteness: states.aggregateCompleteness,
  };
  return { trace, details: loadedDetails };
}

async function findQualifyingBranchTraceSessions(
  db: BranchTraceReadClient,
  organizationId: string,
  branchId: string
): Promise<QualifyingBranchTraceSession[]> {
  const links = await db.artifactLink.findMany({
    where: sessionLinkWhere(organizationId, [branchId]),
    orderBy: [
      { branchParticipationObservedAt: "desc" },
      { createdAt: "desc" },
      { sourceId: "asc" },
      { id: "asc" },
    ],
    select: {
      branchParticipation: true,
      branchParticipationObservedAt: true,
      createdAt: true,
      metadata: true,
      source: {
        select: {
          id: true,
          name: true,
          slug: true,
          updatedAt: true,
          session: {
            select: {
              artifactId: true,
              externalSessionId: true,
              updatedAt: true,
              canonicalCopy: {
                select: {
                  artifactId: true,
                  externalSessionId: true,
                  updatedAt: true,
                  artifact: {
                    select: { name: true, slug: true, updatedAt: true },
                  },
                },
              },
            },
          },
        },
      },
    },
  });
  const newestBySession = new Map<string, QualifyingBranchTraceSession>();
  for (const link of links) {
    if (branchParticipationForLink(link) === BranchParticipationKind.Reviewed) {
      continue;
    }
    const linkedSession = link.source.session;
    if (!linkedSession) {
      continue;
    }
    const { source, session } = logicalTraceSource(link.source, linkedSession);
    const artifactId = session.artifactId;
    const observedAtMs = (
      link.branchParticipationObservedAt ?? link.createdAt
    ).getTime();
    const existing = newestBySession.get(artifactId);
    if (existing && existing.observedAtMs >= observedAtMs) {
      continue;
    }
    newestBySession.set(artifactId, {
      observedAtMs,
      updatedAt: `${source.updatedAt?.toISOString() ?? ""}:${session.updatedAt?.toISOString() ?? ""}`,
      identity: {
        artifactId,
        name: source.name,
        slug: source.slug,
        navigableRef: source.slug ?? artifactId,
        ...(session.externalSessionId
          ? { externalSessionId: session.externalSessionId }
          : {}),
      },
    });
  }
  return [...newestBySession.values()].sort(compareQualifyingSessions);
}

function compareQualifyingSessions(
  left: QualifyingBranchTraceSession,
  right: QualifyingBranchTraceSession
): number {
  const byObservation = right.observedAtMs - left.observedAtMs;
  return byObservation === 0
    ? left.identity.artifactId.localeCompare(right.identity.artifactId)
    : byObservation;
}

async function hydrateSessionsBatched(
  organizationId: string,
  sessions: readonly QualifyingBranchTraceSession[],
  signal?: AbortSignal
): Promise<HydrationResult[]> {
  signal?.throwIfAborted();
  let inputsBySession: Map<string, AgentSessionDetailProjectionInput>;
  try {
    const inputs = await readAgentSessionDetailInputs(
      {
        organizationId,
        ids: sessions.map((session) => session.identity.artifactId),
      },
      {
        includeActivitySegments: false,
        includeAuthoritativeCost: false,
        signal,
      }
    );
    inputsBySession = new Map(
      inputs.map((input) => [input.record.artifactId, input])
    );
  } catch (error) {
    signal?.throwIfAborted();
    const reason = classifyHydrationFailure(error);
    log.warn("[getBranchTrace] Session hydration unavailable", {
      sessionCount: sessions.length,
      reason,
    });
    return sessions.map((session) =>
      unavailableHydration(session.identity, reason)
    );
  }
  signal?.throwIfAborted();
  return sessions.map((session) =>
    hydrateSession(
      session.identity,
      inputsBySession.get(session.identity.artifactId)
    )
  );
}

function hydrateSession(
  identity: BranchTraceSessionIdentity,
  projectionInput: AgentSessionDetailProjectionInput | undefined
): HydrationResult {
  if (!projectionInput) {
    return unavailableHydration(
      identity,
      BranchTraceUnavailableReason.NotFound
    );
  }
  try {
    const detail = projectAgentSessionDetail(projectionInput);
    if (!requiredSessionDetailSchema.safeParse(detail).success) {
      return unavailableHydration(
        identity,
        BranchTraceUnavailableReason.Malformed
      );
    }
    return {
      session: { identity, state: BranchTraceSessionHydrationState.Loaded },
      detail,
      collected: {
        sessionId: detail.id,
        ...collectSessionTraceItems(toMergedTraceSessionInput(detail)),
      },
    };
  } catch (error) {
    const reason = classifyHydrationFailure(error);
    log.warn("[getBranchTrace] Session hydration unavailable", {
      sessionId: identity.artifactId,
      reason,
    });
    return unavailableHydration(identity, reason);
  }
}

function unavailableHydration(
  identity: BranchTraceSessionIdentity,
  reason: BranchTraceUnavailableReason
): HydrationResult {
  return {
    session: {
      identity,
      state: BranchTraceSessionHydrationState.Unavailable,
      reason,
    },
    detail: null,
  };
}

function classifyHydrationFailure(
  error: unknown
): BranchTraceUnavailableReason {
  const evidence = errorEvidenceSchema.safeParse(error);
  if (!evidence.success) {
    if (error instanceof z.ZodError) {
      return BranchTraceUnavailableReason.Malformed;
    }
    return BranchTraceUnavailableReason.Unknown;
  }
  if (evidence.data.status === 401) {
    return BranchTraceUnavailableReason.Authentication;
  }
  if (evidence.data.status === 403) {
    return BranchTraceUnavailableReason.Permission;
  }
  if (error instanceof z.ZodError) {
    return BranchTraceUnavailableReason.Malformed;
  }
  if (evidence.data.name === "AbortError") {
    return BranchTraceUnavailableReason.Cancelled;
  }
  if (evidence.data.name === "ZodError") {
    return BranchTraceUnavailableReason.Malformed;
  }
  return BranchTraceUnavailableReason.Unknown;
}

function completenessForHydration(
  qualifyingCount: number,
  loadedCount: number,
  anyDetailTruncated: boolean,
  anyItemUnreadable: boolean
): Pick<BranchTraceResult, "completeness" | "aggregateCompleteness"> {
  if (
    qualifyingCount === loadedCount &&
    !(anyDetailTruncated || anyItemUnreadable)
  ) {
    return {
      completeness: { state: BranchTraceCompletenessState.Complete },
      aggregateCompleteness: {
        state: BranchTraceCompletenessState.Complete,
      },
    };
  }
  if (loadedCount > 0) {
    const truncation: { eventsTruncated?: true } = anyDetailTruncated
      ? { eventsTruncated: true }
      : {};
    return {
      completeness: {
        state: BranchTraceCompletenessState.Incomplete,
        ...truncation,
      },
      aggregateCompleteness: {
        state: BranchTraceCompletenessState.Incomplete,
        ...truncation,
      },
    };
  }
  return {
    completeness: { state: BranchTraceCompletenessState.Unavailable },
    aggregateCompleteness: {
      state: BranchTraceCompletenessState.Unavailable,
    },
  };
}

function toMergedTraceSessionInput(
  detail: AgentSessionDetail
): MergedTraceSessionInput {
  return {
    sessionId: detail.id,
    startedAt: detail.startedAt.toISOString(),
    actorName: detail.name ?? detail.primaryModel ?? detail.model ?? null,
    harness: detail.harness,
    turnItems: detail.turnItems ?? [],
  };
}

export const branchTraceService = {
  buildCompleteBranchTrace,
  buildSessionTimelineTrace,
  findQualifyingBranchTraceSessions,
};

type TraceSourceArtifact = {
  name: string;
  slug: string | null;
  updatedAt: Date | null;
};

type TraceSourceSession = {
  artifactId: string;
  externalSessionId: string | null;
  updatedAt: Date | null;
};

function logicalTraceSource(
  source: TraceSourceArtifact,
  session: TraceSourceSession & {
    canonicalCopy:
      | (TraceSourceSession & { artifact: TraceSourceArtifact })
      | null;
  }
): { source: TraceSourceArtifact; session: TraceSourceSession } {
  const canonical = session.canonicalCopy;
  return canonical
    ? { source: canonical.artifact, session: canonical }
    : { source, session };
}
