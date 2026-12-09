// @vitest-environment jsdom

import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { ListFilterOperator } from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { documentCustomFieldColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import { useDocumentsKeysetViewReport } from "@repo/app/documents/hooks/use-documents-keyset-view-report";
import {
  type DocumentsKeysetViewState,
  documentsKeysetQuery,
} from "@repo/app/documents/lib/documents-keyset-query";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const ENUM_FIELD_ID = "00000000-0000-4000-8000-000000000001";
const NUMBER_FIELD_ID = "00000000-0000-4000-8000-000000000002";
const DATE_FIELD_ID = "00000000-0000-4000-8000-000000000003";
const HIDDEN_ENUM_FIELD_ID = "00000000-0000-4000-8000-000000000004";
const UNLISTED_ENUM_FIELD_ID = "00000000-0000-4000-8000-000000000005";
const REFERENCE_FIELD_ID = "00000000-0000-4000-8000-000000000006";
const PEOPLE_FIELD_ID = "00000000-0000-4000-8000-000000000007";

describe("D8 Documents facet request production wiring", () => {
  it("resolves a saved Reference label beyond the 500-option cache through the report and query", async () => {
    const onChange =
      vi.fn<(state: DocumentsKeysetViewState | undefined) => void>();
    const columnId = documentCustomFieldColumnId(REFERENCE_FIELD_ID);
    const referenceOptions = Array.from({ length: 501 }, (_, index) => ({
      id: `${String(index).padStart(8, "0")}-0000-4000-8000-000000000001`,
      name: `Plan ${index}`,
    }));
    const selected = referenceOptions[0];
    const controller = reportController({
      [columnId]: { selectedValues: [selected.name] },
    });
    renderHook(() =>
      useDocumentsKeysetViewReport({
        controller,
        currentUserId: "user-1",
        customFields: [
          customField(REFERENCE_FIELD_ID, CustomFieldType.Reference),
        ],
        referenceOptions,
        selectedReferenceFieldIds: [REFERENCE_FIELD_ID],
        resolvedReferenceValues: {
          [REFERENCE_FIELD_ID]: { [selected.name]: selected.id },
        },
        onChange,
        sortBy: null,
        sortDir: "asc",
      })
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const reported = onChange.mock.calls.at(-1)?.[0];
    if (!reported) {
      throw new Error("expected settled Documents state");
    }
    expect(reported.referenceOptions).toHaveLength(500);
    expect(
      documentsKeysetQuery(reported, new Date(0)).expression.filters
    ).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${REFERENCE_FIELD_ID}`,
        operator: ListFilterOperator.IsAnyOf,
        values: [selected.id],
      },
    ]);
  });

  it("holds a saved People label until the roster arrives, then resolves its ID", async () => {
    const onChange =
      vi.fn<(state: DocumentsKeysetViewState | undefined) => void>();
    const columnId = documentCustomFieldColumnId(PEOPLE_FIELD_ID);
    const controller = reportController({
      [columnId]: { selectedValues: ["Sam Chen"] },
    });
    let loading = true;
    let peopleOptions: { id: string; name: string }[] = [];
    const { rerender } = renderHook(() =>
      useDocumentsKeysetViewReport({
        controller,
        currentUserId: "user-1",
        customFields: [customField(PEOPLE_FIELD_ID, CustomFieldType.People)],
        peopleOptions,
        resolutionPending: loading,
        onChange,
        sortBy: null,
        sortDir: "asc",
      })
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const pending = onChange.mock.calls.at(-1)?.[0];
    if (!pending) {
      throw new Error("expected pending Documents state");
    }
    expect(pending.resolutionPending).toBe(true);
    expect(documentsKeysetQuery(pending, new Date(0)).unresolved).toBe(true);
    loading = false;
    peopleOptions = [
      { id: "00000000-0000-4000-8000-000000000008", name: "Sam Chen" },
      { id: "00000000-0000-4000-8000-000000000009", name: "Sam Chen" },
    ];
    rerender();
    const duplicate = onChange.mock.calls.at(-1)?.[0];
    if (!duplicate) {
      throw new Error("expected duplicate-name Documents state");
    }
    expect(documentsKeysetQuery(duplicate, new Date(0)).unresolved).toBe(true);
    expect(
      documentsKeysetQuery(duplicate, new Date(0)).expression.filters
    ).toBeUndefined();
    peopleOptions = [
      { id: "00000000-0000-4000-8000-000000000008", name: "Sam Chen" },
    ];
    rerender();
    const settled = onChange.mock.calls.at(-1)?.[0];
    if (!settled) {
      throw new Error("expected settled Documents state");
    }
    expect(settled.resolutionPending).toBe(false);
    expect(
      documentsKeysetQuery(settled, new Date(0)).expression.filters
    ).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${PEOPLE_FIELD_ID}`,
        operator: ListFilterOperator.IsAnyOf,
        values: [peopleOptions[0].id],
      },
    ]);
  });
  it("retains resolved reference IDs while a changed facet query is pending", async () => {
    const onChange = vi.fn();
    const controller = {
      collapsedGroups: {},
      extensionFilters: {},
      filters: initialArtifactFilters,
      groupBy: "none",
      groupOrder: "asc",
      layout: "list",
      routeRestored: true,
      filterViewModel: {
        additionalFacetGroups: [
          { id: documentCustomFieldColumnId(ENUM_FIELD_ID) },
        ],
      },
      secondaryGroupBy: "none",
      secondaryGroupOrder: "asc",
      showEmptyGroups: false,
      showEmptySubgroups: false,
    } as ArtifactListShellController;
    const reference = {
      id: "00000000-0000-4000-8000-000000000009",
      name: "Plan A",
    };
    let references = [reference];
    const { rerender } = renderHook(() =>
      useDocumentsKeysetViewReport({
        controller,
        currentUserId: "user-1",
        customFields: [],
        referenceOptions: references,
        onChange,
        sortBy: null,
        sortDir: "asc",
      })
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    references = [];
    rerender();
    expect(onChange.mock.calls.at(-1)?.[0]?.referenceOptions).toEqual([
      reference,
    ]);
  });
  it("requests option facets only for searchable discrete fields", async () => {
    const onChange = vi.fn();
    const controller = {
      collapsedGroups: {},
      extensionFilters: {},
      filters: initialArtifactFilters,
      groupBy: "none",
      groupOrder: "asc",
      layout: "list",
      routeRestored: true,
      filterViewModel: {
        additionalFacetGroups: [
          { id: documentCustomFieldColumnId(ENUM_FIELD_ID) },
        ],
      },
      secondaryGroupBy: "none",
      secondaryGroupOrder: "asc",
      showEmptyGroups: false,
      showEmptySubgroups: false,
    } as ArtifactListShellController;

    renderHook(() =>
      useDocumentsKeysetViewReport({
        controller,
        currentUserId: "user-1",
        customFields: [
          customField(ENUM_FIELD_ID, CustomFieldType.Enum),
          customField(NUMBER_FIELD_ID, CustomFieldType.Number),
          customField(DATE_FIELD_ID, CustomFieldType.Date),
          customField(HIDDEN_ENUM_FIELD_ID, CustomFieldType.Enum, false),
          customField(UNLISTED_ENUM_FIELD_ID, CustomFieldType.Enum),
        ],
        onChange,
        sortBy: null,
        sortDir: "asc",
      })
    );

    await waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        facetFields: [`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${ENUM_FIELD_ID}`],
      })
    );
  });

  it("AC-PR-01 carries Number and Date field types from the report into the route expression", async () => {
    const onChange =
      vi.fn<(state: DocumentsKeysetViewState | undefined) => void>();
    const numberColumn = documentCustomFieldColumnId(NUMBER_FIELD_ID);
    const dateColumn = documentCustomFieldColumnId(DATE_FIELD_ID);
    const controller = {
      collapsedGroups: {},
      extensionFilters: {
        [numberColumn]: { min: 2 },
        [dateColumn]: { min: 1_735_689_600_000 },
      },
      filters: initialArtifactFilters,
      groupBy: "none",
      groupOrder: "asc",
      layout: "list",
      routeRestored: true,
      secondaryGroupBy: "none",
      secondaryGroupOrder: "asc",
      showEmptyGroups: false,
      showEmptySubgroups: false,
      filterViewModel: {
        additionalFacetGroups: [
          { id: documentCustomFieldColumnId(ENUM_FIELD_ID) },
        ],
      },
    } as ArtifactListShellController;
    renderHook(() =>
      useDocumentsKeysetViewReport({
        controller,
        currentUserId: "user-1",
        customFields: [
          customField(NUMBER_FIELD_ID, CustomFieldType.Number),
          customField(DATE_FIELD_ID, CustomFieldType.Date),
        ],
        onChange,
        sortBy: null,
        sortDir: "asc",
      })
    );
    await waitFor(() => expect(onChange).toHaveBeenCalled());
    const reported = onChange.mock.calls.at(-1)?.[0];
    if (reported === undefined) {
      throw new Error("expected settled Documents state");
    }
    expect(
      documentsKeysetQuery(reported, new Date("2026-10-29T18:00:00.000Z"))
        .expression.filters
    ).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${NUMBER_FIELD_ID}`,
        operator: ListFilterOperator.IsBetween,
        min: "2",
        includeEmpty: true,
      },
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${DATE_FIELD_ID}`,
        operator: ListFilterOperator.IsBetween,
        min: "2025-01-01T00:00:00.000Z",
        includeEmpty: true,
      },
    ]);
  });
});

function reportController(
  extensionFilters: ArtifactListShellController["extensionFilters"]
): ArtifactListShellController {
  return Object.assign({} as ArtifactListShellController, {
    collapsedGroups: {},
    extensionFilters,
    filters: initialArtifactFilters,
    groupBy: "none",
    groupOrder: "asc",
    layout: "list",
    routeRestored: true,
    filterViewModel: { additionalFacetGroups: [] },
    secondaryGroupBy: "none",
    secondaryGroupOrder: "asc",
    showEmptyGroups: false,
    showEmptySubgroups: false,
  });
}

function customField(
  id: string,
  fieldType: CustomFieldType,
  isSearchable = true
): CustomFieldWithOptions {
  return {
    id,
    organizationId: "org-1",
    name: id,
    description: null,
    fieldType,
    createdById: null,
    createdAt: new Date(0),
    updatedAt: new Date(0),
    precision: null,
    numberFormat: null,
    currencyCode: null,
    customLabel: null,
    customLabelPosition: null,
    isGlobalToOrg: false,
    entityTypes: [CustomFieldEntityType.Document],
    referenceTargetSources: [],
    showInTable: true,
    isSearchable,
    isSortable: true,
    enumOptions: [],
  };
}
