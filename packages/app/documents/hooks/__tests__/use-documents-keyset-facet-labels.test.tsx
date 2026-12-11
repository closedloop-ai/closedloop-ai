// @vitest-environment jsdom

import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_QUERY_MAX_CLAUSES,
  ListFilterOperator,
} from "@repo/api/src/types/list-query-expression";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import { ProjectStatus } from "@repo/api/src/types/project";
import { documentCustomFieldColumnId } from "@repo/app/documents/components/documents-prototype-custom-fields";
import { useDocumentsKeysetFacetLabels } from "@repo/app/documents/hooks/use-documents-keyset-facet-labels";
import { useDocumentsKeysetViewReport } from "@repo/app/documents/hooks/use-documents-keyset-view-report";
import {
  type DocumentsKeysetViewState,
  documentsKeysetQuery,
} from "@repo/app/documents/lib/documents-keyset-query";
import { initialArtifactFilters } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import type { ArtifactListShellController } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { createWrapper } from "@repo/app/shared/test-utils";
import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

const FIELD_ID = "00000000-0000-4000-8000-000000000001";
const TARGET_ID = "00000000-0000-4000-8000-000000000002";
const UUID_SHAPED_VALUE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const mocks = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }));

vi.mock("@repo/app/shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () => ({ post: mocks.post, get: mocks.get }),
}));
vi.mock("@repo/app/tags/hooks/use-tags", () => ({
  tagsListQuery: () => ({ queryKey: ["test-tags"], queryFn: async () => [] }),
}));

const field = {
  id: FIELD_ID,
  organizationId: "org-1",
  name: "Linked plan",
  description: null,
  fieldType: CustomFieldType.Reference,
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
  isSearchable: true,
  isSortable: true,
  enumOptions: [],
} satisfies CustomFieldWithOptions;

describe("Project facet names", () => {
  it("ISS-13931 reads every project status, so an archived project's facet option has its name", async () => {
    const archived = { id: TARGET_ID, name: "Archived project" };
    mocks.get.mockResolvedValue([archived]);
    const { result } = renderHook(
      () =>
        useDocumentsKeysetFacetLabels({
          customFields: [],
          facets: {
            [DocumentListField.Project]: {
              availability: BranchListFacetAvailability.Complete,
              options: [{ value: TARGET_ID, count: 1 }],
            },
          },
          groupBy: "none",
          secondaryGroupBy: "none",
          extensionFilters: {},
        }),
      { wrapper: createWrapper() }
    );
    await waitFor(() => expect(result.current.projects).toEqual([archived]));
    const [route] = mocks.get.mock.calls[0];
    const statuses = new URLSearchParams(route.split("?")[1])
      .get("status")
      ?.split(",");
    expect(statuses).toEqual(
      expect.arrayContaining(Object.values(ProjectStatus))
    );
    expect(statuses).toContain(ProjectStatus.Archived);
  });
});

describe("saved Reference label lookup", () => {
  it("loads a selected Reference name even when the combined saved filters have no facet rows", async () => {
    mocks.post.mockImplementation((_route, body) =>
      Promise.resolve({
        targets: body.fieldId
          ? []
          : [{ id: TARGET_ID, name: "Selected issue" }],
        unresolvable: [],
        labelMatches: [],
        ambiguousLabels: [],
      })
    );
    const { result } = renderHook(
      () =>
        useDocumentsKeysetFacetLabels({
          customFields: [field],
          facets: {},
          groupBy: "none",
          secondaryGroupBy: "none",
          extensionFilters: {
            [documentCustomFieldColumnId(FIELD_ID)]: {
              selectedValues: [TARGET_ID],
            },
          },
        }),
      { wrapper: createWrapper() }
    );
    await waitFor(() =>
      expect(result.current.references).toMatchObject([
        { id: TARGET_ID, name: "Selected issue" },
      ])
    );
    expect(mocks.post).toHaveBeenCalledWith(
      "/custom-fields/references/resolve",
      { targetIds: [TARGET_ID] }
    );
  });
  it("resolves a UUID-shaped display name through exact label evidence", async () => {
    const query = await selectedReferenceQuery(UUID_SHAPED_VALUE, {
      targets: [],
      unresolvable: [UUID_SHAPED_VALUE],
      labelMatches: [{ label: UUID_SHAPED_VALUE, id: TARGET_ID }],
      ambiguousLabels: [],
    });
    expect(query.expression.filters).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`,
        operator: ListFilterOperator.IsAnyOf,
        values: [TARGET_ID],
      },
    ]);
    expect(mocks.post).toHaveBeenCalledWith(
      "/custom-fields/references/resolve",
      {
        targetIds: [UUID_SHAPED_VALUE],
        fieldId: FIELD_ID,
        labels: [UUID_SHAPED_VALUE],
      }
    );
  });

  it("keeps a validated Reference ID when no display name matches it", async () => {
    const query = await selectedReferenceQuery(UUID_SHAPED_VALUE, {
      targets: [{ id: UUID_SHAPED_VALUE }],
      unresolvable: [],
      labelMatches: [],
      ambiguousLabels: [],
    });
    expect(query.expression.filters).toEqual([
      {
        field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`,
        operator: ListFilterOperator.IsAnyOf,
        values: [UUID_SHAPED_VALUE],
      },
    ]);
  });

  it("rejects a UUID that identifies one target but labels another", async () => {
    const query = await selectedReferenceQuery(UUID_SHAPED_VALUE, {
      targets: [{ id: UUID_SHAPED_VALUE }],
      unresolvable: [],
      labelMatches: [{ label: UUID_SHAPED_VALUE, id: TARGET_ID }],
      ambiguousLabels: [],
    });
    expect(query.unresolved).toBe(true);
    expect(query.expression.filters).toBeUndefined();
  });

  it("rejects a UUID whose exact display name is ambiguous", async () => {
    const query = await selectedReferenceQuery(UUID_SHAPED_VALUE, {
      targets: [{ id: UUID_SHAPED_VALUE }],
      unresolvable: [],
      labelMatches: [],
      ambiguousLabels: [UUID_SHAPED_VALUE],
    });
    expect(query.unresolved).toBe(true);
    expect(query.expression.filters).toBeUndefined();
  });
  it("does not issue an unbounded call series for malformed over-wide saved filters", async () => {
    mocks.post.mockClear();
    const fields = Array.from(
      { length: LIST_QUERY_MAX_CLAUSES + 1 },
      (_, index) => ({
        ...field,
        id: `${String(index).padStart(8, "0")}-0000-4000-8000-000000000001`,
      })
    );
    const extensionFilters = Object.fromEntries(
      fields.map((item) => [
        documentCustomFieldColumnId(item.id),
        { selectedValues: ["Plan A"] },
      ])
    );
    const { result } = renderHook(
      () =>
        useDocumentsKeysetFacetLabels({
          customFields: fields,
          facets: undefined,
          groupBy: "none",
          secondaryGroupBy: "none",
          extensionFilters,
        }),
      { wrapper: createWrapper() }
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.selectedReferenceFieldIds).toHaveLength(
      LIST_QUERY_MAX_CLAUSES + 1
    );
    expect(mocks.post).not.toHaveBeenCalled();
  });
  it("resolves the selected label without a current-row facet", async () => {
    mocks.post.mockResolvedValue({
      targets: [],
      unresolvable: [],
      labelMatches: [{ label: "Plan A", id: TARGET_ID }],
      ambiguousLabels: [],
    });
    const { result } = renderHook(
      () =>
        useDocumentsKeysetFacetLabels({
          customFields: [field],
          facets: undefined,
          groups: undefined,
          groupBy: "none",
          secondaryGroupBy: "none",
          extensionFilters: {
            [documentCustomFieldColumnId(FIELD_ID)]: {
              selectedValues: ["Plan A"],
            },
          },
        }),
      { wrapper: createWrapper() }
    );

    await waitFor(() =>
      expect(result.current.resolvedReferenceValues[FIELD_ID]?.["Plan A"]).toBe(
        TARGET_ID
      )
    );
    expect(mocks.post).toHaveBeenCalledWith(
      "/custom-fields/references/resolve",
      {
        targetIds: [],
        fieldId: FIELD_ID,
        labels: ["Plan A"],
      }
    );
    expect(result.current.references).toEqual([]);
    expect(result.current.isLoading).toBe(false);
  });

  it("feeds the exact match through report and query even when current-row facets have no options", async () => {
    mocks.post.mockResolvedValue({
      targets: [],
      unresolvable: [],
      labelMatches: [{ label: "Plan A", id: TARGET_ID }],
      ambiguousLabels: [],
    });
    const onChange =
      vi.fn<(state: DocumentsKeysetViewState | undefined) => void>();
    const controller = Object.assign({} as ArtifactListShellController, {
      collapsedGroups: {},
      extensionFilters: {
        [documentCustomFieldColumnId(FIELD_ID)]: { selectedValues: ["Plan A"] },
      },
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
    renderHook(
      () => {
        const labels = useDocumentsKeysetFacetLabels({
          customFields: [field],
          facets: {},
          groupBy: "none",
          secondaryGroupBy: "none",
          extensionFilters: controller.extensionFilters,
        });
        useDocumentsKeysetViewReport({
          controller,
          currentUserId: "user-1",
          customFields: [field],
          referenceOptions: labels.references,
          selectedReferenceFieldIds: labels.selectedReferenceFieldIds,
          resolvedReferenceValues: labels.resolvedReferenceValues,
          resolutionPending: labels.isLoading,
          onChange,
          sortBy: null,
          sortDir: "asc",
        });
      },
      { wrapper: createWrapper() }
    );

    await waitFor(() => {
      const reported = onChange.mock.calls.at(-1)?.[0];
      if (reported === undefined) {
        throw new Error("expected Documents state");
      }
      expect(reported.resolutionPending).toBe(false);
      expect(
        documentsKeysetQuery(reported, new Date(0)).expression.filters
      ).toEqual([
        {
          field: `${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`,
          operator: ListFilterOperator.IsAnyOf,
          values: [TARGET_ID],
        },
      ]);
    });
  });
});

async function selectedReferenceQuery(value: string, response: unknown) {
  mocks.post.mockReset();
  mocks.post.mockResolvedValue(response);
  const onChange =
    vi.fn<(state: DocumentsKeysetViewState | undefined) => void>();
  const controller = Object.assign({} as ArtifactListShellController, {
    collapsedGroups: {},
    extensionFilters: {
      [documentCustomFieldColumnId(FIELD_ID)]: { selectedValues: [value] },
    },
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
  const { result } = renderHook(
    () => {
      const labels = useDocumentsKeysetFacetLabels({
        customFields: [field],
        facets: undefined,
        groupBy: "none",
        secondaryGroupBy: "none",
        extensionFilters: controller.extensionFilters,
      });
      useDocumentsKeysetViewReport({
        controller,
        currentUserId: "user-1",
        customFields: [field],
        referenceOptions: labels.references,
        selectedReferenceFieldIds: labels.selectedReferenceFieldIds,
        resolvedReferenceValues: labels.resolvedReferenceValues,
        resolutionPending: labels.isLoading,
        onChange,
        sortBy: null,
        sortDir: "asc",
      });
      return labels;
    },
    { wrapper: createWrapper() }
  );
  await waitFor(() => expect(result.current.isLoading).toBe(false));
  const reported = onChange.mock.calls.at(-1)?.[0];
  if (reported === undefined) {
    throw new Error("expected reported Documents state");
  }
  return documentsKeysetQuery(reported, new Date(0));
}
