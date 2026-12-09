import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  installBranchIngestDb,
  syncBranchRefs,
} from "@/__tests__/support/agent-sessions/branch-ingest.test-harness";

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

const REPO_FULL_NAME = "acme/web";
const BRANCH_NAME = "feat/x";
const GIT_CHECKOUT_METHOD = "git_checkout";

function installOneBranch() {
  return installBranchIngestDb({
    branches: [
      {
        artifactId: "branch-x",
        repositoryId: "repo-1",
        branchName: BRANCH_NAME,
      },
    ],
  });
}

function checkoutRef(observedAt: string) {
  return {
    kind: ArtifactRefTargetKind.Branch,
    repositoryFullName: REPO_FULL_NAME,
    branchName: BRANCH_NAME,
    method: GIT_CHECKOUT_METHOD,
    relation: ArtifactRefRelation.Workspace,
    observedAt,
  } as const;
}

function proseRef(observedAt: string) {
  return {
    kind: ArtifactRefTargetKind.Branch,
    repositoryFullName: REPO_FULL_NAME,
    branchName: BRANCH_NAME,
    method: ArtifactRefMethod.BranchMentionInProse,
    relation: ArtifactRefRelation.Referenced,
    observedAt,
  } as const;
}

describe("branchRefEvidenceRank (ISS-5764 prose demotion)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("keeps the command-derived record when a prose mention arrives after it", async () => {
    const m = installOneBranch();

    await syncBranchRefs([
      checkoutRef("2026-05-20T17:01:00.000Z"),
      proseRef("2026-05-20T17:05:00.000Z"),
    ]);

    const arg = m.linkRow.mock.calls[0]?.[0];
    expect(arg.metadata.method).toBe(GIT_CHECKOUT_METHOD);
    expect(arg.metadata.relation).toBe(ArtifactRefRelation.Workspace);
    expect(arg.metadata.observedAt).toBe("2026-05-20T17:05:00.000Z");
  });

  it("lets the command-derived record overtake a prose mention that arrived first", async () => {
    const m = installOneBranch();

    await syncBranchRefs([
      proseRef("2026-05-20T17:01:00.000Z"),
      checkoutRef("2026-05-20T17:05:00.000Z"),
    ]);

    const arg = m.linkRow.mock.calls[0]?.[0];
    expect(arg.metadata.method).toBe(GIT_CHECKOUT_METHOD);
    expect(arg.metadata.relation).toBe(ArtifactRefRelation.Workspace);
  });

  it("still establishes an aggregate a prose mention is the only evidence for", async () => {
    const m = installOneBranch();

    await syncBranchRefs([proseRef("2026-05-20T17:01:00.000Z")]);

    const arg = m.linkRow.mock.calls[0]?.[0];
    expect(arg.metadata.method).toBe(ArtifactRefMethod.BranchMentionInProse);
    expect(arg.metadata.relation).toBe(ArtifactRefRelation.Referenced);
  });

  it("keeps a command-derived `referenced` ref outranking `workspace`", async () => {
    const m = installOneBranch();

    await syncBranchRefs([
      checkoutRef("2026-05-20T17:01:00.000Z"),
      {
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: REPO_FULL_NAME,
        branchName: BRANCH_NAME,
        method: ArtifactRefMethod.GitCommand,
        relation: ArtifactRefRelation.Referenced,
        observedAt: "2026-05-20T17:05:00.000Z",
      },
    ]);

    const arg = m.linkRow.mock.calls[0]?.[0];
    expect(arg.metadata.method).toBe(ArtifactRefMethod.GitCommand);
    expect(arg.metadata.relation).toBe(ArtifactRefRelation.Referenced);
  });
});
