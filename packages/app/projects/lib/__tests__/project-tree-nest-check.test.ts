import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  PROJECT_TREE_MAX_VISIBLE_LEVELS,
  type ProjectTreeResponse,
} from "@repo/api/src/types/project-tree";
import { canNestInProjectTree } from "@repo/app/projects/lib/project-tree-nest-check";
import { makeRawArtifact } from "@repo/app/shared/test-fixtures/documents";
import { describe, expect, it } from "vitest";

function treeOf(...chains: readonly string[][]): ProjectTreeResponse {
  return {
    externalParents: [],
    nodes: chains.map(([rootId = "", ...rest]) => ({
      root: makeRawArtifact(ArtifactType.Document, { id: rootId }),
      children: rest.map((id, index) => ({
        ...makeRawArtifact(ArtifactType.Document, { id }),
        depth: index + 1,
        linkType: LinkType.Produces,
        parentId: index === 0 ? rootId : (rest[index - 1] ?? rootId),
      })),
    })),
  };
}

describe("canNestInProjectTree (ISS-13164, Fable drag review F3)", () => {
  it("allows a nest that closes no cycle and stays inside the depth limit", () => {
    expect(canNestInProjectTree(treeOf(["a"], ["b"]), ["a"], "b")).toBe(true);
  });

  it("refuses nesting a row inside its own descendant", () => {
    const tree = treeOf(["a", "a1", "a2"]);
    expect(canNestInProjectTree(tree, ["a"], "a2")).toBe(false);
    expect(canNestInProjectTree(tree, ["a"], "a1")).toBe(false);
  });

  it("refuses a nest whose subtree would pass the depth limit, and allows the deepest one that fits", () => {
    const deep = Array.from(
      { length: PROJECT_TREE_MAX_VISIBLE_LEVELS },
      (_, index) => `d${index}`
    );
    const tree = treeOf(deep, ["leaf"], ["pair", "pair1"]);
    const deepest = deep.at(-1) ?? "";
    const secondDeepest = deep.at(-2) ?? "";

    expect(canNestInProjectTree(tree, ["leaf"], deepest)).toBe(false);
    expect(canNestInProjectTree(tree, ["leaf"], secondDeepest)).toBe(true);
    expect(canNestInProjectTree(tree, ["pair"], secondDeepest)).toBe(false);
  });

  it("refuses the whole selection when one of its rows would close a cycle", () => {
    const tree = treeOf(["a", "a1"], ["b"]);
    expect(canNestInProjectTree(tree, ["b", "a"], "a1")).toBe(false);
  });

  it("leaves a row the tree does not hold to the server", () => {
    const tree = treeOf(["a", "a1"]);
    expect(canNestInProjectTree(tree, ["unknown"], "a1")).toBe(true);
    expect(canNestInProjectTree(tree, ["a"], "unknown")).toBe(true);
  });
});
