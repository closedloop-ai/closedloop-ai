import { documentsGroupingState } from "@repo/app/documents/lib/documents-group-link";
import { GroupByMode } from "@repo/app/documents/lib/group-by";
import {
  EMPTY_TABLE_GROUPING,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { describe, expect, it } from "vitest";

describe("documentsGroupingState", () => {
  it("returns the empty grouping for None", () => {
    expect(documentsGroupingState(GroupByMode.None)).toBe(EMPTY_TABLE_GROUPING);
  });

  it("writes one custom-ordered primary level and keeps secondary empty", () => {
    expect(documentsGroupingState(GroupByMode.Status)).toEqual({
      ...EMPTY_TABLE_GROUPING,
      primary: {
        fieldId: GroupByMode.Status,
        order: TableGroupOrder.Custom,
        showEmptyGroups: false,
      },
    });
  });
});
