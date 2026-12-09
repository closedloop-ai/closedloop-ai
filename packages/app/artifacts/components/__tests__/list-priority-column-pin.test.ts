import { Priority } from "@repo/api/src/types/common";
import { DocumentType } from "@repo/api/src/types/document";
import { ISSUES_V2_LIST_CONFIG } from "@repo/app/issues/lib/issues-v2-list-config";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { matchesExtensionFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import {
  PRIORITY_LABELS,
  PRIORITY_VALUES_HIGHEST_FIRST,
  PRIORITY_VALUES_LOWEST_FIRST,
} from "@repo/design-system/lib/priority-order";
import { describe, expect, it } from "vitest";
import {
  artifactPriorityColumn,
  documentsPrototypeColumns,
  documentToPrototypeListRow,
  ISSUE_PRIORITY_COLUMN_ID,
  ISSUES_PROTOTYPE_COLUMNS,
  issuesPrototypeColumns,
} from "../artifact-list-model";

describe("Issues Priority column pin", () => {
  it("keeps Priority in the Issues column set and its v2 defaults", () => {
    expect(ISSUES_PROTOTYPE_COLUMNS).toContain(ISSUE_PRIORITY_COLUMN_ID);
    expect(ISSUES_V2_LIST_CONFIG.defaultVisibleColumnIds).toContain(
      ISSUE_PRIORITY_COLUMN_ID
    );
  });

  it("renders an issue's priority through the canonical label", () => {
    const row = documentToPrototypeListRow(
      createMockDocument({
        id: "issue-priority",
        type: DocumentType.Feature,
        priority: Priority.High,
      }),
      Date.now()
    );
    const column = issuesPrototypeColumns().find(
      (candidate) => candidate.id === ISSUE_PRIORITY_COLUMN_ID
    );
    expect(column?.renderCell?.(row)).toBe(PRIORITY_LABELS.HIGH);
  });

  it("matches a No value pick against an unset priority", () => {
    const now = Date.now();
    const unset = documentToPrototypeListRow(
      createMockDocument({ id: "unset", priority: null }),
      now
    );
    const high = documentToPrototypeListRow(
      createMockDocument({ id: "high", priority: Priority.High }),
      now
    );
    const columns = [artifactPriorityColumn()];
    const filters = {
      [ISSUE_PRIORITY_COLUMN_ID]: { selectedValues: [ARTIFACT_GROUP_NO_VALUE] },
    };
    expect(matchesExtensionFilters(unset, columns, filters)).toBe(true);
    expect(matchesExtensionFilters(high, columns, filters)).toBe(false);
    expect(
      matchesExtensionFilters(high, columns, {
        [ISSUE_PRIORITY_COLUMN_ID]: { selectedValues: [Priority.High] },
      })
    ).toBe(true);
  });
});

describe("Documents Priority column", () => {
  it.each([
    ["asc", [...PRIORITY_VALUES_HIGHEST_FIRST, null]],
    ["desc", [...PRIORITY_VALUES_LOWEST_FIRST, null]],
  ] as const)("sorts %s with an unset priority last", (direction, expected) => {
    const column = documentsPrototypeColumns().find(
      (candidate) => candidate.id === ISSUE_PRIORITY_COLUMN_ID
    );
    const now = Date.now();
    const rows = [null, ...PRIORITY_VALUES_HIGHEST_FIRST].map((priority) =>
      documentToPrototypeListRow(
        createMockDocument({ id: `doc-${priority}`, priority }),
        now
      )
    );
    const sorted = rows.sort(
      (left, right) => column?.compare?.(left, right, direction) ?? 0
    );
    expect(sorted.map((row) => row.id)).toEqual(
      expected.map((priority) => `doc-${priority}`)
    );
  });
});
