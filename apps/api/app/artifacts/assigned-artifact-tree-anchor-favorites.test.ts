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
  ASSIGNED_ID,
  ASSIGNEE_ID,
  ORGANIZATION_ID,
  PROJECT_ID,
  ROOT_ID,
  VIEWER_USER_ID,
} from "@/__tests__/support/artifacts/assigned-artifact-tree.ids";
import {
  anchorFavoritesUserId,
  anchorProjectFilter,
  anchorTagFilter,
} from "@/__tests__/support/artifacts/assigned-artifact-tree.sql-readers";
import {
  type AssignedTreeHarness,
  artifact,
  collectArtifactIds,
  createAssignedTreeHarness,
} from "@/__tests__/support/artifacts/assigned-artifact-tree.test-harness";
import { branchProductEligibilityService } from "@/app/branches/branch-product-eligibility-service";
import { branchProviderFallbackService } from "@/app/branches/branch-provider-fallback-service";
import { assignedArtifactTreeService } from "./assigned-artifact-tree-service";

const TAG_ID = "0a0a0a0a-0a0a-7a0a-8a0a-0a0a0a0a0a0a";

describe("assignedArtifactTreeService favorites facet", () => {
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

  it("narrows to the VIEWER_USER_ID's favorites, never the assignee's", async () => {
    harness.seedGraph(
      [
        artifact(ROOT_ID, {
          assigneeId: ASSIGNEE_ID,
          favoritedBy: [VIEWER_USER_ID],
        }),
        artifact(ASSIGNED_ID, {
          assigneeId: ASSIGNEE_ID,
          favoritedBy: [ASSIGNEE_ID],
        }),
      ],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID,
        { favoritesOnly: true }
      );

    expect(anchorFavoritesUserId(harness.anchorCall())).toBe(VIEWER_USER_ID);
    expect(anchorFavoritesUserId(harness.anchorCall())).not.toBe(ASSIGNEE_ID);
    expect(collectArtifactIds(result)).toEqual([ROOT_ID]);
  });

  it("admits a row favorited by the viewer AND others", async () => {
    harness.seedGraph(
      [
        artifact(ROOT_ID, {
          assigneeId: ASSIGNEE_ID,
          favoritedBy: [ASSIGNEE_ID, VIEWER_USER_ID],
        }),
      ],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID,
        { favoritesOnly: true }
      );

    expect(collectArtifactIds(result)).toEqual([ROOT_ID]);
  });

  it("treats favoritesOnly false as no narrowing at all", async () => {
    harness.seedGraph(
      [artifact(ROOT_ID, { assigneeId: ASSIGNEE_ID, favoritedBy: [] })],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID,
        { favoritesOnly: false }
      );

    expect(harness.anchorQueryText()).not.toContain("favorite_artifacts");
    expect(collectArtifactIds(result)).toEqual([ROOT_ID]);
  });

  it("issues no favorites predicate at all when omitted", async () => {
    harness.seedGraph(
      [artifact(ROOT_ID, { assigneeId: ASSIGNEE_ID, favoritedBy: [] })],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID
      );

    expect(anchorFavoritesUserId(harness.anchorCall())).toBeNull();
    expect(collectArtifactIds(result)).toEqual([ROOT_ID]);
  });

  it("correlates the favorites EXISTS to the anchor row, not to the user alone", async () => {
    harness.seedGraph([], []);

    await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
      ASSIGNEE_ID,
      ORGANIZATION_ID,
      VIEWER_USER_ID,
      { favoritesOnly: true }
    );

    expect(harness.anchorQueryText()).toContain("fa.artifact_id = a.id");
  });

  it("keeps the favorites, tag and project ids distinct when all three are active", async () => {
    harness.seedGraph(
      [
        artifact(ROOT_ID, {
          assigneeId: ASSIGNEE_ID,
          tagIds: [TAG_ID],
          favoritedBy: [VIEWER_USER_ID],
        }),
      ],
      []
    );

    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID,
        { favoritesOnly: true, projectIds: [PROJECT_ID], tagIds: [TAG_ID] }
      );

    expect(anchorFavoritesUserId(harness.anchorCall())).toBe(VIEWER_USER_ID);
    expect(anchorTagFilter(harness.anchorCall())).toEqual([TAG_ID]);
    expect(anchorProjectFilter(harness.anchorCall())).toEqual([PROJECT_ID]);
    expect(collectArtifactIds(result)).toEqual([ROOT_ID]);
  });
});
