import { describe, expect, it } from "vitest";
import { ArtifactStatusEditSurface } from "../artifact-status-contract";
import { Priority } from "../common";
import { IssueStatus } from "../document";
import {
  PROJECT_HIERARCHY_MAX_SELECTED,
  ProjectHierarchyOperation,
  ProjectHierarchyPlacement,
  ProjectHierarchySource,
  projectHierarchyRevisionSchema,
  projectHierarchyTransactionResponseSchema,
  projectHierarchyTransactionSchema,
} from "../project-hierarchy-transaction";

const PROJECT_A = "00000000-0000-4000-8000-00000000000a";
const PROJECT_B = "00000000-0000-4000-8000-00000000000b";
const ART_1 = "00000000-0000-4000-8000-000000000001";
const ART_2 = "00000000-0000-4000-8000-000000000002";
const TARGET = "00000000-0000-4000-8000-000000000003";
const KEY = "00000000-0000-4000-8000-000000000004";
const TXN = "00000000-0000-4000-8000-000000000005";

function move(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    operation: ProjectHierarchyOperation.Move,
    artifactIds: [ART_1],
    placement: ProjectHierarchyPlacement.End,
    expectedRevisions: [{ projectId: PROJECT_A, revision: "r1" }],
    idempotencyKey: KEY,
    source: ProjectHierarchySource.Drag,
    ...extra,
  };
}

function undo(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    operation: ProjectHierarchyOperation.Undo,
    transactionId: TXN,
    expectedRevisions: [{ projectId: PROJECT_A, revision: "r1" }],
    idempotencyKey: KEY,
    source: ProjectHierarchySource.Keyboard,
    ...extra,
  };
}

function paths(input: unknown): string[] {
  const parsed = projectHierarchyTransactionSchema.safeParse(input);
  return parsed.success
    ? []
    : parsed.error.issues.map((issue) => issue.path.join("."));
}

describe("projectHierarchyTransactionSchema placement rules", () => {
  it("accepts start/end without a target, with or without a parent", () => {
    expect(paths(move())).toEqual([]);
    expect(
      paths(
        move({
          placement: ProjectHierarchyPlacement.Start,
          parentArtifactId: null,
        })
      )
    ).toEqual([]);
    expect(paths(move({ parentArtifactId: TARGET }))).toEqual([]);
  });

  it("rejects start/end with a target", () => {
    expect(paths(move({ targetArtifactId: TARGET }))).toEqual([
      "targetArtifactId",
    ]);
  });

  it.each([
    ProjectHierarchyPlacement.Before,
    ProjectHierarchyPlacement.After,
    ProjectHierarchyPlacement.Inside,
  ])("requires a target for %s and forbids a parent", (placement) => {
    expect(paths(move({ placement, targetArtifactId: TARGET }))).toEqual([]);
    expect(paths(move({ placement }))).toEqual(["targetArtifactId"]);
    expect(
      paths(
        move({ placement, targetArtifactId: TARGET, parentArtifactId: null })
      )
    ).toEqual(["parentArtifactId"]);
    expect(paths(move({ placement, parentArtifactId: TARGET }))).toEqual([
      "targetArtifactId",
      "parentArtifactId",
    ]);
  });

  it("reports custom issues with their messages", () => {
    const parsed = projectHierarchyTransactionSchema.safeParse(
      move({
        placement: ProjectHierarchyPlacement.Inside,
        parentArtifactId: null,
      })
    );
    expect(
      parsed.error?.issues.map((issue) => [issue.code, issue.message])
    ).toEqual([
      [
        "custom",
        "Relative placement requires a target artifact; start/end omit it.",
      ],
      ["custom", "Relative placement derives its parent from the target."],
    ]);
  });

  it("skips placement rules for undo", () => {
    expect(paths(undo())).toEqual([]);
    expect(paths(undo({ targetArtifactId: TARGET }))).toEqual([""]);
  });
});

describe("projectHierarchyTransactionSchema field limits", () => {
  it("rejects duplicate artifact ids and an empty or oversized selection", () => {
    expect(paths(move({ artifactIds: [ART_1, ART_1] }))).toEqual([
      "artifactIds",
    ]);
    expect(paths(move({ artifactIds: [] }))).toEqual(["artifactIds"]);
    const many = Array.from(
      { length: PROJECT_HIERARCHY_MAX_SELECTED + 1 },
      (_, index) =>
        `00000000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`
    );
    expect(paths(move({ artifactIds: many }))).toEqual(["artifactIds"]);
  });

  it("enforces one to two expected revisions with distinct projects", () => {
    expect(
      paths(
        move({
          expectedRevisions: [
            { projectId: PROJECT_A, revision: "r1" },
            { projectId: PROJECT_B, revision: "r2" },
          ],
        })
      )
    ).toEqual([]);
    expect(paths(move({ expectedRevisions: [] }))).toEqual([
      "expectedRevisions",
    ]);
    expect(
      paths(
        move({
          expectedRevisions: [
            { projectId: PROJECT_A, revision: "r1" },
            { projectId: PROJECT_A, revision: "r2" },
          ],
        })
      )
    ).toEqual(["expectedRevisions"]);
    expect(
      paths(
        move({
          expectedRevisions: [{ projectId: PROJECT_A, revision: "r1", x: 1 }],
        })
      )
    ).toEqual(["expectedRevisions.0"]);
  });

  it("validates root updates", () => {
    const padded = projectHierarchyTransactionSchema.safeParse(
      move({
        rootUpdates: {
          status: `  ${IssueStatus.Todo}  `,
          assigneeId: null,
          priority: Priority.High,
          tagIds: [ART_1, ART_2],
        },
        surface: ArtifactStatusEditSurface.Board,
      })
    );
    expect(padded.success).toBe(true);
    const paddedData = padded.data;
    expect(
      paddedData && "rootUpdates" in paddedData
        ? paddedData.rootUpdates?.status
        : undefined
    ).toBe(IssueStatus.Todo);
    expect(paths(move({ rootUpdates: { status: "   " } }))).toEqual([
      "rootUpdates.status",
    ]);
    expect(paths(move({ rootUpdates: { tagIds: [ART_1, ART_1] } }))).toEqual([
      "rootUpdates.tagIds",
    ]);
    expect(paths(move({ rootUpdates: { extra: true } }))).toEqual([
      "rootUpdates",
    ]);
  });

  it("rejects an unknown operation and extra keys on move", () => {
    expect(paths(move({ operation: "copy" }))).toEqual(["operation"]);
    expect(paths(move({ transactionId: TXN }))).toEqual([""]);
  });
});

describe("revision and response schemas", () => {
  it("bounds the revision string", () => {
    expect(
      projectHierarchyRevisionSchema.safeParse({
        projectId: PROJECT_A,
        revision: "",
      }).success
    ).toBe(false);
    expect(
      projectHierarchyRevisionSchema.safeParse({
        projectId: PROJECT_A,
        revision: "x".repeat(128),
      }).success
    ).toBe(true);
  });

  it("requires a non-negative safe integer descendant count", () => {
    const response = {
      transactionId: TXN,
      changedArtifactIds: [ART_1],
      descendantCount: 0,
      projectRevisions: [{ projectId: PROJECT_A, revision: "r2" }],
      inverse: { transactionId: TXN },
      replayed: false,
    };
    expect(
      projectHierarchyTransactionResponseSchema.safeParse(response).success
    ).toBe(true);
    expect(
      projectHierarchyTransactionResponseSchema.safeParse(response).data
    ).toEqual(response);
    const negative = projectHierarchyTransactionResponseSchema.safeParse({
      ...response,
      descendantCount: -1,
    });
    expect(negative.error?.issues.map((issue) => issue.path.join("."))).toEqual(
      ["descendantCount"]
    );
  });
});
