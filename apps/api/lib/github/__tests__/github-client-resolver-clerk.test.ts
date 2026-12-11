import {
  GitHubAccessDenialReason,
  GitHubCredentialKind,
} from "@repo/api/src/types/github";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  GitHubInstallationStatus: {
    PENDING_CLAIM: "PENDING_CLAIM",
    ACTIVE: "ACTIVE",
    SUSPENDED: "SUSPENDED",
    UNINSTALLED: "UNINSTALLED",
  },
}));

vi.mock("@repo/github/installation-auth", () => ({
  getInstallationOctokit: vi.fn(),
}));

vi.mock("@repo/auth/server", () => ({
  clerkClient: vi.fn(),
}));

vi.mock("@repo/observability/log", () => ({
  log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

import { clerkClient } from "@repo/auth/server";
import { withDb } from "@repo/database";
import { GitHubSyncHealthState } from "@/lib/github/github-access";
import { getGitHubClient } from "@/lib/github/github-client-resolver";
import {
  APP_USER_CONNECTION,
  type GitHubAccessDbStub,
  makeResolverDb,
  NOW,
  type ResolverConnectionFixture,
  USER_TARGET_INPUT,
  type WithDbMock,
  wireDb,
} from "./github-access-test-fixtures";

const mockWithDb = withDb as unknown as WithDbMock;
const mockClerkClient = clerkClient as unknown as ReturnType<typeof vi.fn>;

function githubFetch() {
  return vi.fn(() =>
    Promise.resolve(
      new Response(JSON.stringify({ id: 4242, login: "octocat" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      })
    )
  );
}

function wireClerkToken(scopes: string[]) {
  const getUserOauthAccessToken = vi.fn().mockResolvedValue({
    data: [{ token: "gho_from_clerk", scopes, externalAccountId: "eac_1" }],
  });
  mockClerkClient.mockResolvedValue({ users: { getUserOauthAccessToken } });
  return getUserOauthAccessToken;
}

function wireClerkNoAccount() {
  const getUserOauthAccessToken = vi.fn().mockResolvedValue({ data: [] });
  mockClerkClient.mockResolvedValue({ users: { getUserOauthAccessToken } });
  return getUserOauthAccessToken;
}

function wireClerkFailure(status: number) {
  const getUserOauthAccessToken = vi
    .fn()
    .mockRejectedValue(Object.assign(new Error("clerk"), { status }));
  mockClerkClient.mockResolvedValue({ users: { getUserOauthAccessToken } });
  return getUserOauthAccessToken;
}

function makeClerkDb(
  connection: ResolverConnectionFixture | null
): GitHubAccessDbStub {
  const db = makeResolverDb(connection);
  db.gitHubUserConnection.create = vi
    .fn()
    .mockResolvedValue({ id: "connection-new", rateLimitTier: null });
  return db;
}

const CLERK_REGISTRY_CONNECTION: ResolverConnectionFixture = {
  ...APP_USER_CONNECTION,
  githubUserId: "4242",
};

describe("getGitHubClient (Clerk credential source)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("resolves an oauth_user client from Clerk", async () => {
    wireClerkToken(["repo", "read:org"]);
    const db = makeClerkDb({ ...CLERK_REGISTRY_CONNECTION });
    wireDb(mockWithDb, db);

    const result = await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("expected a resolved client");
    }
    expect(result.value.kind).toBe(GitHubCredentialKind.OauthUser);
    expect(result.value.actingAs).toEqual({
      githubUserId: "4242",
      login: "octocat",
    });
  });

  it("mirrors Clerk's scopes onto the registry row so tier-2 filters can match", async () => {
    wireClerkToken(["repo", "read:org"]);
    const db = makeClerkDb({ ...CLERK_REGISTRY_CONNECTION });
    wireDb(mockWithDb, db);

    await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(db.gitHubUserConnection.updateMany).toHaveBeenCalledWith({
      where: {
        id: "connection-1",
        organizationId: "org-1",
        userId: "user-1",
      },
      data: { scopes: ["repo", "read:org"], lastUsedAt: NOW },
    });
  });

  it("re-anchors identity and drops stale verdicts when the linked account changes", async () => {
    wireClerkToken(["repo"]);
    const db = makeClerkDb({ ...APP_USER_CONNECTION, githubUserId: "9001" });
    wireDb(mockWithDb, db);

    const result = await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(result.ok && result.value.actingAs).toEqual({
      githubUserId: "4242",
      login: "octocat",
    });
    expect(db.gitHubUserConnection.updateMany).toHaveBeenCalledWith({
      where: {
        id: "connection-1",
        organizationId: "org-1",
        userId: "user-1",
      },
      data: {
        scopes: ["repo"],
        githubUserId: "4242",
        login: "octocat",
        normalizedLogin: "octocat",
        lastUsedAt: NOW,
      },
    });
    expect(db.gitHubAccessCapability.deleteMany).toHaveBeenCalledWith({
      where: {
        githubUserConnectionId: "connection-1",
        organizationId: "org-1",
      },
    });
  });

  it("skips the registry write inside the sample interval", async () => {
    wireClerkToken(["repo"]);
    const db = makeClerkDb({
      ...APP_USER_CONNECTION,
      lastUsedAt: new Date("2026-07-30T11:59:00.000Z"),
    });
    wireDb(mockWithDb, db);

    await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(db.gitHubUserConnection.updateMany).not.toHaveBeenCalled();
  });

  it("creates a token-less registry row from GitHub identity on first use", async () => {
    wireClerkToken(["repo"]);
    const db = makeClerkDb(null);
    wireDb(mockWithDb, db);

    const result = await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(result.ok).toBe(true);
    expect(db.gitHubUserConnection.create).toHaveBeenCalledWith({
      data: {
        organizationId: "org-1",
        userId: "user-1",
        githubUserId: "4242",
        login: "octocat",
        normalizedLogin: "octocat",
        scopes: ["repo"],
        lastUsedAt: NOW,
      },
      select: { id: true, rateLimitTier: true },
    });
  });

  it("reports not_connected when the user has no Clerk-linked account", async () => {
    wireClerkNoAccount();
    const db = makeClerkDb({ ...APP_USER_CONNECTION });
    wireDb(mockWithDb, db);

    const result = await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(result).toEqual({
      ok: false,
      error: { reason: GitHubAccessDenialReason.NotConnected },
    });
  });

  it("reports unavailable — not not_connected — when Clerk is down", async () => {
    wireClerkFailure(503);
    const db = makeClerkDb({ ...APP_USER_CONNECTION });
    wireDb(mockWithDb, db);

    const result = await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(result).toEqual({
      ok: false,
      error: { reason: GitHubAccessDenialReason.Unavailable },
    });
  });

  it("reports insufficient_scope for a grant without repo", async () => {
    wireClerkToken(["read:user"]);
    const db = makeClerkDb({ ...APP_USER_CONNECTION });
    wireDb(mockWithDb, db);

    const result = await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(result).toEqual({
      ok: false,
      error: { reason: GitHubAccessDenialReason.InsufficientScope },
    });
  });

  it("retires the registry row when Clerk reports the link is gone", async () => {
    wireClerkNoAccount();
    const db = makeClerkDb({ ...APP_USER_CONNECTION });
    wireDb(mockWithDb, db);

    await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(db.gitHubUserConnection.updateMany).toHaveBeenCalledWith({
      where: {
        id: "connection-1",
        organizationId: "org-1",
        revokedAt: null,
        OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: NOW } }],
      },
      data: {
        revokedAt: NOW,
        healthState: GitHubSyncHealthState.Unhealthy,
      },
    });
    expect(db.gitHubAccessCapability.deleteMany).toHaveBeenCalledWith({
      where: {
        githubUserConnectionId: "connection-1",
        organizationId: "org-1",
      },
    });
  });

  it("clears the retirement on the next resolution Clerk can serve", async () => {
    wireClerkToken(["repo"]);
    const db = makeClerkDb({
      ...CLERK_REGISTRY_CONNECTION,
      revokedAt: new Date("2026-07-29T12:00:00.000Z"),
      lastUsedAt: NOW,
    });
    wireDb(mockWithDb, db);

    await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(db.gitHubUserConnection.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          revokedAt: null,
          healthState: GitHubSyncHealthState.Healthy,
        }),
      })
    );
  });

  it("keeps the verdicts when the retirement loses to a concurrent relink", async () => {
    wireClerkNoAccount();
    const db = makeClerkDb({ ...APP_USER_CONNECTION });
    db.gitHubUserConnection.updateMany = vi
      .fn()
      .mockResolvedValue({ count: 0 });
    wireDb(mockWithDb, db);

    await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(db.gitHubUserConnection.updateMany).toHaveBeenCalled();
    expect(db.gitHubAccessCapability.deleteMany).not.toHaveBeenCalled();
  });

  it("leaves the registry row alone when Clerk is merely unreachable", async () => {
    wireClerkFailure(503);
    const db = makeClerkDb({ ...APP_USER_CONNECTION });
    wireDb(mockWithDb, db);

    await getGitHubClient(USER_TARGET_INPUT, {
      now: NOW,
      fetch: githubFetch(),
    });

    expect(db.gitHubUserConnection.updateMany).not.toHaveBeenCalled();
    expect(db.gitHubAccessCapability.deleteMany).not.toHaveBeenCalled();
  });
});
