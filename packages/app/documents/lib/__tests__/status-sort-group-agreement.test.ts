import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentStatus } from "@repo/api/src/types/document";
import type { DocumentRowItem } from "@repo/app/documents/components/table/document-row";
import { SortKey } from "@repo/app/documents/components/table/sort-keys";
import { buildDocumentGridGroups } from "@repo/app/documents/lib/documents-grid-groups";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import { buildFlatItems } from "@repo/app/documents/lib/table-view-pipeline";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { describe, expect, it } from "vitest";

const UNKNOWN_STATUS = "MERGED";

describe("documents table: status sort and status grouping agree", () => {
  it("puts an unknown status in the same place when sorting and when grouping", () => {
    const items = rows();

    const sortedIds = buildFlatItems(
      items,
      undefined,
      SortKey.Status,
      "asc"
    ).map((item) => item.data.id);
    const groupedIds = buildDocumentGridGroups({
      groupBy: GroupByMode.Status,
      isGroupedView: false,
      groups: [],
      flatItems: items,
      groupOptions: {},
    }).flatMap((section) => section.items.map((item) => item.data.id));

    expect(groupedIds.indexOf("unknown-status-row")).toBe(
      sortedIds.indexOf("unknown-status-row")
    );
  });

  it("ranks the unknown status last on BOTH paths, not first on one of them", () => {
    const items = rows();

    const sortedIds = buildFlatItems(
      items,
      undefined,
      SortKey.Status,
      "asc"
    ).map((item) => item.data.id);
    const groupLabels = buildDocumentGridGroups({
      groupBy: GroupByMode.Status,
      isGroupedView: false,
      groups: [],
      flatItems: items,
      groupOptions: {},
    }).map((section) => section.descriptor.key);

    expect(sortedIds[2]).toBe("unknown-status-row");
    expect(groupLabels[2]).toBe(UNKNOWN_STATUS);
  });
});

function rows(): DocumentRowItem[] {
  return [
    row("unknown-status-row", UNKNOWN_STATUS),
    row("draft-row", DocumentStatus.Draft),
    row("approved-row", DocumentStatus.Approved),
  ];
}

function row(id: string, status: string): DocumentRowItem {
  return {
    kind: "document",
    data: {
      ...createMockDocument({ id, title: `Artifact ${id}`, slug: id }),
      status,
    } as DocumentWithProject,
  };
}
