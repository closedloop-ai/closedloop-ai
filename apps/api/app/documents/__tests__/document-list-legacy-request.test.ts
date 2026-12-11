import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import {
  CustomFieldFilterOperator,
  CustomFieldSortDirection,
} from "@repo/api/src/types/custom-field-list-query";
import { DocumentStatus } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { describe, expect, it } from "vitest";
import {
  documentListLegacyRequest,
  legacyCustomFieldSort,
} from "../document-list-legacy-request";

const ORG_ID = "org-1";

describe("documentListLegacyRequest", () => {
  it("adds no clause for empty sets and drops a blank search", () => {
    const request = documentListLegacyRequest({
      organizationId: ORG_ID,
      status: [],
      priority: [],
      tagIds: [],
      assigneeIds: [],
      search: "   ",
    });

    expect(request.expression).toEqual({
      version: LIST_QUERY_EXPRESSION_VERSION,
    });
    expect(request).not.toHaveProperty("search");
    expect(request.scope.organizationId).toBe(ORG_ID);
  });

  it("carries the creator scope onto the compiled read's scope", () => {
    const request = documentListLegacyRequest({
      organizationId: ORG_ID,
      createdById: "user-1",
    });

    expect(request.scope.createdById).toBe("user-1");
    expect(request.scope.assigneeId).toBeUndefined();
  });

  it("maps set filters, favorites and a trimmed search", () => {
    const request = documentListLegacyRequest({
      organizationId: ORG_ID,
      status: [DocumentStatus.Draft],
      tagIds: ["tag-1"],
      favoritesOnly: true,
      search: "  plan  ",
    });

    expect(request.expression.filters).toEqual([
      {
        field: DocumentListField.Status,
        operator: ListFilterOperator.IsAnyOf,
        values: [DocumentStatus.Draft],
      },
      {
        field: DocumentListField.Tags,
        operator: ListFilterOperator.IsAnyOf,
        values: ["tag-1"],
      },
      {
        field: DocumentListField.Favorites,
        operator: ListFilterOperator.IsNotEmpty,
      },
    ]);
    expect(request.search).toBe("plan");
  });

  it("dedupes owners and folds includeUnassigned into the owner clause", () => {
    const withOwners = documentListLegacyRequest({
      organizationId: ORG_ID,
      assigneeIds: ["u1", "u2", "u1"],
      includeUnassigned: true,
    });
    const unassignedOnly = documentListLegacyRequest({
      organizationId: ORG_ID,
      includeUnassigned: true,
    });

    expect(withOwners.expression.filters).toEqual([
      {
        field: DocumentListField.Owner,
        operator: ListFilterOperator.IsAnyOf,
        values: ["u1", "u2"],
        includeEmpty: true,
      },
    ]);
    expect(unassignedOnly.expression.filters).toEqual([
      { field: DocumentListField.Owner, operator: ListFilterOperator.IsEmpty },
    ]);
  });

  it("maps each date window field to its own list field", () => {
    const from = new Date("2026-10-01T00:00:00.000Z");
    const to = new Date("2026-10-08T00:00:00.000Z");

    const created = documentListLegacyRequest({
      organizationId: ORG_ID,
      dateWindow: { field: ArtifactDateField.CreatedAt, from, to },
    });
    const updated = documentListLegacyRequest({
      organizationId: ORG_ID,
      dateWindow: { field: ArtifactDateField.UpdatedAt, from, to },
    });

    expect(created.expression.filters).toEqual([
      {
        field: DocumentListField.Created,
        operator: ListFilterOperator.IsBetween,
        min: from.toISOString(),
        max: to.toISOString(),
      },
    ]);
    expect(updated.expression.filters?.[0]?.field).toBe(
      DocumentListField.Updated
    );
  });

  it("maps custom-field facets to prefixed fields", () => {
    const request = documentListLegacyRequest({
      organizationId: ORG_ID,
      customFieldFilters: [
        {
          fieldId: "f1",
          operator: CustomFieldFilterOperator.IsAnyOf,
          values: ["a"],
        },
        { fieldId: "f2", operator: CustomFieldFilterOperator.IsEmpty },
      ],
    });

    expect(request.expression.filters).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}f1`,
        operator: ListFilterOperator.IsAnyOf,
        values: ["a"],
      },
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}f2`,
        operator: CustomFieldFilterOperator.IsEmpty,
      },
    ]);
  });

  it("lets a custom-field sort take precedence over the legacy sort", () => {
    const sort = {
      key: AssignedTreeSortKey.Assignee,
      direction: AssignedTreeSortDirection.Desc,
    };

    const legacyOnly = documentListLegacyRequest({
      organizationId: ORG_ID,
      sort,
    });
    const both = documentListLegacyRequest({
      organizationId: ORG_ID,
      sort,
      customFieldSort: {
        fieldId: "f1",
        direction: CustomFieldSortDirection.Desc,
      },
    });

    expect(legacyOnly.expression.sorts).toEqual([
      {
        field: DocumentListField.Owner,
        direction: AssignedTreeSortDirection.Desc,
      },
    ]);
    expect(both.expression.sorts).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}f1`,
        direction: CustomFieldSortDirection.Desc,
      },
    ]);
  });
});

describe("legacyCustomFieldSort", () => {
  it("ascends when no direction is stated and is absent without a field", () => {
    expect(legacyCustomFieldSort("f1", undefined)).toEqual({
      fieldId: "f1",
      direction: CustomFieldSortDirection.Asc,
    });
    expect(
      legacyCustomFieldSort(undefined, CustomFieldSortDirection.Desc)
    ).toBe(undefined);
  });
});
