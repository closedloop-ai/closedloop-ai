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

import { TagColor, type TagSummary } from "@repo/api/src/types/tag";
import {
  ASSIGNED_ID,
  ASSIGNEE_ID,
  MIDDLE_ID,
  ORGANIZATION_ID,
  ROOT_ID,
  VIEWER_USER_ID,
} from "@/__tests__/support/artifacts/assigned-artifact-tree.ids";
import {
  type AssignedTreeHarness,
  artifact,
  createAssignedTreeHarness,
  link,
} from "@/__tests__/support/artifacts/assigned-artifact-tree.test-harness";
import { assignedArtifactTreeService } from "./assigned-artifact-tree-service";

const TAG_A = "aaaa0000-0000-7000-8000-00000000000a";
const TAG_B = "bbbb0000-0000-7000-8000-00000000000b";

let harness: AssignedTreeHarness;

describe("assigned tree tags (ISS-14340)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    harness = createAssignedTreeHarness();
    harness.seedGraph(
      [
        artifact(ROOT_ID, { sortOrder: 100, tagIds: [TAG_A] }),
        artifact(MIDDLE_ID, { sortOrder: 200 }),
        artifact(ASSIGNED_ID, {
          assigneeId: ASSIGNEE_ID,
          sortOrder: 300,
          tagIds: [TAG_A, TAG_B],
        }),
      ],
      [link(ROOT_ID, MIDDLE_ID), link(MIDDLE_ID, ASSIGNED_ID)]
    );
  });

  it("carries each node's tags, and an empty list on an untagged node", async () => {
    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID
      );

    const [node] = result.nodes;
    expect(tagIdsOf(node?.root)).toEqual([TAG_A]);
    expect(node?.children.map(tagIdsOf)).toEqual([[], [TAG_A, TAG_B]]);
  });

  it("serves only the tag summary fields, not the whole tag row the join reads", async () => {
    const result =
      await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
        ASSIGNEE_ID,
        ORGANIZATION_ID,
        VIEWER_USER_ID
      );

    expect(result.nodes[0]?.root.tags).toEqual([
      { id: TAG_A, name: `tag ${TAG_A}`, color: TagColor.Blue },
    ]);
  });

  it("reads every node's tags in one statement scoped to the caller's organization", async () => {
    await assignedArtifactTreeService.getManuallyOrderedAssignedArtifactTree(
      ASSIGNEE_ID,
      ORGANIZATION_ID,
      VIEWER_USER_ID
    );

    expect(harness.mockDb.tagArtifact.findMany).toHaveBeenCalledTimes(1);
    expect(harness.mockDb.tagArtifact.findMany).toHaveBeenCalledWith({
      where: {
        artifactId: {
          in: expect.arrayContaining([ROOT_ID, MIDDLE_ID, ASSIGNED_ID]),
        },
        tag: { organizationId: ORGANIZATION_ID },
      },
      include: { tag: true },
    });
  });
});

function tagIdsOf(
  artifact: { tags?: TagSummary[] } | undefined
): string[] | undefined {
  return artifact?.tags?.map((tag) => tag.id);
}
