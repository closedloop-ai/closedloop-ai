import type {
  SyncedAgentSession,
  SyncedAgentSessionTokenUsage,
} from "@repo/api/src/types/agent-session";
import {
  normalizeSessionStatus,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import type { ActivityTilingSkipReason } from "./activity-segment-persistence";
import { clearRecordedTilingStripIfRepaired } from "./activity-tiling-strip";
import { toDate } from "./coercion";
import { persistSessionChildren } from "./persist-session-children";
import type { AgentSessionUpsertTx } from "./records";
import { maybeReopenTerminalSession } from "./session-reopen";
import type { SessionSliceIdentity } from "./session-slice-identity";

export type PersistedSessionChildren = {
  activityTilingSkipReason: ActivityTilingSkipReason | null;
  unstorableCounterFields: readonly string[];
};

export async function persistSessionSliceChildren(
  tx: AgentSessionUpsertTx,
  input: Readonly<{
    artifactId: string;
    existing: SessionSliceIdentity["existing"];
    guardedSessionEndedAt: Date | null;
    guardedStatus: SessionStatus;
    normalizedTokenUsage: SyncedAgentSessionTokenUsage[];
    organizationId: string;
    session: SyncedAgentSession;
    shouldReplace: boolean;
    shouldUpdateTokenEventCosts: boolean;
  }>
): Promise<PersistedSessionChildren> {
  const { artifactId, existing, session } = input;
  const {
    activityTilingPersisted,
    activityTilingSkipReason,
    maxEventCreatedAt,
    unstorableCounterFields,
  } = await persistSessionChildren(
    tx,
    artifactId,
    input.organizationId,
    session,
    input.normalizedTokenUsage,
    {
      guardedStatus: input.guardedStatus,
      shouldReplace: input.shouldReplace,
      shouldUpdateTokenEventCosts: input.shouldUpdateTokenEventCosts,
    }
  );

  await clearRecordedTilingStripIfRepaired(tx, {
    activityTilingPersisted,
    artifactId,
    recordedStripped: existing?.activitySegmentRowsStripped,
    watermarkAllowsWrite: input.shouldUpdateTokenEventCosts,
  });

  await maybeReopenTerminalSession(
    tx,
    {
      persistedStatus: toReopenPersistedStatus(existing?.artifact?.status),
      incomingStatus: session.status,
      maxEventCreatedAt,
      persistedSessionEndedAt: input.guardedSessionEndedAt,
    },
    {
      artifactId,
      incomingStatus: session.status,
      incomingAwaitingInputSince: toDate(session.awaitingInputSince),
    }
  );

  return { activityTilingSkipReason, unstorableCounterFields };
}

function toReopenPersistedStatus(
  status: string | null | undefined
): SessionStatus | null {
  return status ? normalizeSessionStatus(status) : null;
}
