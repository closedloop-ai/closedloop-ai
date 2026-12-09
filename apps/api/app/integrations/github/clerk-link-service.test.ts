import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveGitHubUserIdentity: vi.fn(),
}));

vi.mock("@/lib/github/github-user-credential", () => ({
  resolveGitHubUserIdentity: mocks.resolveGitHubUserIdentity,
}));

vi.mock("@repo/observability/log", async () => {
  const { createLogMockModule } = await import(
    "@/__tests__/fixtures/mock-modules"
  );
  return createLogMockModule();
});

import {
  GitHubAccessDenialReason,
  GitHubClerkLinkClientFailureStage,
} from "@repo/api/src/types/github";
import { log } from "@repo/observability/log";
import {
  GITHUB_CLERK_LINK_FAILED_EVENT,
  githubClerkLinkFailureThrottle,
  recordClerkLinkClientFailure,
  syncClerkLinkedIdentity,
} from "./clerk-link-service";

describe("syncClerkLinkedIdentity", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("reports linked when identity resolution succeeds", async () => {
    mocks.resolveGitHubUserIdentity.mockResolvedValue({
      ok: true,
      identity: { githubUserId: "9001", login: "octocat" },
    });

    const result = await syncClerkLinkedIdentity({
      organizationId: "org-1",
      userId: "user-1",
      now: new Date("2026-08-18T00:00:00Z"),
    });

    expect(result).toEqual({ linked: true });
    expect(mocks.resolveGitHubUserIdentity).toHaveBeenCalledWith({
      organizationId: "org-1",
      userId: "user-1",
      now: new Date("2026-08-18T00:00:00Z"),
    });
  });

  it.each([
    GitHubAccessDenialReason.NotConnected,
    GitHubAccessDenialReason.InsufficientScope,
    GitHubAccessDenialReason.Revoked,
    GitHubAccessDenialReason.Unavailable,
  ])("returns the %s denial verbatim on the wire", async (denial) => {
    mocks.resolveGitHubUserIdentity.mockResolvedValue({ ok: false, denial });

    const result = await syncClerkLinkedIdentity({
      organizationId: "org-1",
      userId: "user-1",
    });

    expect(result).toEqual({ linked: false, reason: denial });
  });
});

describe("syncClerkLinkedIdentity failure telemetry", () => {
  const SCOPE = { organizationId: "org-1", userId: "user-1" };
  const T0 = new Date("2026-09-22T00:00:00Z");

  beforeEach(() => {
    vi.clearAllMocks();
    githubClerkLinkFailureThrottle.clear();
  });

  function recordsFor(
    level: "warn" | "error"
  ): [string, Record<string, unknown>][] {
    const calls = vi.mocked(log[level]).mock.calls as unknown as [
      string,
      Record<string, unknown>,
    ][];
    return calls.filter(([name]) => name === GITHUB_CLERK_LINK_FAILED_EVENT);
  }

  it("keeps the event name the monitor queries", () => {
    expect(GITHUB_CLERK_LINK_FAILED_EVENT).toBe("github_clerk_link_failed");
  });

  it.each([
    GitHubAccessDenialReason.NotConnected,
    GitHubAccessDenialReason.Revoked,
    GitHubAccessDenialReason.OrgRestricted,
    GitHubAccessDenialReason.Unavailable,
  ])("reports the %s denial on the monitored event", async (denial) => {
    mocks.resolveGitHubUserIdentity.mockResolvedValue({
      ok: false,
      denial,
    });

    await syncClerkLinkedIdentity(SCOPE);

    expect(recordsFor("warn")).toEqual([
      [
        GITHUB_CLERK_LINK_FAILED_EVENT,
        {
          event: GITHUB_CLERK_LINK_FAILED_EVENT,
          organizationId: "org-1",
          userId: "user-1",
          suppressedSincePreviousEmission: 0,
          reason: denial,
        },
      ],
    ]);
    expect(recordsFor("error")).toHaveLength(0);
  });

  it("reports a thrown sync at error severity and rethrows it", async () => {
    const failure = new Error("clerk unreachable");
    mocks.resolveGitHubUserIdentity.mockRejectedValue(failure);

    await expect(syncClerkLinkedIdentity(SCOPE)).rejects.toBe(failure);

    expect(recordsFor("error")).toEqual([
      [
        GITHUB_CLERK_LINK_FAILED_EVENT,
        {
          event: GITHUB_CLERK_LINK_FAILED_EVENT,
          organizationId: "org-1",
          userId: "user-1",
          suppressedSincePreviousEmission: 0,
          error: "clerk unreachable",
        },
      ],
    ]);
    expect(recordsFor("warn")).toHaveLength(0);
  });

  it("carries only the closed record shape, with no credential in reach", async () => {
    const tokenBearing = Object.assign(new Error("request failed"), {
      config: { headers: { authorization: "Bearer gho_notatoken" } },
      token: "gho_notatoken",
    });
    mocks.resolveGitHubUserIdentity.mockRejectedValue(tokenBearing);

    await expect(syncClerkLinkedIdentity(SCOPE)).rejects.toBe(tokenBearing);

    const [[, meta]] = recordsFor("error");
    expect(Object.keys(meta).sort()).toEqual([
      "error",
      "event",
      "organizationId",
      "suppressedSincePreviousEmission",
      "userId",
    ]);
    expect(meta.error).toBe("request failed");
    expect(JSON.stringify(meta)).not.toContain("gho_notatoken");
  });

  it("folds repeats on one org and reason inside a window, then counts them", async () => {
    mocks.resolveGitHubUserIdentity.mockResolvedValue({
      ok: false,
      denial: GitHubAccessDenialReason.NotConnected,
    });

    await syncClerkLinkedIdentity({ ...SCOPE, now: T0 });
    await syncClerkLinkedIdentity({
      ...SCOPE,
      now: new Date(T0.getTime() + 1000),
    });
    expect(recordsFor("warn")).toHaveLength(1);

    await syncClerkLinkedIdentity({
      ...SCOPE,
      now: new Date(T0.getTime() + 61_000),
    });
    const records = recordsFor("warn");
    expect(records).toHaveLength(2);
    expect(records[1]?.[1]).toMatchObject({
      reason: GitHubAccessDenialReason.NotConnected,
      suppressedSincePreviousEmission: 1,
    });
  });

  it("keeps a different reason on the same org reportable inside the window", async () => {
    mocks.resolveGitHubUserIdentity
      .mockResolvedValueOnce({
        ok: false,
        denial: GitHubAccessDenialReason.NotConnected,
      })
      .mockResolvedValueOnce({
        ok: false,
        denial: GitHubAccessDenialReason.Revoked,
      });

    await syncClerkLinkedIdentity({ ...SCOPE, now: T0 });
    await syncClerkLinkedIdentity({
      ...SCOPE,
      now: new Date(T0.getTime() + 1000),
    });

    expect(recordsFor("warn").map(([, meta]) => meta.reason)).toEqual([
      GitHubAccessDenialReason.NotConnected,
      GitHubAccessDenialReason.Revoked,
    ]);
  });

  it("folds a second user on the same org and reason into the first", async () => {
    mocks.resolveGitHubUserIdentity.mockResolvedValue({
      ok: false,
      denial: GitHubAccessDenialReason.NotConnected,
    });

    await syncClerkLinkedIdentity({ ...SCOPE, now: T0 });
    await syncClerkLinkedIdentity({
      organizationId: SCOPE.organizationId,
      userId: "user-2",
      now: new Date(T0.getTime() + 1000),
    });

    expect(recordsFor("warn").map(([, meta]) => meta.userId)).toEqual([
      "user-1",
    ]);
  });

  it("holds back the insufficient_scope the page answers by re-linking", async () => {
    mocks.resolveGitHubUserIdentity.mockResolvedValue({
      ok: false,
      denial: GitHubAccessDenialReason.InsufficientScope,
    });

    await expect(syncClerkLinkedIdentity(SCOPE)).resolves.toEqual({
      linked: false,
      reason: GitHubAccessDenialReason.InsufficientScope,
    });

    expect(recordsFor("warn")).toHaveLength(0);
    expect(recordsFor("error")).toHaveLength(0);
  });

  it("reports an insufficient_scope that survived the consent round", async () => {
    mocks.resolveGitHubUserIdentity.mockResolvedValue({
      ok: false,
      denial: GitHubAccessDenialReason.InsufficientScope,
    });

    await syncClerkLinkedIdentity({ ...SCOPE, relinkAttempted: true });

    expect(recordsFor("warn")).toEqual([
      [
        GITHUB_CLERK_LINK_FAILED_EVENT,
        {
          event: GITHUB_CLERK_LINK_FAILED_EVENT,
          organizationId: "org-1",
          userId: "user-1",
          suppressedSincePreviousEmission: 0,
          reason: GitHubAccessDenialReason.InsufficientScope,
        },
      ],
    ]);
  });

  it("keeps a terminal denial reportable behind another member's re-link", async () => {
    mocks.resolveGitHubUserIdentity.mockResolvedValue({
      ok: false,
      denial: GitHubAccessDenialReason.InsufficientScope,
    });

    await syncClerkLinkedIdentity({ ...SCOPE, now: T0 });
    await syncClerkLinkedIdentity({
      organizationId: SCOPE.organizationId,
      userId: "user-2",
      relinkAttempted: true,
      now: new Date(T0.getTime() + 5000),
    });

    expect(recordsFor("warn").map(([, meta]) => meta.userId)).toEqual([
      "user-2",
    ]);
  });

  it("emits nothing when the link succeeds", async () => {
    mocks.resolveGitHubUserIdentity.mockResolvedValue({
      ok: true,
      identity: { githubUserId: "9001", login: "octocat" },
    });

    await expect(syncClerkLinkedIdentity(SCOPE)).resolves.toEqual({
      linked: true,
    });

    expect(recordsFor("warn")).toHaveLength(0);
    expect(recordsFor("error")).toHaveLength(0);
  });
});

describe("recordClerkLinkClientFailure", () => {
  const SCOPE = {
    organizationId: "org-9",
    stage: GitHubClerkLinkClientFailureStage.Threw,
    userId: "user-9",
  };
  const T0 = new Date("2026-09-26T00:00:00Z");

  beforeEach(() => {
    vi.clearAllMocks();
    githubClerkLinkFailureThrottle.clear();
  });

  function warnRecords(): [string, Record<string, unknown>][] {
    const calls = vi.mocked(log.warn).mock.calls as unknown as [
      string,
      Record<string, unknown>,
    ][];
    return calls.filter(([name]) => name === GITHUB_CLERK_LINK_FAILED_EVENT);
  }

  it("records the Clerk code the browser saw, and nothing more", () => {
    recordClerkLinkClientFailure({
      ...SCOPE,
      clerkErrorCode: "external_account_exists",
      now: T0,
    });

    expect(warnRecords()).toHaveLength(1);
    expect(warnRecords()[0][1]).toEqual({
      clerkErrorCode: "external_account_exists",
      event: GITHUB_CLERK_LINK_FAILED_EVENT,
      organizationId: "org-9",
      source: "client",
      stage: GitHubClerkLinkClientFailureStage.Threw,
      suppressedSincePreviousEmission: 0,
      userId: "user-9",
    });
    expect(vi.mocked(log.error)).not.toHaveBeenCalled();
  });

  it("records the API status and code the sync leg refused with", () => {
    recordClerkLinkClientFailure({
      ...SCOPE,
      apiErrorCode: "client_request_timeout",
      apiErrorStatus: 0,
      now: T0,
    });

    expect(warnRecords()).toHaveLength(1);
    expect(warnRecords()[0][1]).toEqual({
      apiErrorCode: "client_request_timeout",
      apiErrorStatus: 0,
      event: GITHUB_CLERK_LINK_FAILED_EVENT,
      organizationId: "org-9",
      source: "client",
      stage: GitHubClerkLinkClientFailureStage.Threw,
      suppressedSincePreviousEmission: 0,
      userId: "user-9",
    });
  });

  it("records the stage for a failure that carried no error at all", () => {
    recordClerkLinkClientFailure({
      ...SCOPE,
      now: T0,
      stage: GitHubClerkLinkClientFailureStage.ReauthorizeNoConsentUrl,
    });

    expect(warnRecords()).toHaveLength(1);
    expect(warnRecords()[0][1]).toHaveProperty(
      "stage",
      GitHubClerkLinkClientFailureStage.ReauthorizeNoConsentUrl
    );
    expect(warnRecords()[0][1]).not.toHaveProperty("apiErrorCode");
    expect(warnRecords()[0][1]).not.toHaveProperty("apiErrorStatus");
  });

  it("omits the code entirely when the throw carried none", () => {
    recordClerkLinkClientFailure({ ...SCOPE, now: T0 });

    expect(warnRecords()).toHaveLength(1);
    expect(warnRecords()[0][1]).not.toHaveProperty("clerkErrorCode");
    expect(warnRecords()[0][1]).toHaveProperty("source", "client");
  });

  it("bounds emission per org however the caller varies the code", () => {
    recordClerkLinkClientFailure({
      ...SCOPE,
      clerkErrorCode: "external_account_exists",
      now: T0,
    });
    recordClerkLinkClientFailure({
      ...SCOPE,
      clerkErrorCode: "a_completely_different_code",
      now: new Date(T0.getTime() + 1000),
    });

    expect(warnRecords()).toHaveLength(1);
    expect(warnRecords()[0][1]).toHaveProperty(
      "clerkErrorCode",
      "external_account_exists"
    );
  });

  it.each([
    ["Something interrupted\nfake_log_line", "unrecognized"],
    ["UPPER_CASE", "unrecognized"],
    ["has spaces", "unrecognized"],
    ["identification_deletion_failed", "identification_deletion_failed"],
  ])("normalizes a reported code %j to %j", (reported, expected) => {
    recordClerkLinkClientFailure({
      ...SCOPE,
      clerkErrorCode: reported,
      now: T0,
    });

    expect(warnRecords()).toHaveLength(1);
    expect(warnRecords()[0][1]).toHaveProperty("clerkErrorCode", expected);
  });

  it("does not suppress the sync leg's denial for the same org", async () => {
    recordClerkLinkClientFailure({
      ...SCOPE,
      clerkErrorCode: GitHubAccessDenialReason.NotConnected,
      now: T0,
    });
    mocks.resolveGitHubUserIdentity.mockResolvedValue({
      ok: false,
      denial: GitHubAccessDenialReason.NotConnected,
    });

    await syncClerkLinkedIdentity({ ...SCOPE, now: T0 });

    const records = warnRecords();
    expect(records).toHaveLength(2);
    expect(records[1][1]).toHaveProperty(
      "reason",
      GitHubAccessDenialReason.NotConnected
    );
  });
});
