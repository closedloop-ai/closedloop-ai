import {
  BranchIdentityAvailability,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import { describe, expect, it, vi } from "vitest";
import { createMockDb } from "@/__tests__/support/branches/branch-read-service.test-helpers";
import { projectOwner } from "./branch-owner-projection";
import { resolveBranchIdentities } from "./identity-attribution";
import type { SessionBranchIdentityEvidence } from "./session-usage-window";

const ORGANIZATION_ID = "org-1";
const BRANCH_ID = "branch-1";
const OWNER_ID = "user-1";
const LATER_OWNER_ID = "user-2";
const CONNECTED_FIRST_NAME = "Kevin";
const CONNECTED_DISPLAY_NAME = `${CONNECTED_FIRST_NAME} Example`;
const CLERK_AVATAR_URL = "https://img.clerk.com/owner-avatar.png";
const LEGACY_CONNECTION_AVATAR_URL =
  "https://avatars.githubusercontent.com/u/1000";
const EARLIEST = new Date("2026-01-01T00:00:00.000Z");
const LATER = new Date("2026-01-02T00:00:00.000Z");

describe("branch owner from push links", () => {
  it("names the earliest push's session owner when firstPushedAt was never stamped", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: null,
      links: [pushLink({ userId: OWNER_ID, observedAt: EARLIEST })],
    });

    expect(identity?.person?.userId).toBe(OWNER_ID);
    expect(identity?.availability).toBe(BranchIdentityAvailability.Complete);
  });

  it("uses the linked Clerk photo when the GitHub connection has no avatar", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: EARLIEST,
      links: [pushLink({ userId: connectedUserId(0), observedAt: EARLIEST })],
      connectedLogins: ["whitlockk"],
      connectedUserAvatarUrl: CLERK_AVATAR_URL,
    });

    expect(identity?.person?.avatarUrl).toBe(CLERK_AVATAR_URL);
  });

  it("prefers the linked Clerk photo over a legacy GitHub connection avatar", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: EARLIEST,
      links: [pushLink({ userId: connectedUserId(0), observedAt: EARLIEST })],
      connectedLogins: ["whitlockk"],
      connectedUserAvatarUrl: CLERK_AVATAR_URL,
      connectionAvatarUrl: LEGACY_CONNECTION_AVATAR_URL,
    });

    expect(identity?.person?.avatarUrl).toBe(CLERK_AVATAR_URL);
    expect(identity?.person?.provider).toBe(BranchPersonProvider.GitHub);
    expect(identity?.person?.id).toBe("1000");
    expect(identity?.person?.login).toBe("whitlockk");
  });

  it("has no Owner photo when the linked user has no Clerk avatar", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: EARLIEST,
      links: [pushLink({ userId: connectedUserId(0), observedAt: EARLIEST })],
      connectedLogins: ["whitlockk"],
      connectionAvatarUrl: LEGACY_CONNECTION_AVATAR_URL,
    });

    expect(identity?.person?.avatarUrl).toBeUndefined();
  });

  it("picks the earliest of several undated-branch pushes, not the latest", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: null,
      links: [
        pushLink({ userId: LATER_OWNER_ID, observedAt: LATER }),
        pushLink({ userId: OWNER_ID, observedAt: EARLIEST }),
      ],
    });

    expect(identity?.person?.userId).toBe(OWNER_ID);
  });

  it("keeps firstPushedAt as the pin when the branch has one", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: LATER,
      links: [
        pushLink({ userId: OWNER_ID, observedAt: EARLIEST }),
        pushLink({ userId: LATER_OWNER_ID, observedAt: LATER }),
      ],
    });

    expect(identity?.person?.userId).toBe(LATER_OWNER_ID);
  });

  it("still reports a pushless branch as complete and unattributed", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: null,
      links: [
        pushLink({
          userId: OWNER_ID,
          observedAt: EARLIEST,
          method: "checkout",
        }),
      ],
    });

    expect(identity?.person).toBeNull();
    expect(identity?.availability).toBe(BranchIdentityAvailability.Complete);
  });

  it("reports a push whose owner does not resolve as incomplete, never complete", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: null,
      links: [pushLink({ userId: null, observedAt: EARLIEST })],
    });

    expect(identity?.person).toBeNull();
    expect(identity?.availability).toBe(BranchIdentityAvailability.Incomplete);
  });

  it("keeps the dated push's owner but reports a mixed push set incomplete", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: null,
      links: [
        pushLink({ userId: OWNER_ID, observedAt: EARLIEST }),
        pushLink({ userId: LATER_OWNER_ID, observedAt: null }),
      ],
    });

    expect(identity?.person?.userId).toBe(OWNER_ID);
    expect(identity?.availability).toBe(BranchIdentityAvailability.Incomplete);
  });

  it("keeps firstPushedAt authoritative alongside an undated push", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: EARLIEST,
      links: [
        pushLink({ userId: OWNER_ID, observedAt: EARLIEST }),
        pushLink({ userId: LATER_OWNER_ID, observedAt: null }),
      ],
    });

    expect(identity?.person?.userId).toBe(OWNER_ID);
    expect(identity?.availability).toBe(BranchIdentityAvailability.Complete);
  });

  it("reports a push link with no observed instant as incomplete", async () => {
    const identity = await projectOwnerIdentity({
      firstPushedAt: null,
      links: [pushLink({ userId: OWNER_ID, observedAt: null })],
    });

    expect(identity?.person).toBeNull();
    expect(identity?.availability).toBe(BranchIdentityAvailability.Incomplete);
  });
});

describe("PR-author Collaborator candidates", () => {
  it("names a PR-author collaborator by display name, not by bare login", async () => {
    const projections = await resolveBranchIdentities(
      identityClient(["whitlockk"]),
      ORGANIZATION_ID,
      [
        {
          branchId: BRANCH_ID,
          assigneeId: null,
          firstPushedAt: null,
          associatedPullRequestCount: 1,
          pullRequestAuthorLogins: ["whitlockk"],
        },
      ],
      []
    );

    expect(
      projections
        .get(BRANCH_ID)
        ?.collaborators.people.find((person) => person.login === "whitlockk")
        ?.displayName
    ).toBe(CONNECTED_DISPLAY_NAME);
  });

  it("keeps the GitHub photo for a PR collaborator candidate", async () => {
    const projections = await resolveBranchIdentities(
      identityClient(
        ["whitlockk"],
        CLERK_AVATAR_URL,
        LEGACY_CONNECTION_AVATAR_URL
      ),
      ORGANIZATION_ID,
      [
        {
          branchId: BRANCH_ID,
          assigneeId: null,
          firstPushedAt: null,
          associatedPullRequestCount: 1,
          pullRequestAuthorLogins: ["whitlockk"],
        },
      ],
      []
    );

    expect(
      projections
        .get(BRANCH_ID)
        ?.collaborators.people.find((person) => person.id === "1000")?.avatarUrl
    ).toBe(LEGACY_CONNECTION_AVATAR_URL);
  });
});

describe("branch Owner is the branch's assignee", () => {
  it("names the assignee even when the earliest push names someone else", async () => {
    const identity = await assigneeOwnerFor(OWNER_ID, [
      pushLink({ userId: LATER_OWNER_ID, observedAt: EARLIEST }),
    ]);

    expect(identity?.person?.userId).toBe(OWNER_ID);
    expect(identity?.availability).toBe(BranchIdentityAvailability.Complete);
  });
});

async function projectOwnerIdentity({
  firstPushedAt,
  links,
  connectedLogins = [],
  connectedUserAvatarUrl,
  connectionAvatarUrl,
}: {
  firstPushedAt: Date | null;
  links: readonly SessionBranchIdentityEvidence[];
  connectedLogins?: readonly string[];
  connectedUserAvatarUrl?: string;
  connectionAvatarUrl?: string;
}) {
  const connections = gitHubConnections(connectedLogins, connectionAvatarUrl);
  return await Promise.resolve(
    projectOwner(
      { branchId: BRANCH_ID, firstPushedAt },
      new Map(connections.map((connection) => [connection.userId, connection])),
      userDirectory(connectedLogins, connectedUserAvatarUrl),
      links.map((link) => ({
        ...link,
        pusherUserId: sessionCreators.get(link.sourceId) ?? null,
      }))
    )
  );
}

function gitHubConnections(
  connectedLogins: readonly string[],
  connectionAvatarUrl?: string
) {
  return connectedLogins.map((login, index) => ({
    userId: connectedUserId(index),
    githubUserId: `${1000 + index}`,
    login,
    avatarUrl: connectionAvatarUrl ?? null,
    profileUrl: null,
  }));
}

function userDirectory(
  connectedLogins: readonly string[],
  connectedUserAvatarUrl?: string
) {
  return new Map(
    [
      nativeUser(OWNER_ID, "Avery", "avery@example.com"),
      nativeUser(LATER_OWNER_ID, "Blake", "blake@example.com"),
      ...connectedLogins.map((login, index) =>
        nativeUser(
          connectedUserId(index),
          CONNECTED_FIRST_NAME,
          `${login || "blank"}@example.com`,
          connectedUserAvatarUrl ?? null
        )
      ),
    ].map((user) => [user.id, user])
  );
}

function identityClient(
  connectedLogins: readonly string[] = [],
  connectedUserAvatarUrl?: string,
  connectionAvatarUrl?: string
) {
  const connections = gitHubConnections(connectedLogins, connectionAvatarUrl);
  const directory = userDirectory(connectedLogins, connectedUserAvatarUrl);
  return {
    ...createMockDb(),
    $queryRaw: vi.fn().mockResolvedValue([]),
    artifact: {
      findMany: vi
        .fn()
        .mockImplementation(
          (args: { where: { id: { in: readonly string[] } } }) =>
            Promise.resolve(
              args.where.id.in
                .filter((id) => sessionCreators.has(id))
                .map((id) => ({ id, createdById: sessionCreators.get(id) }))
            )
        ),
    },
    comment: { findMany: vi.fn().mockResolvedValue([]) },
    gitHubCommentProjection: { findMany: vi.fn().mockResolvedValue([]) },
    gitHubUserConnection: { findMany: vi.fn().mockResolvedValue(connections) },
    user: {
      findMany: vi
        .fn()
        .mockImplementation(
          (args: { where: { id: { in: readonly string[] } } }) =>
            Promise.resolve(
              args.where.id.in
                .map((id) => directory.get(id))
                .filter((user) => user !== undefined)
            )
        ),
    },
  } as never;
}

async function assigneeOwnerFor(
  assigneeId: string | null,
  links: readonly SessionBranchIdentityEvidence[]
) {
  const projections = await resolveBranchIdentities(
    identityClient(),
    ORGANIZATION_ID,
    [
      {
        branchId: BRANCH_ID,
        assigneeId,
        firstPushedAt: EARLIEST,
        associatedPullRequestCount: 0,
      },
    ],
    links
  );
  return projections.get(BRANCH_ID)?.ownerIdentity;
}

function connectedUserId(index: number): string {
  return `gh-user-${index}`;
}

function nativeUser(
  id: string,
  firstName: string,
  email: string,
  avatarUrl: string | null = null
) {
  return {
    id,
    clerkId: `clerk-${id}`,
    email,
    firstName,
    lastName: "Example",
    avatarUrl,
  };
}

let linkSequence = 0;
const sessionCreators = new Map<string, string | null>();

function pushLink({
  userId,
  observedAt,
  method = "git_push",
}: {
  userId: string | null;
  observedAt: Date | null;
  method?: string;
}): SessionBranchIdentityEvidence {
  linkSequence += 1;
  const sourceId = `session-${linkSequence}`;
  sessionCreators.set(sourceId, userId);
  return {
    targetId: BRANCH_ID,
    sourceId,
    branchParticipationMethod: method,
    branchParticipationObservedAt: observedAt,
  };
}
