import { BranchLifecycleBoundaryKind } from "@repo/api/src/types/branch";
import {
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  SessionArtifactLinkKind,
} from "@repo/api/src/types/session-artifact-link";
import { describe, expect, it, vi } from "vitest";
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
const GIT_PUSH_METHOD = "git_push";

describe("branch lifecycle metadata read integrity (ISS-7012/ISS-7062)", () => {
  it("preserves the readable history when the STORED lifecycle blob holds a corrupt member", async () => {
    const m = installBranchIngestDb({
      branches: [
        {
          artifactId: "branch-x",
          repositoryId: "repo-1",
          branchName: BRANCH_NAME,
        },
      ],
      existingLink: {
        metadata: {
          linkKind: SessionArtifactLinkKind.SessionBranch,
          branchLifecycleEvents: [
            {
              kind: BranchLifecycleBoundaryKind.PrRaised,
              observedAt: "2026-05-20T17:00:00.000Z",
              evidenceId: "desktop-artifact-link:pr-1",
            },
            {
              kind: BranchLifecycleBoundaryKind.BranchWrite,
              observedAt: "2026-05-20T17:01:00.000Z",
              evidenceId: "",
            },
          ],
        },
      },
    });

    await syncBranchRefs([
      {
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: REPO_FULL_NAME,
        branchName: BRANCH_NAME,
        method: GIT_PUSH_METHOD,
        relation: ArtifactRefRelation.Created,
        observedAt: "2026-05-20T17:03:00.000Z",
        branchLifecycleEvents: [
          {
            kind: BranchLifecycleBoundaryKind.BranchWrite,
            observedAt: "2026-05-20T17:03:00.000Z",
            evidenceId: "desktop-artifact-link:l-1",
          },
        ],
      },
    ]);

    const metadata = m.linkRow.mock.calls[0][0].metadata;
    expect(metadata.branchLifecycleEvents).toEqual([
      {
        kind: BranchLifecycleBoundaryKind.PrRaised,
        observedAt: "2026-05-20T17:00:00.000Z",
        evidenceId: "desktop-artifact-link:pr-1",
      },
      {
        kind: BranchLifecycleBoundaryKind.BranchWrite,
        observedAt: "2026-05-20T17:03:00.000Z",
        evidenceId: "desktop-artifact-link:l-1",
      },
    ]);
  });
});
