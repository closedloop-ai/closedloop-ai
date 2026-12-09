import { describe, expect, it, vi } from "vitest";
import {
  buildSessionListRecord,
  installDb,
} from "@/__tests__/support/agent-sessions/service.test-harness";
import { agentSessionsService } from "../service";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("./session-list-compiled-read", async () => {
  const { compiledSessionListReadModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return compiledSessionListReadModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const LAST_INGEST_AT = new Date("2026-07-28T09:00:00.000Z");
const LAST_SEEN_AT = new Date("2026-07-31T11:59:40.000Z");
const LAST_ACCEPTED_SYNC_AT = new Date("2026-07-31T11:59:30.000Z");

function installOnlineTargetWithStaleIngest() {
  installDb({
    sessionDetail: {
      findMany: vi.fn().mockResolvedValue([
        buildSessionListRecord({
          artifact: {
            name: "Session on an online, idle target",
            status: "completed",
            slug: "SES-4828",
            project: null,
            sourceLinks: [],
          },
          computeTarget: {
            id: "target-4828",
            machineName: "Ada's MacBook Pro",
            isOnline: true,
            lastSeenAt: LAST_SEEN_AT,
            lastAgentSessionSyncAt: LAST_INGEST_AT,
            lastAgentSessionSyncAttemptAt: LAST_ACCEPTED_SYNC_AT,
          },
        }),
      ]),
      count: vi.fn().mockResolvedValue(1),
    },
  });
}

describe("agent-session projection — compute-target sync watermarks (ISS-4828)", () => {
  it("serves the LANDED-DATA watermark unchanged for an accepted zero-row batch while the target stays online", async () => {
    installOnlineTargetWithStaleIngest();

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    const computeTarget = result.items[0]?.computeTarget;
    expect(computeTarget?.lastAgentSessionSyncAt).toEqual(LAST_INGEST_AT);
    expect(computeTarget?.isOnline).toBe(true);
    expect(computeTarget?.lastSeenAt).toEqual(LAST_SEEN_AT);
  });

  it("serves the ACCEPTED-sync watermark alongside it, so a reader can tell 'synced' from 'ingested'", async () => {
    installOnlineTargetWithStaleIngest();

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    const computeTarget = result.items[0]?.computeTarget;
    expect(computeTarget?.lastAgentSessionSyncAttemptAt).toEqual(
      LAST_ACCEPTED_SYNC_AT
    );
    expect(computeTarget?.lastAgentSessionSyncAttemptAt).not.toEqual(
      computeTarget?.lastAgentSessionSyncAt
    );
  });

  it("serves a never-accepted target's accepted-sync watermark as null rather than borrowing the ingest time", async () => {
    installDb({
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([
          buildSessionListRecord({
            artifact: {
              name: "Session on a never-accepted target",
              status: "completed",
              slug: "SES-4828-null",
              project: null,
              sourceLinks: [],
            },
            computeTarget: {
              id: "target-4828-null",
              machineName: "Fresh Machine",
              isOnline: false,
              lastSeenAt: LAST_SEEN_AT,
              lastAgentSessionSyncAt: LAST_INGEST_AT,
              lastAgentSessionSyncAttemptAt: null,
            },
          }),
        ]),
        count: vi.fn().mockResolvedValue(1),
      },
    });

    const result = await agentSessionsService.findSessions({
      organizationId: "org-1",
      filters: {},
    });

    expect(
      result.items[0]?.computeTarget?.lastAgentSessionSyncAttemptAt
    ).toBeNull();
    expect(result.items[0]?.computeTarget?.lastAgentSessionSyncAt).toEqual(
      LAST_INGEST_AT
    );
  });
});
