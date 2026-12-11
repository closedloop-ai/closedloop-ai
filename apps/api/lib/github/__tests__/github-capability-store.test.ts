import {
  GitHubAccessDenialReason,
  GitHubCredentialKind,
} from "@repo/api/src/types/github";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

import {
  GITHUB_SYNC_REPO_VERDICT_TTL_MS,
  GitHubCapabilityTtlMs,
} from "@/lib/github/github-access";
import {
  activeRepoVerdictBatchWhere,
  activeRepoVerdictWhere,
  type GitHubCapabilityVerdict,
  type GitHubRepoVerdictRow,
  hasActiveNoAccessVerdict,
  hasDurableNoAccessVerdict,
  saveCapabilityVerdict,
} from "@/lib/github/github-capability-store";
import { GITHUB_REPO_SCOPE } from "@/lib/github/github-connection-credential";

const NOW = new Date("2026-07-30T12:00:00.000Z");

const VERDICT: GitHubCapabilityVerdict = {
  organizationId: "org-1",
  githubUserConnectionId: "connection-1",
  targetOwner: "Acme",
  normalizedTargetOwner: "acme",
  targetRepo: null,
  credentialKind: GitHubCredentialKind.GithubAppUser,
  denialReason: null,
  installationId: null,
  checkedAt: NOW,
  expiresAt: new Date("2026-07-30T12:15:00.000Z"),
};

const GUARDED_IDENTITY = {
  organizationId: "org-1",
  githubUserConnectionId: "connection-1",
  normalizedTargetOwner: "acme",
  targetRepo: null,
  checkedAt: { lte: NOW },
};

const DATA = {
  targetOwner: "Acme",
  credentialKind: GitHubCredentialKind.GithubAppUser,
  denialReason: null,
  installationId: null,
  checkedAt: NOW,
  expiresAt: new Date("2026-07-30T12:15:00.000Z"),
};

function makeDb() {
  return {
    gitHubAccessCapability: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      create: vi.fn().mockResolvedValue({}),
      deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    },
  };
}

describe("saveCapabilityVerdict", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("updates the existing row without creating", async () => {
    const db = makeDb();
    db.gitHubAccessCapability.updateMany.mockResolvedValue({ count: 1 });

    await saveCapabilityVerdict(db, VERDICT);

    expect(db.gitHubAccessCapability.updateMany).toHaveBeenCalledWith({
      where: GUARDED_IDENTITY,
      data: DATA,
    });
    expect(db.gitHubAccessCapability.create).not.toHaveBeenCalled();
  });

  it("creates the row when none exists", async () => {
    const db = makeDb();

    await saveCapabilityVerdict(db, VERDICT);

    expect(db.gitHubAccessCapability.create).toHaveBeenCalledWith({
      data: {
        organizationId: "org-1",
        githubUserConnectionId: "connection-1",
        normalizedTargetOwner: "acme",
        targetRepo: null,
        ...DATA,
      },
      select: { id: true },
    });
  });

  it("recovers from a create race by updating the winner's row", async () => {
    const db = makeDb();
    db.gitHubAccessCapability.create.mockRejectedValueOnce({ code: "P2002" });

    await saveCapabilityVerdict(db, {
      ...VERDICT,
      denialReason: GitHubAccessDenialReason.NoInstallation,
    });

    expect(db.gitHubAccessCapability.updateMany).toHaveBeenCalledTimes(2);
    expect(db.gitHubAccessCapability.updateMany).toHaveBeenLastCalledWith({
      where: GUARDED_IDENTITY,
      data: {
        ...DATA,
        denialReason: GitHubAccessDenialReason.NoInstallation,
      },
    });
  });

  it("drops a stale write when the stored verdict is newer", async () => {
    const db = makeDb();
    db.gitHubAccessCapability.create.mockRejectedValueOnce({ code: "P2002" });
    db.gitHubAccessCapability.updateMany.mockResolvedValue({ count: 0 });

    await expect(saveCapabilityVerdict(db, VERDICT)).resolves.toBeUndefined();

    for (const call of db.gitHubAccessCapability.updateMany.mock.calls) {
      expect(call[0].where).toMatchObject({ checkedAt: { lte: NOW } });
    }
  });

  it("rethrows non-unique-constraint create failures", async () => {
    const db = makeDb();
    const failure = new Error("connection reset");
    db.gitHubAccessCapability.create.mockRejectedValueOnce(failure);

    await expect(saveCapabilityVerdict(db, VERDICT)).rejects.toThrow(
      "connection reset"
    );
    expect(db.gitHubAccessCapability.updateMany).toHaveBeenCalledTimes(1);
  });
});

describe("activeRepoVerdictWhere", () => {
  it("normalizes mixed-case owner and repo to lowercase and gates on expiresAt > now", () => {
    const result = activeRepoVerdictWhere(
      { owner: "Acme", repo: "Widgets" },
      NOW
    );
    expect(result).toEqual({
      normalizedTargetOwner: { in: ["acme"] },
      targetRepo: { in: ["widgets"] },
      expiresAt: { gt: NOW },
    });
  });
});

describe("activeRepoVerdictBatchWhere", () => {
  it("emits two top-level IN lists rather than one OR disjunct per target (ISS-6577)", () => {
    const result = activeRepoVerdictBatchWhere(
      [
        { owner: "Acme", repo: "Widgets" },
        { owner: "OtherOrg", repo: "Backend" },
      ],
      NOW
    );
    expect(result).toEqual({
      normalizedTargetOwner: { in: ["acme", "otherorg"] },
      targetRepo: { in: ["widgets", "backend"] },
      expiresAt: { gt: NOW },
    });
    expect(result).not.toHaveProperty("OR");
  });

  it("collapses repeated owners and repo names so the bind-parameter count tracks distinct values", () => {
    const result = activeRepoVerdictBatchWhere(
      [
        { owner: "Acme", repo: "Widgets" },
        { owner: "ACME", repo: "widgets" },
        { owner: "acme", repo: "Backend" },
      ],
      NOW
    );
    expect(result.normalizedTargetOwner).toEqual({ in: ["acme"] });
    expect(result.targetRepo).toEqual({ in: ["widgets", "backend"] });
  });

  it("agrees exactly with the single-target fragment for one repo", () => {
    const target = { owner: "Acme", repo: "Widgets" };
    expect(activeRepoVerdictBatchWhere([target], NOW)).toEqual(
      activeRepoVerdictWhere(target, NOW)
    );
  });

  it("matches nothing when given no targets", () => {
    const result = activeRepoVerdictBatchWhere([], NOW);
    expect(result.normalizedTargetOwner).toEqual({ in: [] });
    expect(result.targetRepo).toEqual({ in: [] });
  });
});

describe("hasActiveNoAccessVerdict", () => {
  it("returns true when a row of the matching credential kind carries a non-null denial", () => {
    const oauthScopes = [GITHUB_REPO_SCOPE];
    const row: GitHubRepoVerdictRow = {
      credentialKind: GitHubCredentialKind.OauthUser,
      denialReason: GitHubAccessDenialReason.NoInstallation,
      checkedAt: NOW,
      expiresAt: new Date(NOW.getTime() + GitHubCapabilityTtlMs.Negative),
    };
    expect(hasActiveNoAccessVerdict([row], oauthScopes)).toBe(true);
  });

  it("ignores a verdict row from the other credential family", () => {
    const oauthScopes = [GITHUB_REPO_SCOPE];
    const row: GitHubRepoVerdictRow = {
      credentialKind: GitHubCredentialKind.GithubAppUser,
      denialReason: GitHubAccessDenialReason.NoInstallation,
      checkedAt: NOW,
      expiresAt: new Date(NOW.getTime() + GitHubCapabilityTtlMs.Negative),
    };
    expect(hasActiveNoAccessVerdict([row], oauthScopes)).toBe(false);
  });

  it("returns false when the denial reason is null (positive verdict)", () => {
    const oauthScopes = [GITHUB_REPO_SCOPE];
    const row: GitHubRepoVerdictRow = {
      credentialKind: GitHubCredentialKind.OauthUser,
      denialReason: null,
      checkedAt: NOW,
      expiresAt: new Date(NOW.getTime() + GitHubCapabilityTtlMs.Positive),
    };
    expect(hasActiveNoAccessVerdict([row], oauthScopes)).toBe(false);
  });
});

describe("hasDurableNoAccessVerdict", () => {
  const oauthScopes = [GITHUB_REPO_SCOPE];

  it("a 5-minute interactive denial does not demote a repo", () => {
    const row: GitHubRepoVerdictRow = {
      credentialKind: GitHubCredentialKind.OauthUser,
      denialReason: GitHubAccessDenialReason.NoInstallation,
      checkedAt: NOW,
      expiresAt: new Date(NOW.getTime() + GitHubCapabilityTtlMs.Negative),
    };
    expect(hasDurableNoAccessVerdict([row], oauthScopes)).toBe(false);
  });

  it("a sync-lane 6-hour denial is durable and correctly demotes the repo", () => {
    const row: GitHubRepoVerdictRow = {
      credentialKind: GitHubCredentialKind.OauthUser,
      denialReason: GitHubAccessDenialReason.NoInstallation,
      checkedAt: NOW,
      expiresAt: new Date(NOW.getTime() + GITHUB_SYNC_REPO_VERDICT_TTL_MS),
    };
    expect(hasDurableNoAccessVerdict([row], oauthScopes)).toBe(true);
  });
});
