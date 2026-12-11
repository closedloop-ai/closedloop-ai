import { AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS } from "@repo/api/src/types/agent-component";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listByArtifactIds: vi.fn(),
  artifactLinkFindMany: vi.fn(),
}));

vi.mock("../../agent-sessions/service", () => ({
  agentSessionsService: { listByArtifactIds: mocks.listByArtifactIds },
}));

vi.mock("../../agent-sessions/service/logical-session-fold", () => ({
  readCanonicalSessionIdById: (_organizationId: string, ids: string[]) =>
    Promise.resolve(new Map(ids.map((id) => [id, id]))),
  readOrgSessionCopyCanonicalIds: () => Promise.resolve(new Map()),
}));

import {
  resolveDetailSessionTabs,
  SESSION_BRANCH_ATTRIBUTION_ID_CHUNK_SIZE,
} from "../service/detail-session-tabs";

const ORGANIZATION_ID = "org-wiring";

const SESSION_COUNT = 1218;

function db() {
  return {
    artifactLink: { findMany: mocks.artifactLinkFindMany },
  } as unknown as Parameters<typeof resolveDetailSessionTabs>[0];
}

function invCountBySession(): Map<string, number> {
  return new Map(
    Array.from({ length: SESSION_COUNT }, (_, i) => [`session-${i + 1}`, 3])
  );
}

function sessionLastInvoked(): Map<string, Date | null> {
  const base = new Date("2026-01-01T00:00:00Z").getTime();
  return new Map(
    Array.from({ length: SESSION_COUNT }, (_, i) => [
      `session-${i + 1}`,
      new Date(base + i),
    ])
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.artifactLinkFindMany.mockResolvedValue([]);
  mocks.listByArtifactIds.mockResolvedValue([]);
});

describe("ISS-5464 / ISS-9855 detail sessionsTab wiring", () => {
  it("requests the sessions tab under the payload bound", async () => {
    await resolveDetailSessionTabs(
      db(),
      ORGANIZATION_ID,
      invCountBySession(),
      undefined,
      sessionLastInvoked()
    );

    expect(mocks.listByArtifactIds).toHaveBeenCalledWith(
      ORGANIZATION_ID,
      expect.any(Array),
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );
  });

  it("walks every session through branch attribution in bind-sized chunks (ISS-9855)", async () => {
    await resolveDetailSessionTabs(
      db(),
      ORGANIZATION_ID,
      invCountBySession(),
      undefined,
      sessionLastInvoked()
    );

    const chunks = mocks.artifactLinkFindMany.mock.calls.map(
      (call) => call[0].where.sourceId.in as string[]
    );
    expect(chunks).toHaveLength(
      Math.ceil(SESSION_COUNT / SESSION_BRANCH_ATTRIBUTION_ID_CHUNK_SIZE)
    );
    expect(chunks[0]).toHaveLength(SESSION_BRANCH_ATTRIBUTION_ID_CHUNK_SIZE);
    expect(chunks.at(-1)).toHaveLength(
      SESSION_COUNT % SESSION_BRANCH_ATTRIBUTION_ID_CHUNK_SIZE
    );
    const attributionIds = chunks.flat();
    expect(new Set(attributionIds).size).toBe(SESSION_COUNT);
    expect(attributionIds.length).toBeGreaterThan(
      AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS
    );
    expect(attributionIds[0]).toBe(`session-${SESSION_COUNT}`);
    expect(attributionIds.at(-1)).toBe("session-1");
  });

  it("serves the recency head as the sessions page (ISS-9855)", async () => {
    await resolveDetailSessionTabs(
      db(),
      ORGANIZATION_ID,
      invCountBySession(),
      undefined,
      sessionLastInvoked()
    );

    const pageIds = mocks.listByArtifactIds.mock.calls[0][1] as string[];
    expect(pageIds).toHaveLength(AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS);
    expect(pageIds[0]).toBe(`session-${SESSION_COUNT}`);
    expect(pageIds.at(-1)).toBe(
      `session-${SESSION_COUNT - AGENT_COMPONENT_DETAIL_SESSIONS_TAB_MAX_ROWS + 1}`
    );
    expect(pageIds).not.toContain("session-1");
  });

  it("still emits one usageSessions row per session past the payload bound", async () => {
    const { usageSessions } = await resolveDetailSessionTabs(
      db(),
      ORGANIZATION_ID,
      invCountBySession(),
      undefined,
      sessionLastInvoked()
    );

    expect(usageSessions).toHaveLength(SESSION_COUNT);
  });

  it("returns a non-null cursor when sessions exceed the page (ISS-9855)", async () => {
    const { nextCursor, sessionsTabTruncated, branchesTabTruncated } =
      await resolveDetailSessionTabs(
        db(),
        ORGANIZATION_ID,
        invCountBySession(),
        undefined,
        sessionLastInvoked()
      );

    expect(nextCursor).not.toBeNull();
    expect(sessionsTabTruncated).toBe(true);
    expect(branchesTabTruncated).toBe(false);
  });

  it("returns null cursor when sessions fit on one page (ISS-9855)", async () => {
    const small = new Map(
      Array.from({ length: 10 }, (_, i) => [`session-${i + 1}`, 3] as const)
    );
    const smallRecency = new Map(
      Array.from(
        { length: 10 },
        (_, i) =>
          [`session-${i + 1}`, new Date("2026-01-01T00:00:00Z")] as const
      )
    );
    mocks.listByArtifactIds.mockResolvedValue(
      Array.from({ length: 10 }, () => ({}))
    );

    const { nextCursor, sessionsTabTruncated, branchesTabTruncated } =
      await resolveDetailSessionTabs(
        db(),
        ORGANIZATION_ID,
        small,
        undefined,
        smallRecency
      );

    expect(nextCursor).toBeNull();
    expect(sessionsTabTruncated).toBe(false);
    expect(branchesTabTruncated).toBe(false);
  });
});
