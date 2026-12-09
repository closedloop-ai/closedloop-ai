import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { Priority } from "@repo/api/src/types/common";
import { DocumentType } from "@repo/api/src/types/document";
import { TagColor } from "@repo/api/src/types/tag";
import {
  buildExtensionFilterGroups,
  buildFilterViewModel,
  initialArtifactFilters,
  matchesExtensionFilters,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { PRIORITY_LABELS } from "@repo/design-system/lib/priority-order";
import { describe, expect, it, vi } from "vitest";
import {
  documentListCapabilities,
  documentToPrototypeListRow,
  ISSUE_PRIORITY_COLUMN_ID,
  ISSUE_PROJECT_COLUMN_ID,
  issuesPrototypeColumns,
  productionSortColumn,
  prototypeSortColumn,
} from "../artifact-list-model";

const rows = ["project-a", "project-b"].map((projectId, index) =>
  documentToPrototypeListRow(
    createMockDocument({
      id: `issue-${index}`,
      type: DocumentType.Feature,
      projectId,
      project: {
        id: projectId,
        name: "Delivery",
        teams: [{ id: "team-1", name: "Engineering" }],
      },
      tags: [{ id: `tag-${index}`, name: "Review", color: TagColor.Blue }],
    }),
    Date.now()
  )
);

describe("production artifact facets", () => {
  it("ISS-13557 AC-2 AC-3 AC-4 omits Todo from Documents filters but keeps it for Issues", () => {
    const document = documentToPrototypeListRow(
      createMockDocument({ type: DocumentType.Doc }),
      Date.now()
    );
    const documentOptions = buildFilterViewModel([document]).statusOptions;
    const issueOptions = buildFilterViewModel(rows).statusOptions;
    expect(documentOptions?.map((option) => option.id)).not.toContain(
      ARTIFACT_STATUS_ROOT.Todo
    );
    expect(issueOptions?.map((option) => option.id)).toContain(
      ARTIFACT_STATUS_ROOT.Todo
    );

    const masked = documentListCapabilities([], true).filterStateMask({
      ...initialArtifactFilters,
      statuses: [ARTIFACT_STATUS_ROOT.Todo, ARTIFACT_STATUS_ROOT.InProgress],
    });
    expect(masked.statuses).toEqual([ARTIFACT_STATUS_ROOT.InProgress]);
  });

  it("keeps production and shared sort keys paired", () => {
    for (const [production, shared] of [
      ["title", "name"],
      ["assignee", "owner"],
      ["updated", "updated"],
    ]) {
      expect(prototypeSortColumn(production)).toBe(shared);
      expect(productionSortColumn(shared)).toBe(production);
    }
  });

  it("maps no Type sort to the retired Type column", () => {
    expect(prototypeSortColumn("type")).toBe("type");
  });

  it("carries the document's creator onto its row", () => {
    const row = documentToPrototypeListRow(
      createMockDocument({ createdById: "creator-1", assigneeId: "owner-1" }),
      Date.now()
    );
    expect(row).toMatchObject({ creatorId: "creator-1", ownerId: "owner-1" });
    expect(row.creationValues).not.toHaveProperty("document-type");
  });

  it("retains distinct project identities with duplicate display names", () => {
    const columns = issuesPrototypeColumns();
    const project = columns.find(
      (column) => column.id === ISSUE_PROJECT_COLUMN_ID
    );
    expect(project?.groupValue?.(rows[0])).toBe("project-a");
    expect(project?.groupValue?.(rows[1])).toBe("project-b");
    expect(project?.valueLabel?.("project-a", rows)).toBe("Delivery");
    const group = buildExtensionFilterGroups(columns, rows, {}, vi.fn()).find(
      (group) => group.id === ISSUE_PROJECT_COLUMN_ID
    );
    expect(group).toMatchObject({
      options: [
        { id: "project-a", label: "Delivery" },
        { id: "project-b", label: "Delivery" },
      ],
    });
    expect(
      matchesExtensionFilters(rows[0], columns, {
        [ISSUE_PROJECT_COLUMN_ID]: { selectedValues: ["project-a"] },
      })
    ).toBe(true);
    expect(
      matchesExtensionFilters(rows[1], columns, {
        [ISSUE_PROJECT_COLUMN_ID]: { selectedValues: ["project-a"] },
      })
    ).toBe(false);
  });
  it("labels priority groups and facets through the canonical priority labels", () => {
    const prioritized = [Priority.Medium, Priority.Urgent].map(
      (priority, index) =>
        documentToPrototypeListRow(
          createMockDocument({
            id: `prioritized-${index}`,
            type: DocumentType.Feature,
            priority,
          }),
          Date.now()
        )
    );
    const columns = issuesPrototypeColumns();
    const column = columns.find(
      (candidate) => candidate.id === ISSUE_PRIORITY_COLUMN_ID
    );
    expect(column?.groupValue?.(prioritized[0])).toBe(Priority.Medium);
    expect(column?.valueLabel?.(Priority.Medium, prioritized)).toBe(
      PRIORITY_LABELS.MEDIUM
    );
    const group = buildExtensionFilterGroups(
      columns,
      prioritized,
      {},
      vi.fn()
    ).find((candidate) => candidate.id === ISSUE_PRIORITY_COLUMN_ID);
    expect(group).toMatchObject({
      options: expect.arrayContaining([
        expect.objectContaining({
          id: Priority.Medium,
          label: PRIORITY_LABELS.MEDIUM,
        }),
        expect.objectContaining({
          id: Priority.Urgent,
          label: PRIORITY_LABELS.URGENT,
        }),
      ]),
    });
  });
  it("offers tag IDs while displaying tag names", () => {
    expect(rows[0].tagIds).toEqual(["tag-0"]);
    expect(buildFilterViewModel(rows).tagOptions).toEqual([
      { id: "tag-0", label: "Review" },
      { id: "tag-1", label: "Review" },
    ]);
  });
});
