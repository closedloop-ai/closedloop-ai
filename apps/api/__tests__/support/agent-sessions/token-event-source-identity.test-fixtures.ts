import type {
  SyncedAgentSession,
  SyncedAgentSessionTokenEvent,
} from "@repo/api/src/types/agent-session";
import {
  type TokenSourceIdentity,
  TokenSourceIdentityAvailability,
} from "@repo/api/src/types/token-cost-provenance";
import { withDb } from "@repo/database";
import { claudeTranscriptEntryUuidScheme } from "@repo/lib/harness/usage-dedup";
import {
  buildBatch,
  buildSession,
} from "@/__tests__/support/agent-sessions/upsert-sessions-batch.test-fixtures";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createTestOrganization,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";

export type TokenEventSyncContext = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
};

export const FIRST_EVENT_AT = Date.parse("2026-11-09T20:00:00.000Z");

export async function createTokenEventSyncContext(): Promise<TokenEventSyncContext> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    "iss13933-machine"
  );
  return { organizationId, userId: user.id, computeTargetId };
}

export function availableSourceIdentity(
  ...sourceRecordIds: string[]
): TokenSourceIdentity {
  return {
    availability: TokenSourceIdentityAvailability.Available,
    scheme: claudeTranscriptEntryUuidScheme,
    sourceRecordIds,
  };
}

export function sourceIdentityTokenEvent(
  id: string,
  second: number,
  overrides: Partial<SyncedAgentSessionTokenEvent> = {}
): SyncedAgentSessionTokenEvent {
  return {
    externalEventId: id,
    model: "claude-opus-4",
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 30,
    cacheWriteTokens: 40,
    estimatedCostUsd: 0.5,
    createdAt: new Date(FIRST_EVENT_AT + second * 1000).toISOString(),
    sourceIdentity: availableSourceIdentity(`${id}-entry`),
    ...overrides,
  };
}

export function syncTokenEvents(
  context: TokenEventSyncContext,
  externalSessionId: string,
  updatedAt: string,
  tokenEvents: SyncedAgentSessionTokenEvent[],
  startedAt?: string
) {
  const session: SyncedAgentSession = buildSession({
    externalSessionId,
    updatedAt,
    tokenEvents,
    ...(startedAt === undefined ? {} : { startedAt }),
  });
  return agentSessionsService.upsertSessions(context, buildBatch([session]));
}

export function readTokenEventRows(
  context: TokenEventSyncContext,
  externalSessionId: string
) {
  return withDb((db) =>
    db.agentSessionTokenEvent.findMany({
      where: {
        session: {
          computeTargetId: context.computeTargetId,
          externalSessionId,
        },
      },
      orderBy: { externalEventId: "asc" },
      select: {
        id: true,
        agentSessionId: true,
        externalEventId: true,
        agentExternalId: true,
        model: true,
        inputTokens: true,
        outputTokens: true,
        cacheReadTokens: true,
        cacheWriteTokens: true,
        estimatedCost: true,
        sourceIdentity: true,
        eventCreatedAt: true,
        createdAt: true,
      },
    })
  );
}
