import {
  ProjectTreeCategory,
  type ProjectTreeResponse,
  type TreeTruncation,
  TreeTruncationReason,
} from "@repo/api/src/types/project-tree";
import {
  resolveProjectArtifactsTruncationNote,
  toProjectTreeCategory,
} from "@repo/app/projects/lib/project-artifacts-pagination";
import { describe, expect, it } from "vitest";

type Truncation = Pick<ProjectTreeResponse, "truncation">;

function truncated(
  anchorsIncluded: number,
  reasons: TreeTruncation["reasons"]
): Truncation {
  return {
    truncation: {
      anchorsIncluded,
      anchorsMatchedAtLeast: anchorsIncluded + 1,
      reasons,
    },
  };
}

describe("truncation notes", () => {
  it("return null for a missing response or a complete read", () => {
    for (const data of [
      null,
      undefined,
      {} as Truncation,
      truncated(500, []),
    ]) {
      expect(resolveProjectArtifactsTruncationNote(data, "plans")).toBeNull();
    }
  });

  it("quote the included anchor count, locale-formatted", () => {
    const data = truncated(1500, [TreeTruncationReason.AnchorCap]);
    const count = (1500).toLocaleString();
    expect(resolveProjectArtifactsTruncationNote(data, "PRDs")).toBe(
      `Counted from the first ${count} PRDs in this project.`
    );
  });
});

describe("toProjectTreeCategory", () => {
  it("maps each tab to its server category, all to null", () => {
    expect(toProjectTreeCategory("all")).toBeNull();
    expect(toProjectTreeCategory("documents")).toBe(ProjectTreeCategory.Prds);
    expect(toProjectTreeCategory("features")).toBe(
      ProjectTreeCategory.Features
    );
    expect(toProjectTreeCategory("plans")).toBe(ProjectTreeCategory.Plans);
    expect(toProjectTreeCategory("branches")).toBe(
      ProjectTreeCategory.Branches
    );
  });
});
