import {
  type Artifact,
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import type {
  DetailedArtifact,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import { TagColor } from "@repo/api/src/types/tag";
import { describe, expect, it } from "vitest";
import {
  collectDocumentRowsFromTree,
  documentRowFromArtifact,
} from "../artifact-row-adapter";

const PROJECT = { id: "proj-1", name: "Project One" };
const UNKNOWN_PRIORITY = "BLOCKER";

function makeArtifact(overrides: Partial<DetailedArtifact>): DetailedArtifact {
  const base: Artifact = {
    id: "a-1",
    organizationId: "org-1",
    projectId: "proj-1",
    type: ArtifactType.Document,
    subtype: ArtifactSubtype.Prd,
    name: "Some PRD",
    slug: "PRD-1",
    status: DocumentStatus.Draft,
    priority: Priority.High,
    assigneeId: "user-1",
    assignee: null,
    dueDate: null,
    externalUrl: null,
    sortOrder: 1000,
    createdAt: new Date("2026-06-01T00:00:00.000Z"),
    createdById: null,
    updatedAt: new Date("2026-06-02T00:00:00.000Z"),
  };
  return { ...base, ...overrides };
}

describe("documentRowFromArtifact", () => {
  it("maps a document artifact onto the table row shape", () => {
    const row = documentRowFromArtifact(
      makeArtifact({
        tags: [{ id: "t1", name: "infra", color: TagColor.Red }],
      }),
      PROJECT
    );

    expect(row).toEqual({
      id: "a-1",
      slug: "PRD-1",
      title: "Some PRD",
      type: DocumentType.Prd,
      status: DocumentStatus.Draft,
      rawStatus: DocumentStatus.Draft,
      priority: Priority.High,
      assigneeId: "user-1",
      assignee: null,
      dueDate: null,
      createdAt: new Date("2026-06-01T00:00:00.000Z"),
      updatedAt: new Date("2026-06-02T00:00:00.000Z"),
      projectId: "proj-1",
      sortOrder: 1000,
      tags: [{ id: "t1", name: "infra", color: TagColor.Red }],
      project: PROJECT,
    });
  });

  it("carries the artifact's dueDate, not its updatedAt, onto the row", () => {
    const dueDate = new Date("2026-12-10T00:00:00.000Z");

    const row = documentRowFromArtifact(makeArtifact({ dueDate }), PROJECT);

    expect(row?.dueDate).toEqual(dueDate);
    expect(row?.dueDate).not.toEqual(row?.updatedAt);
  });

  it("passes an unset priority through instead of folding it to Medium", () => {
    expect(
      documentRowFromArtifact(makeArtifact({ priority: null }), PROJECT)
        ?.priority
    ).toBe(null);
  });

  it.each([Priority.Low, Priority.Medium, Priority.High, Priority.Urgent])(
    "still reports a real priority the tree artifact carries: %s",
    (priority) => {
      expect(
        documentRowFromArtifact(makeArtifact({ priority }), PROJECT)?.priority
      ).toBe(priority);
    }
  );

  it("passes a version-skewed tree priority token through as unknown data", () => {
    expect(
      documentRowFromArtifact(
        makeArtifact({ priority: UNKNOWN_PRIORITY as Priority }),
        PROJECT
      )?.priority
    ).toBe(UNKNOWN_PRIORITY);
  });

  it.each([
    [ArtifactSubtype.Prd, DocumentType.Prd],
    [ArtifactSubtype.ImplementationPlan, DocumentType.ImplementationPlan],
    [ArtifactSubtype.Feature, DocumentType.Feature],
    [ArtifactSubtype.Template, DocumentType.Template],
  ])("maps subtype %s to document type %s", (subtype, expected) => {
    const row = documentRowFromArtifact(makeArtifact({ subtype }), null);
    expect(row?.type).toBe(expected);
  });

  it("returns null for non-document artifacts and documents without subtype", () => {
    expect(
      documentRowFromArtifact(
        makeArtifact({ type: ArtifactType.Branch, subtype: null }),
        null
      )
    ).toBeNull();
    expect(
      documentRowFromArtifact(makeArtifact({ subtype: null }), null)
    ).toBeNull();
  });

  it("falls back to Draft for an out-of-contract status string", () => {
    const row = documentRowFromArtifact(
      makeArtifact({ status: "SOMETHING_NEW" }),
      null
    );
    expect(row?.status).toBe(DocumentStatus.Draft);
  });
});

describe("collectDocumentRowsFromTree", () => {
  it("collects each document artifact once across roots and children, newest first", () => {
    const child = makeArtifact({
      id: "a-2",
      slug: "FEA-2",
      subtype: ArtifactSubtype.Feature,
      createdAt: new Date("2026-06-05T00:00:00.000Z"),
    });
    const tree: ProjectTreeDetailsResponse = {
      nodes: [
        {
          root: makeArtifact({}),
          children: [
            {
              ...child,
              linkType: LinkType.Produces,
              depth: 1,
              parentId: "a-1",
            },
          ],
        },
        {
          root: makeArtifact({
            id: "br-1",
            type: ArtifactType.Branch,
            subtype: null,
          }),
          children: [
            {
              ...child,
              linkType: LinkType.Produces,
              depth: 1,
              parentId: "br-1",
            },
          ],
        },
      ],
      externalParents: [],
    };

    const rows = collectDocumentRowsFromTree(tree, PROJECT);

    expect(rows.map((r) => r.id)).toEqual(["a-2", "a-1"]);
  });

  it("returns an empty list for an undefined tree", () => {
    expect(collectDocumentRowsFromTree(undefined, null)).toEqual([]);
  });
});
