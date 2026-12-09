import { describe, expect, it } from "vitest";
import { type Artifact, ArtifactType, LinkType } from "../artifact";
import { Priority } from "../common";
import { IssueStatus } from "../document";
import {
  type PlaceProjectArtifactsRequest,
  ProjectArtifactPlacementPosition,
} from "../project-artifact-placement";
import {
  applyPlacementAcrossProjectTrees,
  applyPlacementToProjectTree,
} from "../project-artifact-placement-tree";
import {
  type ArtifactHierarchyState,
  HierarchyAvailability,
  type ProjectTreeResponse,
  type TreeChild,
} from "../project-tree";
import type { BasicUser } from "../user";

const PROJECT_ID = "project-source";
const OTHER_PROJECT_ID = "project-destination";
const STAMP = new Date("2026-10-19T12:00:00.000Z");
const ALICE: BasicUser = {
  id: "user-alice",
  email: "alice@example.test",
  firstName: "Alice",
  lastName: null,
  avatarUrl: null,
};
const HIERARCHY: ArtifactHierarchyState = {
  childCount: 1,
  availability: HierarchyAvailability.Complete,
};

type Intent = Pick<
  PlaceProjectArtifactsRequest,
  | "destinationProjectId"
  | "position"
  | "rootUpdates"
  | "sourceArtifactIds"
  | "targetArtifactId"
>;

function artifact(id: string, overrides: Partial<Artifact> = {}): Artifact {
  return {
    id,
    organizationId: "org",
    projectId: PROJECT_ID,
    type: ArtifactType.Document,
    subtype: null,
    name: id,
    slug: id,
    status: IssueStatus.Todo,
    priority: null,
    assigneeId: null,
    assignee: null,
    dueDate: null,
    externalUrl: null,
    sortOrder: null,
    createdAt: STAMP,
    createdById: null,
    updatedAt: STAMP,
    ...overrides,
  };
}

function child(
  id: string,
  parentId: string,
  depth: number,
  extra: Partial<TreeChild> = {}
): TreeChild {
  return {
    ...artifact(id),
    depth,
    parentId,
    linkType: LinkType.Produces,
    ...extra,
  };
}

function tree(): ProjectTreeResponse {
  return {
    externalParents: [],
    nodes: [
      {
        root: artifact("a"),
        hierarchy: HIERARCHY,
        children: [
          child("a1", "a", 1, { hierarchy: HIERARCHY }),
          child("a1x", "a1", 2),
          child("a2", "a", 1, { linkType: LinkType.Blocks }),
        ],
      },
      { root: artifact("b"), children: [] },
      { root: artifact("c"), children: [] },
    ],
  };
}

function intent(
  sourceArtifactIds: string[],
  position: Intent["position"],
  targetArtifactId?: string,
  extra: Partial<Intent> = {}
): Intent {
  return {
    destinationProjectId: PROJECT_ID,
    sourceArtifactIds,
    position,
    ...(targetArtifactId === undefined ? {} : { targetArtifactId }),
    ...extra,
  };
}

function shape(result: ProjectTreeResponse) {
  return result.nodes.map((node) => ({
    root: node.root.id,
    children: node.children.map(
      (entry) => `${entry.parentId}>${entry.id}@${entry.depth}`
    ),
  }));
}

function findChild(result: ProjectTreeResponse, id: string): TreeChild {
  const found = result.nodes
    .flatMap((node) => node.children)
    .find((entry) => entry.id === id);
  if (!found) {
    throw new Error(`missing ${id}`);
  }
  return found;
}

function withTags(base: Artifact, tags: unknown): Artifact {
  return Object.assign(base, { tags });
}

describe("applyPlacementToProjectTree guards", () => {
  it("returns the same tree when no source id is in the tree", () => {
    const input = tree();
    expect(
      applyPlacementToProjectTree(
        input,
        intent(["missing"], ProjectArtifactPlacementPosition.Root)
      )
    ).toBe(input);
  });

  it("drops a selected descendant of another selected node", () => {
    const result = applyPlacementToProjectTree(
      tree(),
      intent(["a1x", "a1"], ProjectArtifactPlacementPosition.Root)
    );
    expect(shape(result).map((node) => node.root)).toEqual([
      "a",
      "b",
      "c",
      "a1",
    ]);
    expect(shape(result)[3]?.children).toEqual(["a1>a1x@1"]);
  });

  it("detaches only when the current project is not the destination", () => {
    const result = applyPlacementToProjectTree(
      tree(),
      intent(["a1"], ProjectArtifactPlacementPosition.Inside, "b", {
        destinationProjectId: OTHER_PROJECT_ID,
      }),
      PROJECT_ID
    );
    expect(shape(result)).toEqual([
      { root: "a", children: ["a>a2@1"] },
      { root: "b", children: [] },
      { root: "c", children: [] },
    ]);
  });

  it("places normally when the current project equals the destination", () => {
    const result = applyPlacementToProjectTree(
      tree(),
      intent(["a2"], ProjectArtifactPlacementPosition.Inside, "b"),
      PROJECT_ID
    );
    expect(shape(result)[1]?.children).toEqual(["b>a2@1"]);
  });

  it("refuses a target inside the moved subtree", () => {
    const input = tree();
    expect(
      applyPlacementToProjectTree(
        input,
        intent(["a1"], ProjectArtifactPlacementPosition.Inside, "a1x")
      )
    ).toBe(input);
  });

  it("refuses a relative placement without a target", () => {
    const input = tree();
    expect(
      applyPlacementToProjectTree(
        input,
        intent(["a2"], ProjectArtifactPlacementPosition.Before)
      )
    ).toBe(input);
  });

  it("refuses a relative placement whose target is not in the tree", () => {
    const input = tree();
    expect(
      applyPlacementToProjectTree(
        input,
        intent(["a2"], ProjectArtifactPlacementPosition.After, "missing")
      )
    ).toBe(input);
  });
});

describe("applyPlacementToProjectTree positions", () => {
  it("appends root moves after the existing roots", () => {
    const result = applyPlacementToProjectTree(
      tree(),
      intent(["a2"], ProjectArtifactPlacementPosition.Root)
    );
    expect(shape(result).map((node) => node.root)).toEqual([
      "a",
      "b",
      "c",
      "a2",
    ]);
    expect(result.nodes[3]?.root.id).toBe("a2");
  });

  it("inserts inside a target at the first child slot with PRODUCES", () => {
    const result = applyPlacementToProjectTree(
      tree(),
      intent(["a2"], ProjectArtifactPlacementPosition.Inside, "a1")
    );
    expect(shape(result)[0]?.children).toEqual([
      "a>a1@1",
      "a1>a2@2",
      "a1>a1x@2",
    ]);
    expect(findChild(result, "a2").linkType).toBe(LinkType.Produces);
  });

  it("inserts before and after a nested target", () => {
    const before = applyPlacementToProjectTree(
      tree(),
      intent(["b"], ProjectArtifactPlacementPosition.Before, "a2")
    );
    expect(shape(before)[0]?.children).toEqual([
      "a>a1@1",
      "a1>a1x@2",
      "a>b@1",
      "a>a2@1",
    ]);
    const after = applyPlacementToProjectTree(
      tree(),
      intent(["b"], ProjectArtifactPlacementPosition.After, "a1")
    );
    expect(shape(after)[0]?.children).toEqual([
      "a>a1@1",
      "a1>a1x@2",
      "a>b@1",
      "a>a2@1",
    ]);
  });

  it("inserts after a target that is not first among its siblings", () => {
    const nested = applyPlacementToProjectTree(
      tree(),
      intent(["b"], ProjectArtifactPlacementPosition.After, "a2")
    );
    expect(shape(nested)[0]?.children.at(-1)).toBe("a>b@1");
    const root = applyPlacementToProjectTree(
      tree(),
      intent(["a2"], ProjectArtifactPlacementPosition.After, "b")
    );
    expect(shape(root).map((node) => node.root)).toEqual(["a", "b", "a2", "c"]);
  });

  it("inserts a duplicated source id twice", () => {
    const result = applyPlacementToProjectTree(
      tree(),
      intent(["c", "c"], ProjectArtifactPlacementPosition.Root)
    );
    expect(shape(result).map((node) => node.root)).toEqual([
      "a",
      "b",
      "c",
      "c",
    ]);
  });

  it("orders among roots when the target is a root", () => {
    const before = applyPlacementToProjectTree(
      tree(),
      intent(["c"], ProjectArtifactPlacementPosition.Before, "b")
    );
    expect(shape(before).map((node) => node.root)).toEqual(["a", "c", "b"]);
    const after = applyPlacementToProjectTree(
      tree(),
      intent(["c"], ProjectArtifactPlacementPosition.After, "a")
    );
    expect(shape(after).map((node) => node.root)).toEqual(["a", "c", "b"]);
  });

  it("keeps hierarchy only on nodes that carried it", () => {
    const result = applyPlacementToProjectTree(
      tree(),
      intent(["a2"], ProjectArtifactPlacementPosition.Root)
    );
    expect(result.nodes[0]?.hierarchy).toEqual(HIERARCHY);
    expect(result.nodes[1]).not.toHaveProperty("hierarchy");
    expect(findChild(result, "a1").hierarchy).toEqual(HIERARCHY);
    expect(findChild(result, "a1x")).not.toHaveProperty("hierarchy");
  });

  it("drops a child whose parent id is not in its node on re-serialize", () => {
    const input = tree();
    input.nodes[1]?.children.push(child("orphan", "nowhere", 1));
    const result = applyPlacementToProjectTree(
      input,
      intent(["a2"], ProjectArtifactPlacementPosition.Root)
    );
    expect(shape(result)[1]?.children).toEqual([]);
  });
});

describe("applyPlacementToProjectTree root updates", () => {
  function moved(input: ProjectTreeResponse, updates: Intent["rootUpdates"]) {
    const result = applyPlacementToProjectTree(
      input,
      intent(["a2"], ProjectArtifactPlacementPosition.Root, undefined, {
        rootUpdates: updates,
      })
    );
    const node = result.nodes.find((entry) => entry.root.id === "a2");
    if (!node) {
      throw new Error("a2 not moved");
    }
    return node.root;
  }

  it("leaves the artifact untouched when there are no updates", () => {
    const root = moved(tree(), undefined);
    expect(root.status).toBe(IssueStatus.Todo);
    expect(root.priority).toBeNull();
  });

  it("applies status and priority only when present", () => {
    const input = tree();
    const a2 = input.nodes[0]?.children[2];
    if (a2) {
      Object.assign(a2, { priority: Priority.Low, assigneeId: ALICE.id });
    }
    const statused = moved(input, { status: IssueStatus.Done });
    expect(statused.status).toBe(IssueStatus.Done);
    expect(statused.priority).toBe(Priority.Low);
    expect(statused.assigneeId).toBe(ALICE.id);
    const prioritized = moved(tree(), { priority: Priority.High });
    expect(prioritized.priority).toBe(Priority.High);
    expect(prioritized.status).toBe(IssueStatus.Todo);
  });

  it("clears the assignee when assigneeId is null", () => {
    const input = tree();
    const a2 = input.nodes[0]?.children[2];
    if (a2) {
      a2.assigneeId = ALICE.id;
      a2.assignee = ALICE;
    }
    const root = moved(input, { assigneeId: null });
    expect(root.assigneeId).toBeNull();
    expect(root.assignee).toBeNull();
  });

  it("borrows the assignee object from another artifact in the tree", () => {
    const input = tree();
    const b = input.nodes[1];
    if (b) {
      b.root = artifact("b", { assigneeId: ALICE.id, assignee: ALICE });
    }
    const root = moved(input, { assigneeId: ALICE.id });
    expect(root.assigneeId).toBe(ALICE.id);
    expect(root.assignee).toEqual(ALICE);
  });

  it("keeps the node's own assignee when no artifact carries the id", () => {
    const input = tree();
    const a2 = input.nodes[0]?.children[2];
    if (a2) {
      a2.assignee = ALICE;
    }
    const root = moved(input, { assigneeId: "user-unknown" });
    expect(root.assigneeId).toBe("user-unknown");
    expect(root.assignee).toEqual(ALICE);
  });

  it("sets tags when every id is known and skips when one is not", () => {
    const tagOne = { id: "tag-1", name: "one" };
    const tagTwo = { id: "tag-2", name: "two" };
    const build = () => {
      const input = tree();
      const b = input.nodes[1];
      const c = input.nodes[2];
      if (b && c) {
        b.root = withTags(artifact("b"), [tagOne, "junk", null, { id: 7 }]);
        c.root = withTags(artifact("c"), "not-an-array");
      }
      return input;
    };
    const tagged = moved(build(), { tagIds: ["tag-1"] });
    expect("tags" in tagged ? tagged.tags : undefined).toEqual([tagOne]);
    const partial = moved(build(), { tagIds: ["tag-1", tagTwo.id] });
    expect("tags" in partial).toBe(false);
  });
});

describe("applyPlacementAcrossProjectTrees", () => {
  function destinationTree(): ProjectTreeResponse {
    return {
      externalParents: [],
      nodes: [
        {
          root: artifact("d", { projectId: OTHER_PROJECT_ID }),
          children: [],
        },
      ],
    };
  }

  it("returns both trees unchanged when no source is found", () => {
    const source = tree();
    const destination = destinationTree();
    const result = applyPlacementAcrossProjectTrees(
      source,
      destination,
      intent(["missing"], ProjectArtifactPlacementPosition.Root)
    );
    expect(result.source).toBe(source);
    expect(result.destination).toBe(destination);
  });

  it("returns both trees unchanged when the destination cannot resolve", () => {
    const source = tree();
    const destination = destinationTree();
    const noTarget = applyPlacementAcrossProjectTrees(
      source,
      destination,
      intent(["a1"], ProjectArtifactPlacementPosition.Inside)
    );
    expect(noTarget.source).toBe(source);
    expect(noTarget.destination).toBe(destination);
    const missingTarget = applyPlacementAcrossProjectTrees(
      source,
      destination,
      intent(["a1"], ProjectArtifactPlacementPosition.Inside, "missing")
    );
    expect(missingTarget.source).toBe(source);
    expect(missingTarget.destination).toBe(destination);
  });

  it("moves the subtree, rewrites projectId recursively, and ignores rootUpdates", () => {
    const result = applyPlacementAcrossProjectTrees(
      tree(),
      destinationTree(),
      intent(["a2", "a1"], ProjectArtifactPlacementPosition.Inside, "d", {
        destinationProjectId: OTHER_PROJECT_ID,
        rootUpdates: { status: IssueStatus.Done },
      })
    );
    expect(shape(result.source)[0]?.children).toEqual([]);
    expect(shape(result.destination)).toEqual([
      { root: "d", children: ["d>a2@1", "d>a1@1", "a1>a1x@2"] },
    ]);
    const a2 = findChild(result.destination, "a2");
    expect(a2.linkType).toBe(LinkType.Produces);
    expect(a2.status).toBe(IssueStatus.Todo);
    expect(findChild(result.destination, "a1x").projectId).toBe(
      OTHER_PROJECT_ID
    );
  });
});
