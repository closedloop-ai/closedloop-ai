import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { ProjectArtifactPlacementPosition } from "@repo/api/src/types/project-artifact-placement";
import { applyPlacementToProjectTree } from "@repo/api/src/types/project-artifact-placement-tree";
import {
  HierarchyAvailability,
  type ProjectTreeDetailsResponse,
  type ProjectTreeResponse,
} from "@repo/api/src/types/project-tree";
import { hierarchyExpansionParentIds } from "@repo/app/documents/lib/project-hierarchy-child-pages";
import { applyPlacementToRootPages } from "@repo/app/projects/lib/project-artifact-placement-root-pages";
import { makeRawArtifact } from "@repo/app/shared/test-fixtures/documents";
import { describe, expect, it } from "vitest";

const PROJECT_ID = "00000000-0000-4000-8000-000000000010";

function artifact(id: string) {
  return makeRawArtifact(ArtifactType.Document, {
    id,
    organizationId: "00000000-0000-4000-8000-000000000011",
    projectId: PROJECT_ID,
    slug: id,
    name: id,
    createdAt: new Date("2026-10-19T12:00:00.000Z"),
    updatedAt: new Date("2026-10-19T12:00:00.000Z"),
  });
}

function tree(): ProjectTreeResponse {
  const rootA = artifact("root-a");
  const childA = artifact("child-a");
  const leafA = artifact("leaf-a");
  const rootB = artifact("root-b");
  return {
    externalParents: [],
    nodes: [
      {
        root: rootA,
        children: [
          {
            ...childA,
            depth: 1,
            parentId: rootA.id,
            linkType: LinkType.Produces,
          },
          {
            ...leafA,
            depth: 2,
            parentId: childA.id,
            linkType: LinkType.Produces,
          },
        ],
      },
      { root: rootB, children: [] },
    ],
  };
}

function intent(
  sourceArtifactIds: string[],
  position: ProjectArtifactPlacementPosition,
  targetArtifactId?: string
) {
  return {
    sourceArtifactIds,
    destinationProjectId: PROJECT_ID,
    position,
    ...(targetArtifactId ? { targetArtifactId } : {}),
  };
}

describe("optimistic project artifact placement", () => {
  it("AC-010 preserves a complete subtree when reparenting its root", () => {
    const placed = applyPlacementToProjectTree(
      tree(),
      intent(["child-a"], ProjectArtifactPlacementPosition.Inside, "root-b")
    );
    expect(placed.nodes.map(({ root }) => root.id)).toEqual([
      "root-a",
      "root-b",
    ]);
    expect(placed.nodes[0]?.children).toEqual([]);
    expect(
      placed.nodes[1]?.children.map(({ id, parentId, depth }) => ({
        id,
        parentId,
        depth,
      }))
    ).toEqual([
      { id: "child-a", parentId: "root-b", depth: 1 },
      { id: "leaf-a", parentId: "child-a", depth: 2 },
    ]);
  });

  it("AC-010 preserves selected root order and removes selected descendants", () => {
    const placed = applyPlacementToProjectTree(
      tree(),
      intent(
        ["root-b", "root-a", "child-a"],
        ProjectArtifactPlacementPosition.Root
      )
    );
    expect(placed.nodes.map(({ root }) => root.id)).toEqual([
      "root-b",
      "root-a",
    ]);
    expect(placed.nodes[1]?.children.map(({ id }) => id)).toEqual([
      "child-a",
      "leaf-a",
    ]);
  });

  it("AC-010 returns the canonical cache unchanged for cycles and missing targets", () => {
    const current = tree();
    expect(
      applyPlacementToProjectTree(
        current,
        intent(["root-a"], ProjectArtifactPlacementPosition.Inside, "leaf-a")
      )
    ).toBe(current);
    expect(
      applyPlacementToProjectTree(
        current,
        intent(["root-a"], ProjectArtifactPlacementPosition.Before, "missing")
      )
    ).toBe(current);
  });

  it("applies the committed root updates to the moved root and borrows the assignee from the tree (ISS-13043)", () => {
    const owner = {
      id: "owner-1",
      firstName: "Ann",
      lastName: "Tester",
      email: "ann@example.test",
      avatarUrl: null,
    };
    const source = tree();
    const withOwner: ProjectTreeResponse = {
      ...source,
      nodes: source.nodes.map((node) =>
        node.root.id === "root-b"
          ? {
              ...node,
              root: { ...node.root, assigneeId: "owner-1", assignee: owner },
            }
          : node
      ),
    };

    const next = applyPlacementToProjectTree(
      withOwner,
      {
        ...intent(["root-a"], ProjectArtifactPlacementPosition.After, "root-b"),
        rootUpdates: { assigneeId: "owner-1", status: "IN_REVIEW" },
      },
      PROJECT_ID
    );

    expect(next.nodes.map((node) => node.root.id)).toEqual([
      "root-b",
      "root-a",
    ]);
    expect(next.nodes[1]?.root).toMatchObject({
      assignee: owner,
      assigneeId: "owner-1",
      status: "IN_REVIEW",
    });
    expect(next.nodes[0]?.root.status).toBe(withOwner.nodes[1]?.root.status);
  });

  describe("hierarchy metadata of untouched parents (ISS-13043 review)", () => {
    const pagedTree = (): ProjectTreeDetailsResponse => {
      const base = tree();
      return {
        ...base,
        hierarchy: {
          capabilities: {
            childPaging: true,
            exactPlacement: true,
            maxVisibleLevels: 4,
            mutationVersion: "version-1",
            rootPaging: true,
          },
          contractVersion: 1,
          diagnostics: [],
          diagnosticsComplete: true,
        },
        nodes: base.nodes.map((node) => ({
          ...node,
          hierarchy: {
            availability: HierarchyAvailability.Partial,
            childCount: node.root.id === "root-a" ? 5 : 0,
          },
        })),
      } as ProjectTreeDetailsResponse;
    };
    const expandedParents = (result: ProjectTreeDetailsResponse) =>
      hierarchyExpansionParentIds(result, () => true);

    it("keeps an expanded paginated parent in the expansion set when another root is reordered", () => {
      const before = pagedTree();
      expect(expandedParents(before)).toContain("root-a");

      const placed = applyPlacementToProjectTree(
        before,
        intent(["root-b"], ProjectArtifactPlacementPosition.Before, "root-a"),
        PROJECT_ID
      );

      expect(placed.nodes.map(({ root }) => root.id)).toEqual([
        "root-b",
        "root-a",
      ]);
      expect(placed.nodes[1]?.hierarchy).toEqual(before.nodes[0]?.hierarchy);
      expect(expandedParents(placed)).toContain("root-a");
    });

    it("keeps the same parent across loaded root pages", () => {
      const before = pagedTree();
      const [first, second] = before.nodes;
      if (!(first && second)) {
        throw new Error("Expected two roots");
      }
      const pages = {
        pages: [
          { ...before, nodes: [first] },
          { ...before, nodes: [second] },
        ],
        pageParams: [undefined, "cursor"],
      };

      const placed = applyPlacementToRootPages(
        pages,
        intent(["root-b"], ProjectArtifactPlacementPosition.Before, "root-a"),
        PROJECT_ID
      );

      const merged = { ...before, nodes: placed.pages.flatMap((p) => p.nodes) };
      expect(expandedParents(merged)).toContain("root-a");
    });
  });
});
