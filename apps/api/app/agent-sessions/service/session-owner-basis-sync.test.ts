import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
} from "@repo/api/src/types/agent-session";
import { SessionOwnerBasis } from "@repo/api/src/types/session-owner-basis";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDefaultAgentSessionEventMocks,
  buildDefaultAgentSessionMocks,
  buildSlugCounterMock,
  buildSyncedSession,
  installDb,
  persistedSessionDetail,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { parseDesktopAgentSessionsPayload } from "@/lib/desktop-agent-sessions-schema";
import { agentSessionsService } from "../service";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const BATCH_ID = "0196f2df-5b7d-7e72-9e4c-8d8af9fba141";

function parseOne(extras: Record<string, unknown>) {
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: BATCH_ID,
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: 1,
    sessions: [buildSyncedSession(extras)],
  });
  if (!parsed.ok) {
    throw new Error(`payload rejected: ${parsed.reason}`);
  }
  return parsed.payload;
}

async function upsertCallsFor(extras: Record<string, unknown>) {
  const sessionUpsert = vi
    .fn()
    .mockResolvedValue(persistedSessionDetail("persisted-session-1"));
  installDb({
    computeTarget: {
      findFirst: vi.fn().mockResolvedValue({ id: "target-1" }),
      update: vi.fn().mockResolvedValue({ id: "target-1" }),
    },
    slugCounter: buildSlugCounterMock(),
    sessionDetail: buildDefaultAgentSessionMocks({ upsert: sessionUpsert }),
    agentSessionEvent: buildDefaultAgentSessionEventMocks(),
    agentSessionTokenUsage: {
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  });
  await agentSessionsService.upsertSessions(
    { organizationId: "org-1", userId: "user-1", computeTargetId: "target-1" },
    parseOne(extras)
  );
  return sessionUpsert.mock.calls;
}

describe("session owner basis sync (ISS-14301)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("persists a known basis on both the create and the update arm", async () => {
    const calls = await upsertCallsFor({
      ownerBasis: SessionOwnerBasis.GuestWindowClaim,
    });
    expect(calls).toHaveLength(1);
    const [[args]] = calls;
    expect(args.create.ownerBasis).toBe(SessionOwnerBasis.GuestWindowClaim);
    expect(args.update.ownerBasis).toBe(SessionOwnerBasis.GuestWindowClaim);
  });

  it("accepts an old-shape payload with no basis and writes nothing for it", async () => {
    const calls = await upsertCallsFor({});
    expect(calls).toHaveLength(1);
    const [[args]] = calls;
    expect(args.create).not.toHaveProperty("ownerBasis");
    expect(args.update).not.toHaveProperty("ownerBasis");
  });

  it.each([
    ["a newer client's member", "basis_from_a_newer_build"],
    ["null", null],
    ["a non-string", 7],
  ])(
    "degrades %s to unknown without rejecting the session",
    async (_label, value) => {
      const payload = parseOne({ ownerBasis: value });
      expect(payload.sessions).toHaveLength(1);
      expect(payload.sessions[0]?.ownerBasis).toBeUndefined();

      const calls = await upsertCallsFor({ ownerBasis: value });
      expect(calls).toHaveLength(1);
      const [[args]] = calls;
      expect(args.create).not.toHaveProperty("ownerBasis");
      expect(args.update).not.toHaveProperty("ownerBasis");
    }
  );
});
