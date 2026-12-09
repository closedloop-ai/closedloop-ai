import type { DesktopAgentSessionsAck } from "@repo/api/src/types/agent-session";
import { log } from "@repo/observability/log";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { agentSessionsService } from "@/app/agent-sessions/service";
import type { UpsertSessionsBatchOptions } from "@/app/agent-sessions/service/upsert-sessions-batch";
import { DesktopAgentSessionsClientRejectionError } from "./desktop-agent-sessions-errors";
import {
  type DesktopAgentSessionsPayloadDiagnostic,
  DesktopAgentSessionsPayloadDiagnosticCode,
} from "./desktop-agent-sessions-pr-number-preprocess";
import {
  DesktopAgentSessionsAckReason,
  type DesktopAgentSessionsPayload,
  parseDesktopAgentSessionsPayload,
  readDesktopAgentSessionsBatchId,
} from "./desktop-agent-sessions-schema";
import { FixedWindowRateLimiter } from "./fixed-window-rate-limiter";
import { recordRequestSyncBatch } from "./observability/request-span-attribution";

export type DesktopAgentSessionsHandlerContext = {
  organizationId: string;
  userId: string;
  clerkUserId?: string | null;
  targetId: string;
  recordSessionWrite?: UpsertSessionsBatchOptions["recordSessionWrite"];
};

export type DesktopAgentSessionsHandlerDeps = {
  rateLimiter?: DesktopAgentSessionsRateLimiter;
  upsertBatch?: (
    context: {
      organizationId: string;
      userId: string;
      computeTargetId: string;
    },
    payload: DesktopAgentSessionsPayload,
    recordSessionWrite?: UpsertSessionsBatchOptions["recordSessionWrite"]
  ) => Promise<{ persistedSessionIds: string[] }>;
  now?: () => number;
};

export class DesktopAgentSessionsRateLimiter extends FixedWindowRateLimiter {}

export const DESKTOP_AGENT_SESSIONS_OVERSIZED_PR_REFS_DROPPED_EVENT =
  "desktop_agent_sessions_oversized_pr_refs_dropped";

const defaultRateLimiter = new DesktopAgentSessionsRateLimiter();

export async function handleDesktopAgentSessionsEvent(
  payload: unknown,
  context: DesktopAgentSessionsHandlerContext,
  deps: DesktopAgentSessionsHandlerDeps = {}
): Promise<DesktopAgentSessionsAck> {
  const rawBatchId = readDesktopAgentSessionsBatchId(payload);
  if (rawBatchId) {
    recordRequestSyncBatch({ batchId: rawBatchId });
  }

  const rateLimiter = deps.rateLimiter ?? defaultRateLimiter;
  if (
    !rateLimiter.attempt(buildRateLimitKey(context), deps.now?.() ?? Date.now())
  ) {
    log.warn("Desktop agent sessions request rate limit exceeded", {
      computeTargetId: context.targetId,
      organizationId: context.organizationId,
      userId: context.userId,
    });
    emitTelemetryMetric({
      metric: "agent_sessions.sync.failed",
      organizationId: context.organizationId,
      computeTargetId: context.targetId,
      reason: DesktopAgentSessionsAckReason.RateLimited,
    });
    return {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.RateLimited,
    };
  }

  const parsed = parseDesktopAgentSessionsPayload(payload);
  if (!parsed.ok) {
    log.warn("Desktop agent sessions validation failed", {
      computeTargetId: context.targetId,
      reason: parsed.reason,
    });
    emitTelemetryMetric({
      metric: "agent_sessions.sync.failed",
      organizationId: context.organizationId,
      computeTargetId: context.targetId,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
    });
    return {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.ValidationFailed,
      detail: parsed.reason,
    };
  }
  recordRequestSyncBatch({ batchId: parsed.payload.batchId });
  reportDesktopAgentSessionPayloadDiagnostics(parsed.diagnostics, context);

  const upsertBatch = deps.upsertBatch ?? agentSessionsService.upsertSessions;

  let persistedSessionIds: string[];
  try {
    ({ persistedSessionIds } = await upsertBatch(
      {
        organizationId: context.organizationId,
        userId: context.userId,
        computeTargetId: context.targetId,
      },
      parsed.payload,
      context.recordSessionWrite
    ));
  } catch (error) {
    if (error instanceof DesktopAgentSessionsClientRejectionError) {
      log.warn("Desktop agent sessions validation failed", {
        computeTargetId: context.targetId,
        reason: error.message,
      });
      emitTelemetryMetric({
        metric: "agent_sessions.sync.failed",
        organizationId: context.organizationId,
        computeTargetId: context.targetId,
        reason: DesktopAgentSessionsAckReason.ValidationFailed,
      });
      return {
        accepted: false,
        reason: DesktopAgentSessionsAckReason.ValidationFailed,
      };
    }
    log.error("Desktop agent sessions ingestion failed", {
      computeTargetId: context.targetId,
      organizationId: context.organizationId,
      error,
    });
    emitTelemetryMetric({
      metric: "agent_sessions.sync.failed",
      organizationId: context.organizationId,
      computeTargetId: context.targetId,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    });
    return {
      accepted: false,
      reason: DesktopAgentSessionsAckReason.IngestionFailed,
    };
  }

  if (parsed.payload.wantsAcceptedSessionIds === true) {
    return { accepted: true, acceptedSessionIds: persistedSessionIds };
  }
  return { accepted: true };
}

function reportDesktopAgentSessionPayloadDiagnostics(
  diagnostics: readonly DesktopAgentSessionsPayloadDiagnostic[] | undefined,
  context: DesktopAgentSessionsHandlerContext
): void {
  if (!diagnostics?.length) {
    return;
  }
  for (const diagnostic of diagnostics) {
    if (
      diagnostic.code !==
      DesktopAgentSessionsPayloadDiagnosticCode.OversizedPullRequestRefDropped
    ) {
      continue;
    }
    log.warn(DESKTOP_AGENT_SESSIONS_OVERSIZED_PR_REFS_DROPPED_EVENT, {
      artifactRefCount: diagnostic.artifactRefCount,
      computeTargetId: context.targetId,
      droppedRefCount: diagnostic.artifactRefCount + diagnostic.prRefCount,
      maxPrNumber: diagnostic.maxPrNumber,
      organizationId: context.organizationId,
      prRefCount: diagnostic.prRefCount,
      samples: diagnostic.samples,
      sessionCount: diagnostic.sessionCount,
      userId: context.userId,
    });
  }
}

function buildRateLimitKey(
  context: DesktopAgentSessionsHandlerContext
): string {
  return `direct:${context.organizationId}:${context.userId}:${context.targetId}`;
}
