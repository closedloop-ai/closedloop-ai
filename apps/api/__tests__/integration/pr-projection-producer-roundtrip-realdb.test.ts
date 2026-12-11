import { GitHubActorType } from "@repo/api/src/types/github-actor";
import { ExternalCommentProvider, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { getUserTokenOctokit } from "@repo/github/user-token-auth";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GitHubServerSyncStatus } from "@/app/integrations/github/sync-service";
import {
  deleteFixture,
  mockProviderSuccess,
  PROVIDER_AUTHOR_ID,
  PROVIDER_AUTHOR_LOGIN,
  PROVIDER_BASE_BRANCH,
  refreshTombstoned,
  SEEDED_BRANCH_BASE,
  seedWriterFixture,
  type WriterFixture,
  wireClerkGitHubToken,
} from "../support/integrations/github/pr-lifecycle-writer.test-fixtures";

vi.mock("@repo/github", async () => {
  const actual =
    await vi.importActual<typeof import("@repo/github")>("@repo/github");
  return {
    ...actual,
    getSinglePullRequestWithProviderResult: vi.fn(),
  };
});

vi.mock("@repo/github/user-token-auth", () => ({
  getUserTokenOctokit: vi.fn(),
}));

vi.mock("@repo/auth/server", () => ({
  clerkClient: vi.fn(),
}));

const hasDatabase = Boolean(keys().DATABASE_URL);

describe.skipIf(!hasDatabase)(
  "ISS-8162 PR projection producer round-trip (real Postgres)",
  () => {
    beforeEach(() => {
      vi.clearAllMocks();
      wireClerkGitHubToken();
      vi.mocked(getUserTokenOctokit).mockReturnValue({
        rest: {
          users: {
            getAuthenticated: vi
              .fn()
              .mockResolvedValue({ data: { id: 4242, login: "iss-6421" } }),
          },
        },
      } as never);
    });

    it("serves the base and author the tombstoned settle persisted", async () => {
      const fixture = await seedWriterFixture("projection-tombstone", {
        createPullRequest: true,
        tombstoned: true,
        withSyncAuthority: true,
      });
      try {
        const legacy = await readPersistedPullRequest(fixture);
        expect(legacy.baseRefName).toBeNull();
        expect(legacy.authorLogin).toBeNull();
        expect(legacy.baseRefName).not.toBe(SEEDED_BRANCH_BASE);

        mockProviderSuccess(fixture);
        await expect(refreshTombstoned(fixture, 0)).resolves.toMatchObject({
          status: GitHubServerSyncStatus.Refreshed,
        });

        const persisted = await readPersistedPullRequest(fixture);
        expect(persisted.baseRefName).toBe(PROVIDER_BASE_BRANCH);
        expect(persisted.authorLogin).toBe(PROVIDER_AUTHOR_LOGIN);
        await expect(readPersistedAuthor(fixture)).resolves.toEqual({
          authorProviderUserId: PROVIDER_AUTHOR_ID,
          authorActorType: GitHubActorType.User,
        });
        await expect(
          withDb((db) =>
            db.externalCommentAuthor.findUnique({
              where: {
                organizationId_provider_providerUserId: {
                  organizationId: fixture.organizationId,
                  provider: ExternalCommentProvider.GITHUB,
                  providerUserId: PROVIDER_AUTHOR_ID,
                },
              },
              select: {
                providerUserId: true,
                user: { select: { active: true } },
              },
            })
          )
        ).resolves.toEqual({
          providerUserId: PROVIDER_AUTHOR_ID,
          user: { active: false },
        });
      } finally {
        await deleteFixture(fixture.organizationId);
      }
    });

    it("keeps a measured login when the tombstoned settle sees no provider author", async () => {
      const fixture = await seedWriterFixture("projection-tombstone-absent", {
        createPullRequest: true,
        tombstoned: true,
        withSyncAuthority: true,
      });
      try {
        await stampMeasuredAuthor(fixture);
        mockProviderSuccess(fixture, {
          authorLogin: null,
          authorProviderUserId: undefined,
          authorActorType: undefined,
        });

        await expect(refreshTombstoned(fixture, 0)).resolves.toMatchObject({
          status: GitHubServerSyncStatus.Refreshed,
        });

        const persisted = await readPersistedPullRequest(fixture);
        expect(persisted.authorLogin).toBe(PROVIDER_AUTHOR_LOGIN);
        expect(persisted.baseRefName).toBe(PROVIDER_BASE_BRANCH);
      } finally {
        await deleteFixture(fixture.organizationId);
      }
    });
  }
);

function readPersistedPullRequest(fixture: WriterFixture) {
  return withDb((db) =>
    db.pullRequestDetail.findFirstOrThrow({
      where: {
        organizationId: fixture.organizationId,
        branchArtifactId: fixture.branchArtifactId,
        number: fixture.pullRequestNumber,
      },
      select: { baseRefName: true, authorLogin: true },
    })
  );
}

function readPersistedAuthor(fixture: WriterFixture) {
  return withDb((db) =>
    db.pullRequestDetail.findFirstOrThrow({
      where: {
        organizationId: fixture.organizationId,
        branchArtifactId: fixture.branchArtifactId,
        number: fixture.pullRequestNumber,
      },
      select: { authorProviderUserId: true, authorActorType: true },
    })
  );
}

async function stampMeasuredAuthor(fixture: WriterFixture): Promise<void> {
  if (!fixture.pullRequestId) {
    throw new Error("the unattributed case requires a seeded pull request");
  }
  await withDb((db) =>
    db.pullRequestDetail.update({
      where: { id: fixture.pullRequestId as string },
      data: { authorLogin: PROVIDER_AUTHOR_LOGIN },
      select: { id: true },
    })
  );
}
