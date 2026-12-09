import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
} from "@repo/api/src/types/artifact-status";
import { Priority } from "@repo/api/src/types/common";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { documentCustomFieldColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import {
  GenericArtifactStatus,
  genericArtifactStatusRouteKey,
} from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { TableDatePreset } from "@repo/design-system/components/ui/filter-popover";
import { describe, expect, it } from "vitest";
import {
  type DocumentsKeysetViewState,
  documentsKeysetQuery,
} from "../documents-keyset-query";

const NOW = new Date("2026-10-29T18:00:00.000Z");
const FIELD_ID = "00000000-0000-4000-8000-000000000001";
const BASE_STATE: DocumentsKeysetViewState = {
  filters: initialArtifactFilters,
  extensionFilters: {},
  groupBy: "none",
  secondaryGroupBy: "none",
  sortBy: null,
  sortDir: "asc",
  currentUserId: "00000000-0000-4000-8000-000000000002",
  facetFields: [],
  collapsedGroups: {},
  showEmptyGroups: true,
  showEmptySubgroups: true,
  groupOrder: "custom",
  secondaryGroupOrder: "asc",
  layout: "list",
};

describe("A1 Documents keyset query from the shared list controls", () => {
  it("AC-002 AC-007 omits an Issue-only status while retaining a Document status", () => {
    const query = documentsKeysetQuery(
      {
        ...BASE_STATE,
        filters: {
          ...initialArtifactFilters,
          statuses: [
            ARTIFACT_STATUS_DETAIL.IssueTriage,
            ARTIFACT_STATUS_DETAIL.DocumentDrafting,
          ],
        },
      },
      NOW
    );
    expect(query.expression.filters).toEqual([
      {
        field: DocumentListField.StatusKey,
        operator: ListFilterOperator.IsAnyOf,
        values: [ARTIFACT_STATUS_DETAIL.DocumentDrafting],
      },
    ]);
  });

  it("ISS-13111 drops legacy preview status keys before the server request", () => {
    const legacy = genericArtifactStatusRouteKey(GenericArtifactStatus.Active);
    const query = documentsKeysetQuery(
      {
        ...BASE_STATE,
        filters: {
          ...initialArtifactFilters,
          statuses: [legacy!, ARTIFACT_STATUS_ROOT.InReview],
        },
      },
      NOW
    );

    expect(query.expression.filters).toEqual([
      {
        field: DocumentListField.StatusKey,
        operator: ListFilterOperator.IsAnyOf,
        values: [ARTIFACT_STATUS_ROOT.InReview],
      },
    ]);
  });

  it("ISS-13111 B1 omits an orphaned saved subgroup when its primary is retired", () => {
    const query = documentsKeysetQuery(
      { ...BASE_STATE, groupBy: "none", secondaryGroupBy: "owner" },
      NOW
    );

    expect(query.groupBy).toBeUndefined();
    expect(query.secondaryGroupBy).toBeUndefined();
  });

  it("keeps a plain first page unfiltered and unsorted", () => {
    const query = documentsKeysetQuery(BASE_STATE, NOW);

    expect(query).toEqual({
      expression: { version: LIST_QUERY_EXPRESSION_VERSION },
    });
  });

  it("compiles two owners, a status, tags, favorites, sort and both grouping levels", () => {
    const query = documentsKeysetQuery(
      {
        ...BASE_STATE,
        filters: {
          ...initialArtifactFilters,
          mineOnly: true,
          owners: [
            "00000000-0000-4000-8000-000000000003",
            "00000000-0000-4000-8000-000000000004",
          ],
          statuses: [ARTIFACT_STATUS_ROOT.InReview],
          tags: ["00000000-0000-4000-8000-000000000005"],
          favoritesOnly: true,
        },
        groupBy: "status",
        secondaryGroupBy: "owner",
        sortBy: "owner",
        sortDir: "desc",
      },
      NOW
    );

    expect(query.createdById).toBe(BASE_STATE.currentUserId);
    expect(query.groupBy).toBe(DocumentListField.StatusRoot);
    expect(query.secondaryGroupBy).toBe(DocumentListField.Owner);
    expect(query.expression.sorts).toEqual([
      { field: DocumentListField.Owner, direction: ListSortDirection.Desc },
    ]);
    expect(query.expression.filters).toEqual([
      {
        field: DocumentListField.Owner,
        operator: ListFilterOperator.IsAnyOf,
        values: [
          "00000000-0000-4000-8000-000000000003",
          "00000000-0000-4000-8000-000000000004",
        ],
      },
      {
        field: DocumentListField.StatusKey,
        operator: ListFilterOperator.IsAnyOf,
        values: [ARTIFACT_STATUS_ROOT.InReview],
      },
      {
        field: DocumentListField.Tags,
        operator: ListFilterOperator.IsAnyOf,
        values: ["00000000-0000-4000-8000-000000000005"],
      },
      {
        field: DocumentListField.Favorites,
        operator: ListFilterOperator.IsNotEmpty,
      },
    ]);
  });

  it("keeps the unassigned owner and a real owner in one filter", () => {
    const query = documentsKeysetQuery(
      {
        ...BASE_STATE,
        filters: {
          ...initialArtifactFilters,
          owners: [
            ARTIFACT_GROUP_NO_VALUE,
            "00000000-0000-4000-8000-000000000003",
          ],
        },
      },
      NOW
    );

    expect(query.expression.filters).toEqual([
      {
        field: DocumentListField.Owner,
        operator: ListFilterOperator.IsAnyOf,
        values: ["00000000-0000-4000-8000-000000000003"],
        includeEmpty: true,
      },
    ]);
  });

  it("compiles the selected date preset and custom-field range", () => {
    const query = documentsKeysetQuery(
      {
        ...BASE_STATE,
        filters: {
          ...initialArtifactFilters,
          updatedPreset: TableDatePreset.Last7d,
        },
        customFieldTypes: {
          [documentCustomFieldColumnId(FIELD_ID)]: CustomFieldType.Number,
        },
        extensionFilters: {
          [documentCustomFieldColumnId(FIELD_ID)]: { min: 2, max: 5 },
        },
        sortBy: documentCustomFieldColumnId(FIELD_ID),
      },
      NOW
    );

    expect(query.expression.filters).toEqual([
      {
        field: DocumentListField.Updated,
        operator: ListFilterOperator.IsBetween,
        min: "2026-10-22T18:00:00.000Z",
      },
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`,
        operator: ListFilterOperator.IsBetween,
        min: "2",
        max: "5",
        includeEmpty: true,
      },
    ]);
    expect(query.expression.sorts).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`,
        direction: ListSortDirection.Asc,
      },
    ]);
  });

  it("encodes Date epoch bounds as instants and includes rows without a value", () => {
    const columnId = documentCustomFieldColumnId(FIELD_ID);
    const query = documentsKeysetQuery(
      {
        ...BASE_STATE,
        customFieldTypes: { [columnId]: CustomFieldType.Date },
        extensionFilters: { [columnId]: { min: 1_735_689_600_000 } },
      },
      NOW
    );
    expect(query.expression.filters).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`,
        operator: ListFilterOperator.IsBetween,
        min: "2025-01-01T00:00:00.000Z",
        includeEmpty: true,
      },
    ]);
  });

  it("keeps a custom-field no-value choice beside a selected option", () => {
    const optionId = "00000000-0000-4000-8000-000000000009";
    const query = documentsKeysetQuery(
      {
        ...BASE_STATE,
        extensionFilters: {
          [documentCustomFieldColumnId(FIELD_ID)]: {
            selectedValues: [ARTIFACT_GROUP_NO_VALUE, optionId],
          },
        },
      },
      NOW
    );

    expect(query.expression.filters).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`,
        operator: ListFilterOperator.IsAnyOf,
        values: [optionId],
        includeEmpty: true,
      },
    ]);
  });

  it("holds an unresolved saved label without sending a partial row filter", () => {
    const columnId = documentCustomFieldColumnId(FIELD_ID);
    const query = documentsKeysetQuery(
      {
        ...BASE_STATE,
        customFieldTypes: { [columnId]: CustomFieldType.Reference },
        extensionFilters: { [columnId]: { selectedValues: ["Plan A"] } },
      },
      NOW
    );
    expect(query.unresolved).toBe(true);
    expect(query.expression.filters).toBeUndefined();
  });

  it("keeps known Reference UUIDs while rejecting an unmatched saved label", () => {
    const columnId = documentCustomFieldColumnId(FIELD_ID);
    const id = "00000000-0000-4000-8000-000000000009";
    const base = {
      ...BASE_STATE,
      customFieldTypes: { [columnId]: CustomFieldType.Reference },
      selectedReferenceFieldIds: [FIELD_ID],
      resolvedReferenceValues: { [FIELD_ID]: { [id]: id } },
    };
    const selectedId = documentsKeysetQuery(
      {
        ...base,
        extensionFilters: { [columnId]: { selectedValues: [id] } },
      },
      NOW
    );
    expect(selectedId.expression.filters).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`,
        operator: ListFilterOperator.IsAnyOf,
        values: [id],
      },
    ]);
    const invalidLabel = documentsKeysetQuery(
      {
        ...base,
        extensionFilters: { [columnId]: { selectedValues: ["missing label"] } },
      },
      NOW
    );
    expect(invalidLabel.unresolved).toBe(true);
    expect(invalidLabel.expression.filters).toBeUndefined();
  });
});

describe("ISS-13913 Documents Priority on the keyset arm", () => {
  it("sends a Documents Priority grouping, sort and filter the keyset reads serve", () => {
    const state: DocumentsKeysetViewState = {
      ...BASE_STATE,
      groupBy: "priority",
      sortBy: "priority",
      sortDir: "desc",
      extensionFilters: {
        priority: { selectedValues: [Priority.High, ARTIFACT_GROUP_NO_VALUE] },
      },
    };
    const query = documentsKeysetQuery(state, NOW);
    expect(query.groupBy).toBe(DocumentListField.Priority);
    expect(query.expression.sorts).toEqual([
      { field: DocumentListField.Priority, direction: ListSortDirection.Desc },
    ]);
    expect(query.expression.filters).toEqual([
      {
        field: DocumentListField.Priority,
        operator: ListFilterOperator.IsAnyOf,
        values: [Priority.High],
        includeEmpty: true,
      },
    ]);
  });
});

describe("ISS-13931 Issues keyset query from the shared list controls", () => {
  const ISSUE_STATE: DocumentsKeysetViewState = {
    ...BASE_STATE,
    artifactKind: ArtifactKind.Issue,
  };

  it("keeps an Issue status and drops a Document-only one", () => {
    const query = documentsKeysetQuery(
      {
        ...ISSUE_STATE,
        filters: {
          ...initialArtifactFilters,
          statuses: [
            ARTIFACT_STATUS_DETAIL.IssueTriage,
            ARTIFACT_STATUS_DETAIL.DocumentDrafting,
          ],
        },
      },
      NOW
    );
    expect(query.expression.filters).toEqual([
      {
        field: DocumentListField.StatusKey,
        operator: ListFilterOperator.IsAnyOf,
        values: [ARTIFACT_STATUS_DETAIL.IssueTriage],
      },
    ]);
  });

  it("scopes Mine to the owner on Issues and the creator on Documents", () => {
    const filters = { ...initialArtifactFilters, mineOnly: true };
    expect(
      documentsKeysetQuery({ ...ISSUE_STATE, filters }, NOW)
    ).toMatchObject({ assigneeId: BASE_STATE.currentUserId });
    expect(
      documentsKeysetQuery({ ...ISSUE_STATE, filters }, NOW)
    ).not.toHaveProperty("createdById");
    expect(documentsKeysetQuery({ ...BASE_STATE, filters }, NOW)).toEqual(
      expect.objectContaining({ createdById: BASE_STATE.currentUserId })
    );
  });

  it("sends a Priority column filter's own values, with no-value as empty", () => {
    const query = documentsKeysetQuery(
      {
        ...ISSUE_STATE,
        extensionFilters: {
          priority: {
            selectedValues: [Priority.High, ARTIFACT_GROUP_NO_VALUE],
          },
        },
      },
      NOW
    );
    expect(query.unresolved).toBeUndefined();
    expect(query.expression.filters).toEqual([
      {
        field: DocumentListField.Priority,
        operator: ListFilterOperator.IsAnyOf,
        values: [Priority.High],
        includeEmpty: true,
      },
    ]);
  });

  it.each([
    ["Name", "name", DocumentListField.Title],
    ["Status", "status", DocumentListField.StatusRoot],
    ["Priority", "priority", DocumentListField.Priority],
    ["Stack rank", "stackRank", DocumentListField.StackRank],
    ["Project", "project", DocumentListField.Project],
    ["Tags", "tags", DocumentListField.Tags],
    [
      "a custom field, which its stored definition decides",
      documentCustomFieldColumnId(FIELD_ID),
      `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`,
    ],
  ])(
    "ISS-13707 AC-2 sends the %s sort to the server",
    (_name, sortBy, field) => {
      expect(
        documentsKeysetQuery({ ...ISSUE_STATE, sortBy }, NOW).expression.sorts
      ).toEqual([{ field, direction: ListSortDirection.Asc }]);
    }
  );

  it.each(["comments", "collaborators", "branch"])(
    "ISS-13707 Q-3 sends no sort clause for %s, which the server cannot order by",
    (sortBy) => {
      expect(
        documentsKeysetQuery({ ...ISSUE_STATE, sortBy }, NOW).expression
      ).not.toHaveProperty("sorts");
    }
  );

  it("ISS-13707 AC-10 groups a custom field and the board on the server", () => {
    expect(
      documentsKeysetQuery(
        { ...ISSUE_STATE, groupBy: documentCustomFieldColumnId(FIELD_ID) },
        NOW
      ).groupBy
    ).toBe(`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`);
    expect(
      documentsKeysetQuery(
        { ...ISSUE_STATE, groupBy: "status", layout: "board" },
        NOW
      ).groupBy
    ).toBe(DocumentListField.StatusRoot);
  });
});
