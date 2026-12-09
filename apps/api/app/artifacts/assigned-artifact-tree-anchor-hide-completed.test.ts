import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", async () => {
  const { createDatabaseMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createDatabaseMockModule();
});

vi.mock("@repo/observability/log", async () => {
  const { createLogMockModule } = await import(
    "../../__tests__/fixtures/mock-modules"
  );
  return createLogMockModule();
});

vi.mock("@/lib/db-utils", () => ({
  basicUserSelect: { select: { id: true, name: true } },
}));

vi.mock("@/app/branches/branch-product-eligibility-service", () => ({
  branchProductEligibilityService: { findByIds: vi.fn() },
}));

vi.mock("@/app/branches/branch-provider-fallback-service", () => ({
  branchProviderFallbackService: { findByIds: vi.fn() },
}));

import {
  HIDE_COMPLETED_DOCUMENT_STATUSES,
  HIDE_COMPLETED_ISSUE_STATUSES,
} from "@repo/api/src/types/artifact-hide-completed";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType } from "@repo/database";
import {
  ASSIGNED_ID,
  ASSIGNEE_ID,
  DEPLOYMENT_ID,
  ORGANIZATION_ID,
  ROOT_ID,
  VIEWER_USER_ID,
} from "@/__tests__/support/artifacts/assigned-artifact-tree.ids";
import { anchorHideCompleted } from "@/__tests__/support/artifacts/assigned-artifact-tree.sql-readers";
import {
  type AssignedTreeHarness,
  artifact,
  collectArtifactIds,
  createAssignedTreeHarness,
} from "@/__tests__/support/artifacts/assigned-artifact-tree.test-harness";
import { branchProductEligibilityService } from "@/app/branches/branch-product-eligibility-service";
import { branchProviderFallbackService } from "@/app/branches/branch-provider-fallback-service";
import { assignedArtifactTreeService } from "./assigned-artifact-tree-service";

describe("assignedArtifactTreeService hide-completed facet", () => {
  let harness: AssignedTreeHarness;

  beforeEach(() => {
    vi.clearAllMocks();
    harness = createAssignedTreeHarness();
    vi.mocked(branchProductEligibilityService.findByIds).mockResolvedValue(
      new Map()
    );
    vi.mocked(branchProviderFallbackService.findByIds).mockResolvedValue(
      new Set()
    );
  });

  it("judges a null-subtype DOCUMENT by the document arm", async () => {
    harness.seedGraph(
      [
        artifact(ROOT_ID, {
          assigneeId: ASSIGNEE_ID,
          status: DocumentStatus.Approved,
          subtype: null,
        }),
        artifact(ASSIGNED_ID, {
          assigneeId: ASSIGNEE_ID,
          status: DocumentStatus.Executed,
          subtype: null,
        }),
      ],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID,
        { hideCompletedItems: true }
      );

    expect(collectArtifactIds(result)).toEqual([ROOT_ID]);
  });

  it("keeps an APPROVED document visible while hiding an EXECUTED one", async () => {
    harness.seedGraph(
      [
        artifact(ROOT_ID, {
          assigneeId: ASSIGNEE_ID,
          subtype: ArtifactSubtype.PRD,
          status: DocumentStatus.Approved,
        }),
        artifact(ASSIGNED_ID, {
          assigneeId: ASSIGNEE_ID,
          subtype: ArtifactSubtype.PRD,
          status: DocumentStatus.Executed,
        }),
      ],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID,
        { hideCompletedItems: true }
      );

    expect(collectArtifactIds(result)).toEqual([ROOT_ID]);
    expect(anchorHideCompleted(harness.anchorCall())?.document).not.toContain(
      DocumentStatus.Approved
    );
  });

  it("hides an issue on its terminal statuses, which a document would survive", async () => {
    harness.seedGraph(
      [
        artifact(ROOT_ID, {
          assigneeId: ASSIGNEE_ID,
          subtype: ArtifactSubtype.PRD,
          status: IssueStatus.Done,
        }),
        artifact(ASSIGNED_ID, {
          assigneeId: ASSIGNEE_ID,
          subtype: ArtifactSubtype.FEATURE,
          status: IssueStatus.Done,
        }),
      ],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID,
        { hideCompletedItems: true }
      );

    expect(collectArtifactIds(result)).toEqual([ROOT_ID]);
  });

  it("judges a row stored as ISSUE by the issue rule, as the normalizer does", async () => {
    harness.seedGraph(
      [
        artifact(ROOT_ID, {
          assigneeId: ASSIGNEE_ID,
          subtype: ArtifactSubtype.ISSUE,
          status: IssueStatus.Canceled,
        }),
      ],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID,
        { hideCompletedItems: true }
      );

    expect(collectArtifactIds(result)).toEqual([]);
  });

  it("binds each vocabulary to its own arm", async () => {
    harness.seedGraph([], []);

    await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
      ASSIGNEE_ID,
      ORGANIZATION_ID,
      VIEWER_USER_ID,
      { hideCompletedItems: true }
    );

    const emitted = anchorHideCompleted(harness.anchorCall());
    expect(emitted?.issue).toEqual([...HIDE_COMPLETED_ISSUE_STATUSES]);
    expect(emitted?.document).toEqual([...HIDE_COMPLETED_DOCUMENT_STATUSES]);
    expect(emitted?.issueSubtypes).toEqual([
      ArtifactSubtype.FEATURE,
      ArtifactSubtype.ISSUE,
    ]);
    expect(emitted?.negated).toBe(true);
  });

  it("leaves a type the CASE cannot classify visible", async () => {
    harness.seedGraph(
      [
        artifact(DEPLOYMENT_ID, {
          assigneeId: ASSIGNEE_ID,
          type: ArtifactType.DEPLOYMENT,
          subtype: null,
          status: IssueStatus.Done,
        }),
      ],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID,
        { hideCompletedItems: true }
      );

    expect(collectArtifactIds(result)).toEqual([DEPLOYMENT_ID]);
  });

  it("treats hideCompletedItems false as no narrowing at all", async () => {
    harness.seedGraph(
      [
        artifact(ROOT_ID, {
          assigneeId: ASSIGNEE_ID,
          subtype: ArtifactSubtype.FEATURE,
          status: IssueStatus.Done,
        }),
      ],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID,
        { hideCompletedItems: false }
      );

    expect(anchorHideCompleted(harness.anchorCall())).toBeNull();
    expect(collectArtifactIds(result)).toEqual([ROOT_ID]);
  });
});
