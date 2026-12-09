import { Harness } from "@repo/api/src/types/agent-component";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  type SyncedAgentSession,
  type SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { upsertSessionsBatch } from "./upsert-sessions-batch";

const ownership = vi.hoisted(() => ({ dispatch: vi.fn() }));
vi.mock("@/lib/ownership-notifications", () => ({
  dispatchOwnershipNotifications: ownership.dispatch,
  dispatchInferredOwnershipNotifications: vi.fn(),
}));
const SESSION_COUNT = 2;
const EVENTS_PER_SESSION = 2;
const STARTED_AT = "2026-09-20T10:00:00.000Z";
const UPDATED_AT = "2026-09-20T11:00:00.000Z";
const tracker = createCommittedTestOrganizationTracker();
afterAll(() => tracker.cleanup());
describe.skipIf(!keys().DATABASE_URL)(
  "session ingest ownership producer",
  () => {
    it("dispatches uploader ownership after commit and stays silent on replay", async () => {
      const organizationId = await tracker.create();
      const user = await createTestUser(organizationId);
      const computeTargetId = await createComputeTarget(
        organizationId,
        user.id,
        "notification-ingest"
      );
      ownership.dispatch.mockImplementation(() => {
        expect(withDb.inTransaction()).toBe(false);
      });
      const context = { organizationId, userId: user.id, computeTargetId };
      await upsertSessionsBatch(context, buildPayload(SESSION_COUNT));
      expect(ownership.dispatch).toHaveBeenCalledTimes(SESSION_COUNT);
      expect(ownership.dispatch).toHaveBeenCalledWith(organizationId, [
        expect.objectContaining({
          organizationId,
          assigneeId: user.id,
          actorId: user.id,
          isCreate: true,
        }),
      ]);
      ownership.dispatch.mockClear();
      await upsertSessionsBatch(context, buildPayload(SESSION_COUNT));
      expect(
        ownership.dispatch.mock.calls.every(([, inputs]) => inputs.length === 0)
      ).toBe(true);
    });
  }
);
function buildEvent(
  sessionIndex: number,
  eventIndex: number
): SyncedAgentSessionEvent {
  return {
    externalEventId: `iss11312-boundary-event-${sessionIndex}-${eventIndex}`,
    eventType: "assistant",
    createdAt: STARTED_AT,
  };
}

function buildSession(index: number): SyncedAgentSession {
  return {
    externalSessionId: `iss11312-boundary-session-${index}`,
    name: `ISS-11312 boundary session ${index}`,
    status: SESSION_STATUS.ACTIVE,
    harness: Harness.Claude,
    cwd: "/tmp/iss11312-boundary",
    startedAt: STARTED_AT,
    updatedAt: UPDATED_AT,
    agents: [],
    events: Array.from({ length: EVENTS_PER_SESSION }, (_, eventIndex) =>
      buildEvent(index, eventIndex)
    ),
    tokenUsageByModel: [],
  };
}

function buildPayload(sessionCount: number): DesktopAgentSessionsPayload {
  const sessions = Array.from({ length: sessionCount }, (_, index) =>
    buildSession(index)
  );
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "0b6a1d3e-4c5f-4a2b-9d8e-1f2a3b4c5d6e",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,
  };
}
