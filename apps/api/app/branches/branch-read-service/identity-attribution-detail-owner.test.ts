import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";
import { createMockDb } from "@/__tests__/support/branches/branch-read-service.test-helpers";
import {
  resolveBranchDetailIdentityData,
  resolveBranchListIdentityData,
} from "./identity-attribution";

const ORGANIZATION_ID = "org-1";
const BRANCH_ID = "branch-1";
const SESSION_ID = "session-1";
const OWNER_ID = "user-1";
const UNRESOLVABLE_OWNER_ID = "user-gone";
const NAMELESS_OWNER_ID = "user-nameless";

describe("list identity reuse", () => {
  it("preserves session-keyed owner profiles without a second identity-directory read", async () => {
    const { db, userFindMany } = detailClient([
      { sessionId: SESSION_ID, ownerId: OWNER_ID },
    ]);
    const canonical = await resolveBranchListIdentityData(
      db,
      ORGANIZATION_ID,
      [branchRow()],
      undefined
    );
    expect(
      canonical.lifetime.get(BRANCH_ID)?.sessionOwnerProfileById.get(SESSION_ID)
        ?.name
    ).toBe("Avery Example");
    userFindMany.mockClear();
    const windowed = await resolveBranchListIdentityData(
      db,
      ORGANIZATION_ID,
      [branchRow()],
      {
        startDate: new Date("2026-01-01T00:00:00Z"),
        endDate: new Date("2026-01-02T00:00:00Z"),
      },
      canonical
    );
    expect(windowed.identityByBranch).toBe(canonical.identityByBranch);
    expect(
      windowed.windowed.get(BRANCH_ID)?.sessionOwnerProfileById.get(SESSION_ID)
    ).toEqual({ name: "Avery Example", avatarUrl: "https://a.test/avery.png" });
    expect(
      windowed.lifetime.get(BRANCH_ID)?.sessionOwnerProfileById.get(SESSION_ID)
    ).toEqual({ name: "Avery Example", avatarUrl: "https://a.test/avery.png" });
    expect(userFindMany).not.toHaveBeenCalled();
  });
});

describe("resolveBranchDetailIdentityData owner profiles", () => {
  it("attaches the resolved owner profile so the projection does not report it unavailable", async () => {
    const { db } = detailClient([{ sessionId: SESSION_ID, ownerId: OWNER_ID }]);

    const { usageByBranch, nameById } = await resolveBranchDetailIdentityData(
      db,
      ORGANIZATION_ID,
      branchRow()
    );

    const usage = usageByBranch.get(BRANCH_ID);
    expect(usage?.sessionOwnerById.get(SESSION_ID)).toBe(OWNER_ID);
    expect(usage?.sessionOwnerProfileById.get(SESSION_ID)).toEqual({
      name: "Avery Example",
      avatarUrl: "https://a.test/avery.png",
    });
    expect(nameById.get(OWNER_ID)).toBe("Avery Example");
  });

  it("leaves an owner the directory cannot resolve without a profile", async () => {
    const { db } = detailClient([
      { sessionId: SESSION_ID, ownerId: UNRESOLVABLE_OWNER_ID },
    ]);

    const { usageByBranch, nameById } = await resolveBranchDetailIdentityData(
      db,
      ORGANIZATION_ID,
      branchRow()
    );

    const usage = usageByBranch.get(BRANCH_ID);
    expect(usage?.sessionOwnerById.get(SESSION_ID)).toBe(UNRESOLVABLE_OWNER_ID);
    expect(usage?.sessionOwnerProfileById.get(SESSION_ID)).toBeUndefined();
    expect(nameById.get(UNRESOLVABLE_OWNER_ID)).toBeUndefined();
  });

  it("gives an owner with no name parts no profile, so their email is never the chip name", async () => {
    const { db } = detailClient([
      { sessionId: SESSION_ID, ownerId: NAMELESS_OWNER_ID },
    ]);

    const { usageByBranch, nameById } = await resolveBranchDetailIdentityData(
      db,
      ORGANIZATION_ID,
      branchRow()
    );

    const usage = usageByBranch.get(BRANCH_ID);
    expect(usage?.sessionOwnerById.get(SESSION_ID)).toBe(NAMELESS_OWNER_ID);
    expect(usage?.sessionOwnerProfileById.get(SESSION_ID)).toBeUndefined();
    expect(nameById.get(NAMELESS_OWNER_ID)).toBe("private-owner@example.com");
  });

  it("adds no User read to the two this path already issued", async () => {
    const { db, userFindMany } = detailClient([
      { sessionId: "session-a", ownerId: OWNER_ID },
      { sessionId: "session-b", ownerId: OWNER_ID },
      { sessionId: "session-c", ownerId: null },
    ]);

    await resolveBranchDetailIdentityData(db, ORGANIZATION_ID, branchRow());

    expect(userFindMany).toHaveBeenCalledTimes(2);
    for (const call of userFindMany.mock.calls) {
      expect(call[0]?.where).toMatchObject({
        organizationId: ORGANIZATION_ID,
      });
    }
  });
});

function branchRow() {
  return {
    id: BRANCH_ID,
    assigneeId: null,
    branch: { firstPushedAt: new Date("2026-01-01T00:00:00.000Z") },
    pullRequestDetails: [],
  };
}

function detailClient(
  sessions: readonly { sessionId: string; ownerId: string | null }[]
) {
  const userFindMany = vi.fn().mockResolvedValue([
    {
      id: OWNER_ID,
      clerkId: "clerk-owner",
      email: "avery@example.com",
      firstName: "Avery",
      lastName: "Example",
      avatarUrl: "https://a.test/avery.png",
    },
    {
      id: NAMELESS_OWNER_ID,
      clerkId: "clerk-nameless-owner",
      email: "private-owner@example.com",
      firstName: null,
      lastName: null,
      avatarUrl: null,
    },
  ]);
  const db = {
    ...createMockDb(),
    artifactLink: {
      findMany: vi.fn().mockResolvedValue(sessions.map(linkRow)),
    },
    artifact: {
      findMany: vi.fn().mockResolvedValue(
        sessions.map(({ sessionId, ownerId }) => ({
          id: sessionId,
          createdById: ownerId,
        }))
      ),
    },
    $queryRaw: vi.fn().mockResolvedValue([]),
    agentSessionTokenEvent: { findMany: vi.fn().mockResolvedValue([]) },
    comment: { findMany: vi.fn().mockResolvedValue([]) },
    gitHubCommentProjection: { findMany: vi.fn().mockResolvedValue([]) },
    gitHubUserConnection: { findMany: vi.fn().mockResolvedValue([]) },
    user: { findMany: userFindMany },
  };
  return { db: db as never, userFindMany };
}

function linkRow({
  sessionId,
  ownerId,
}: {
  sessionId: string;
  ownerId: string | null;
}) {
  return {
    targetId: BRANCH_ID,
    sourceId: sessionId,
    branchParticipation: BranchParticipationKind.Wrote,
    branchParticipationMethod: "git_push",
    branchParticipationObservedAt: new Date("2026-01-01T00:00:00.000Z"),
    metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
    source: {
      name: sessionId,
      slug: sessionId,
      status: "inactive",
      assigneeId: ownerId,
      session: {
        artifactId: sessionId,
        externalSessionId: `ext-${sessionId}`,
        harness: "claude",
        sessionStartedAt: new Date("2026-01-01T00:00:00.000Z"),
        sessionEndedAt: new Date("2026-01-01T01:00:00.000Z"),
        lastActivityAt: new Date("2026-01-01T01:00:00.000Z"),
        awaitingInputSince: null,
        endsWithError: false,
        estimatedCost: null,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        turns: 1,
        toolUseCount: 0,
        componentInvocationCount: 0,
        billingMode: null,
      },
    },
  };
}
