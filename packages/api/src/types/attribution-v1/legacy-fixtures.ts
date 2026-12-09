import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsSyncResponse,
  type SyncedAgentSession,
  type SyncedAgentSessionTokenEvent,
} from "../agent-session.ts";
import { SESSION_STATUS } from "../session-status.ts";
import { TokenSourceIdentityAvailability } from "../token-cost-provenance.ts";
import {
  ATTRIBUTION_LEGACY_HEADER,
  ATTRIBUTION_PROTOCOL_VERSION,
} from "./constants.ts";
import { fixtureId } from "./fixtures.ts";

const time = "2026-12-04T10:00:00Z";
const existingEvent = {
  externalEventId: "fixture-event-original",
  model: fixtureId.Model,
  createdAt: time,
  inputTokens: 10,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  sourceIdentity: {
    availability: TokenSourceIdentityAvailability.Available,
    scheme: "fixture-record-v1",
    sourceRecordIds: ["fixture-original-source"],
  },
} satisfies SyncedAgentSessionTokenEvent;

const legacySessionFixture = {
  externalSessionId: fixtureId.Session,
  startedAt: time,
  updatedAt: time,
  status: SESSION_STATUS.ACTIVE,
  agents: [],
  events: [],
  tokenUsageByModel: [],
  tokenEvents: [existingEvent],
} satisfies SyncedAgentSession;

export const ordinarySyncFixtures = {
  batch: {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "33333333-3333-4333-8333-333333333333",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [legacySessionFixture],
  },
  reply: { synced: true } satisfies DesktopAgentSessionsSyncResponse,
  newSenderHeaders: {
    [ATTRIBUTION_LEGACY_HEADER]: String(ATTRIBUTION_PROTOCOL_VERSION),
  },
  events: {
    existing: existingEvent,
    advisor: {
      ...existingEvent,
      externalEventId: "fixture-event-advisor",
      sourceIdentity: {
        ...existingEvent.sourceIdentity,
        sourceRecordIds: ["fixture-advisor-source"],
      },
    },
    compaction: {
      ...existingEvent,
      externalEventId: "fixture-event-compaction",
      sourceIdentity: {
        ...existingEvent.sourceIdentity,
        sourceRecordIds: ["fixture-compaction-source"],
      },
    },
  },
};

export function declaresLegacyAttributionProtocol(
  header: string | null | undefined
): boolean {
  return header === String(ATTRIBUTION_PROTOCOL_VERSION);
}
