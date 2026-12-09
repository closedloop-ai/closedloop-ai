import { BranchBaseBranchSource } from "@repo/api/src/types/artifact";
import { GitHubPRState } from "@repo/api/src/types/github";
import { GitHubFetchMechanism } from "@repo/api/src/types/github-read-model";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
} from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  PR_DETAIL_BRANCH_ARTIFACT_ID as BRANCH_ARTIFACT_ID,
  installPrDetailIngestDb,
  prDetailRef as prRef,
  syncPrDetailRefs,
} from "@/__tests__/support/agent-sessions/service.test-harness-pr-detail";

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

describe("pull_request base-ref lane (ISS-8175)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("writes a desktop-supplied base ref to the PR row and the branch", async () => {
    const m = installPrDetailIngestDb({});

    await syncPrDetailRefs([prRef({ baseRef: "release/2026-08" })]);

    expect(m.prCreateMany.mock.calls[0][0].data[0]).toMatchObject({
      baseRefName: "release/2026-08",
    });
    expect(m.branchBases.get(BRANCH_ARTIFACT_ID)).toEqual({
      baseBranch: "release/2026-08",
      baseBranchSource: BranchBaseBranchSource.DesktopPullRequestBase,
    });
  });

  it("omits baseRefName entirely for a ref that carries no base", async () => {
    const m = installPrDetailIngestDb({});

    await syncPrDetailRefs([
      prRef({
        title: "Add widget",
        state: GitHubPRState.Open,
        isDraft: false,
        additions: 10,
        deletions: 2,
        changedFiles: 1,
      }),
    ]);

    const created = m.prCreateMany.mock.calls[0][0].data[0];
    expect(created).toMatchObject({ title: "Add widget", additions: 10 });
    expect(Object.hasOwn(created, "baseRefName")).toBe(false);
    expect(m.branchBases.get(BRANCH_ARTIFACT_ID)).toEqual({
      baseBranch: null,
      baseBranchSource: null,
    });
  });

  it("never lowers a stored harness base to a desktop-read one", async () => {
    const m = installPrDetailIngestDb({
      branchBase: {
        baseBranch: "main",
        baseBranchSource: BranchBaseBranchSource.HarnessInput,
      },
    });

    await syncPrDetailRefs([prRef({ baseRef: "release/2026-08" })]);

    expect(m.branchBases.get(BRANCH_ARTIFACT_ID)).toEqual({
      baseBranch: "main",
      baseBranchSource: BranchBaseBranchSource.HarnessInput,
    });
    expect(m.prCreateMany.mock.calls[0][0].data[0]).toMatchObject({
      baseRefName: "release/2026-08",
    });
  });

  it("gap-fills a null base on an App-owned row but never replaces one", async () => {
    const withNullBase = installPrDetailIngestDb({
      pullRequestDetails: [
        {
          id: "pr-app-1",
          branchArtifactId: BRANCH_ARTIFACT_ID,
          repositoryId: "repo-1",
          repositoryFullName: "acme/web",
          number: 42,
          fetchMechanism: GitHubFetchMechanism.Webhook,
          baseRefName: null,
        },
      ],
    });
    await syncPrDetailRefs([prRef({ baseRef: "release/2026-08" })]);
    expect(withNullBase.prUpdateMany.mock.calls[0][0].data).toMatchObject({
      baseRefName: "release/2026-08",
    });

    vi.clearAllMocks();
    const withGitHubBase = installPrDetailIngestDb({
      pullRequestDetails: [
        {
          id: "pr-app-2",
          branchArtifactId: BRANCH_ARTIFACT_ID,
          repositoryId: "repo-1",
          repositoryFullName: "acme/web",
          number: 42,
          fetchMechanism: GitHubFetchMechanism.Webhook,
          baseRefName: "main",
          htmlUrl: "https://github.com/acme/web/pull/42",
        },
      ],
    });
    await syncPrDetailRefs([prRef({ baseRef: "release/2026-08" })]);
    for (const call of withGitHubBase.prUpdateMany.mock.calls) {
      expect(call[0].data).not.toHaveProperty("baseRefName");
    }
  });

  it.each([
    [
      "a referenced relation",
      {
        relation: ArtifactRefRelation.Referenced,
        method: ArtifactRefMethod.PrCreateOutput,
      },
    ],
    [
      "a non-create method",
      {
        relation: ArtifactRefRelation.Created,
        method: ArtifactRefMethod.PrUrlInToolUse,
      },
    ],
  ])("ignores a baseRef asserted by %s", async (_name, shape) => {
    const m = installPrDetailIngestDb({});

    await syncPrDetailRefs([prRef({ ...shape, baseRef: "attacker/main" })]);

    const created = m.prCreateMany.mock.calls[0][0].data[0];
    expect(Object.hasOwn(created, "baseRefName")).toBe(false);
    expect(m.branchBases.get(BRANCH_ARTIFACT_ID)).toEqual({
      baseBranch: null,
      baseBranchSource: null,
    });
  });

  it("runs the base decider after gap-filling an App-owned row's null base", async () => {
    const m = installPrDetailIngestDb({
      branchCurrentPrId: "pr-app-1",
      branchBase: {
        baseBranch: "main",
        baseBranchSource: BranchBaseBranchSource.McpInput,
      },
      pullRequestDetails: [
        {
          id: "pr-app-1",
          branchArtifactId: BRANCH_ARTIFACT_ID,
          repositoryId: "repo-1",
          repositoryFullName: "acme/web",
          number: 42,
          fetchMechanism: GitHubFetchMechanism.Webhook,
          baseRefName: null,
        },
      ],
    });

    await syncPrDetailRefs([prRef({ baseRef: "release/2026-08" })]);

    expect(m.branchBases.get(BRANCH_ARTIFACT_ID)).toEqual({
      baseBranch: "release/2026-08",
      baseBranchSource: BranchBaseBranchSource.DesktopPullRequestBase,
    });
    expect(m.branchDetailUpdateMany).toHaveBeenCalledTimes(1);
    expect(m.branchDetailUpdateMany.mock.calls[0][0].data).not.toHaveProperty(
      "currentPullRequestDetailId"
    );
  });

  it("does not re-point a branch from a superseded PR's gap-filled base", async () => {
    const m = installPrDetailIngestDb({
      branchCurrentPrId: "pr-newer",
      pullRequestDetails: [
        {
          id: "pr-app-1",
          branchArtifactId: BRANCH_ARTIFACT_ID,
          repositoryId: "repo-1",
          repositoryFullName: "acme/web",
          number: 42,
          fetchMechanism: GitHubFetchMechanism.Webhook,
          baseRefName: null,
        },
      ],
    });

    await syncPrDetailRefs([prRef({ baseRef: "release/2026-08" })]);

    expect(m.rows.find((r) => r.id === "pr-app-1")?.baseRefName).toBe(
      "release/2026-08"
    );
    expect(m.branchBases.get(BRANCH_ARTIFACT_ID)).toEqual({
      baseBranch: null,
      baseBranchSource: null,
    });
  });

  it("drops the base write when a newer PR is promoted mid-decision", async () => {
    let promoted = false;
    const m = installPrDetailIngestDb({
      branchCurrentPrId: "pr-app-1",
      pullRequestDetails: [
        {
          id: "pr-app-1",
          branchArtifactId: BRANCH_ARTIFACT_ID,
          repositoryId: "repo-1",
          repositoryFullName: "acme/web",
          number: 42,
          fetchMechanism: GitHubFetchMechanism.Webhook,
          baseRefName: null,
        },
      ],
      onBranchBaseRead: () => {
        if (promoted) {
          return;
        }
        promoted = true;
        m.branchPointers.set(BRANCH_ARTIFACT_ID, "pr-newer");
      },
    });

    await syncPrDetailRefs([prRef({ baseRef: "release/2026-08" })]);

    expect(promoted).toBe(true);
    const baseWrite = m.branchDetailUpdateMany.mock.calls.find((call) =>
      Object.hasOwn(call[0].data, "baseBranch")
    );
    expect(baseWrite?.[0].where).toMatchObject({
      currentPullRequestDetailId: "pr-app-1",
    });
    expect(m.branchBases.get(BRANCH_ARTIFACT_ID)).toEqual({
      baseBranch: null,
      baseBranchSource: null,
    });
  });

  it("drops the base write when a stronger base lands mid-decision", async () => {
    let raced = false;
    const m = installPrDetailIngestDb({
      branchCurrentPrId: "pr-app-1",
      pullRequestDetails: [
        {
          id: "pr-app-1",
          branchArtifactId: BRANCH_ARTIFACT_ID,
          repositoryId: "repo-1",
          repositoryFullName: "acme/web",
          number: 42,
          fetchMechanism: GitHubFetchMechanism.Webhook,
          baseRefName: null,
        },
      ],
      onBranchBaseRead: () => {
        if (raced) {
          return;
        }
        raced = true;
        m.branchBases.set(BRANCH_ARTIFACT_ID, {
          baseBranch: "main",
          baseBranchSource: BranchBaseBranchSource.PullRequestBase,
        });
      },
    });

    await syncPrDetailRefs([prRef({ baseRef: "release/2026-08" })]);

    expect(raced).toBe(true);
    expect(m.branchBases.get(BRANCH_ARTIFACT_ID)).toEqual({
      baseBranch: "main",
      baseBranchSource: BranchBaseBranchSource.PullRequestBase,
    });
  });

  it("gap-fills an absent base from an out-of-order desktop ref", async () => {
    const m = installPrDetailIngestDb({
      branchCurrentPrId: "pr-desktop-1",
      pullRequestDetails: [
        {
          id: "pr-desktop-1",
          branchArtifactId: BRANCH_ARTIFACT_ID,
          repositoryId: "repo-1",
          repositoryFullName: "acme/web",
          number: 42,
          fetchMechanism: GitHubFetchMechanism.DesktopSync,
          fetchObservedAt: new Date("2026-05-20T20:00:00.000Z"),
          title: "Synced by the other device",
          baseRefName: null,
        },
      ],
    });

    await syncPrDetailRefs([
      prRef({ baseRef: "release/2026-08", title: "Stale title" }),
    ]);

    const baseFill = m.prUpdateMany.mock.calls.find((call) =>
      Object.hasOwn(call[0].data, "baseRefName")
    );
    expect(baseFill?.[0]).toMatchObject({
      where: { id: "pr-desktop-1", baseRefName: null },
      data: { baseRefName: "release/2026-08" },
    });
    expect(Object.keys(baseFill?.[0].data ?? {})).toEqual(["baseRefName"]);
    expect(m.rows.find((r) => r.id === "pr-desktop-1")?.title).toBe(
      "Synced by the other device"
    );
    expect(m.branchBases.get(BRANCH_ARTIFACT_ID)).toEqual({
      baseBranch: "release/2026-08",
      baseBranchSource: BranchBaseBranchSource.DesktopPullRequestBase,
    });
  });

  it("leaves a stored base alone on the out-of-order path", async () => {
    const m = installPrDetailIngestDb({
      branchCurrentPrId: "pr-desktop-1",
      pullRequestDetails: [
        {
          id: "pr-desktop-1",
          branchArtifactId: BRANCH_ARTIFACT_ID,
          repositoryId: "repo-1",
          repositoryFullName: "acme/web",
          number: 42,
          fetchMechanism: GitHubFetchMechanism.DesktopSync,
          fetchObservedAt: new Date("2026-05-20T20:00:00.000Z"),
          baseRefName: "main",
        },
      ],
    });

    await syncPrDetailRefs([prRef({ baseRef: "release/2026-08" })]);

    expect(m.rows.find((r) => r.id === "pr-desktop-1")?.baseRefName).toBe(
      "main"
    );
    expect(m.branchBases.get(BRANCH_ARTIFACT_ID)).toEqual({
      baseBranch: null,
      baseBranchSource: null,
    });
  });
});
