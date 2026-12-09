import { ArtifactType } from "@repo/database";
import { describe, expect, it } from "vitest";

import {
  assignedAnchorScopeSql,
  nonTaskTypeExclusionSql,
} from "./assigned-artifact-tree-anchors";

const ORGANIZATION_ID = "11111111-1111-7111-8111-111111111111";
const ASSIGNEE_ID = "22222222-2222-7222-8222-222222222222";

function renderWithValues(node: unknown): string {
  if (!node || typeof node !== "object") {
    return `'${String(node)}'`;
  }
  if (!("strings" in node)) {
    return `'${String(node)}'`;
  }
  const { strings, values } = node as { strings: string[]; values: unknown[] };
  return strings
    .map((part, index) =>
      index < values.length ? part + renderWithValues(values[index]) : part
    )
    .join("");
}

function excludedTypes(rendered: string, alias: string): ArtifactType[] {
  return Object.values(ArtifactType).filter((type) =>
    rendered.includes(`${alias}.type <> '${type}'::"ArtifactType"`)
  );
}

describe("non-task type exclusion parity (ISS-12756)", () => {
  it("excludes the same types from a walk as the anchor scope excludes", () => {
    const anchorExcluded = excludedTypes(
      renderWithValues(assignedAnchorScopeSql(ASSIGNEE_ID, ORGANIZATION_ID)),
      "a"
    );
    const walkExcluded = excludedTypes(
      renderWithValues(nonTaskTypeExclusionSql("a")),
      "a"
    );

    expect(walkExcluded).toEqual([ArtifactType.BRANCH, ArtifactType.SESSION]);
    expect(anchorExcluded).toEqual(walkExcluded);
  });

  it("names the alias it was given, and only that alias", () => {
    const rendered = renderWithValues(nonTaskTypeExclusionSql("child"));

    expect(excludedTypes(rendered, "child")).toEqual([
      ArtifactType.BRANCH,
      ArtifactType.SESSION,
    ]);
    expect(rendered).not.toContain("a.type");
    expect(rendered).not.toContain("parent.type");
  });

  it("admits every other artifact type", () => {
    const rendered = renderWithValues(nonTaskTypeExclusionSql("a"));
    const admitted = Object.values(ArtifactType).filter(
      (type) => !rendered.includes(`'${type}'::"ArtifactType"`)
    );

    expect(admitted).toContain(ArtifactType.DOCUMENT);
    expect(admitted).toContain(ArtifactType.DEPLOYMENT);
    expect(admitted).not.toHaveLength(0);
  });
});
