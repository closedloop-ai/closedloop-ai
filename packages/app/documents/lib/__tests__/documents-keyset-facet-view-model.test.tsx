// @vitest-environment jsdom

import {
  ARTIFACT_STATUS_DETAIL,
  ARTIFACT_STATUS_ROOT,
} from "@repo/api/src/types/artifact-status";
import { BranchListFacetAvailability } from "@repo/api/src/types/branch-list-contract";
import {
  type CustomFieldReferenceTarget,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import type { ListFacetCounts } from "@repo/api/src/types/list-page-contract";
import { LIST_QUERY_CUSTOM_FIELD_PREFIX } from "@repo/api/src/types/list-query-fields";
import type { Tag } from "@repo/api/src/types/tag";
import { ISSUE_PROJECT_COLUMN_ID } from "@repo/app/artifacts/components/artifact-list-model";
import { referenceFacetIds } from "@repo/app/documents/hooks/use-documents-keyset-facet-labels";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import {
  buildFilterController,
  buildFilterViewModel,
  initialArtifactFilters,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import {
  ArtifactKind,
  genericArtifacts,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  ISSUE_STATUS_FACET_SERVER_ORDER,
  ISSUE_STATUS_KEYS_DETAILS_BESIDE_ROOTS,
  statusFacets,
} from "@repo/app/shared/components/generic-artifact-surface/testing/status-filter-facets";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import {
  openIssueStatusSubmenu,
  statusSubmenuRows,
} from "@repo/app/test/mocks/status-filter-submenu";
import { ActiveFiltersBar } from "@repo/design-system/components/ui/active-filters-bar";
import { FilterPopover } from "@repo/design-system/components/ui/filter-popover";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/table-filters";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { documentsKeysetFacetViewModel } from "../documents-keyset-facet-view-model";

const FIELD_ID = "00000000-0000-4000-8000-000000000001";
const REFERENCE_FIELD_ID = "00000000-0000-4000-8000-000000000002";
const PEOPLE_FIELD_ID = "00000000-0000-4000-8000-000000000003";
const OWNER_ID = "00000000-0000-4000-8000-000000000004";
const TARGET_ID = "00000000-0000-4000-8000-000000000005";
const TAG_ID = "00000000-0000-4000-8000-000000000006";
const SECOND_OWNER_ID = "00000000-0000-4000-8000-000000000007";
const fields = [
  {
    id: FIELD_ID,
    fieldType: CustomFieldType.Enum,
    enumOptions: [{ id: "option-1", name: "Approved" }],
  },
  {
    id: REFERENCE_FIELD_ID,
    fieldType: CustomFieldType.Reference,
    enumOptions: [],
  },
  {
    id: PEOPLE_FIELD_ID,
    fieldType: CustomFieldType.People,
    enumOptions: [],
  },
] as CustomFieldWithOptions[];
const base = {
  ...buildFilterViewModel([]),
  additionalFacetGroups: fields.map((field) => ({
    id: `custom-${field.id}`,
    label: field.id,
    options: [],
    selectedValues: [],
    onToggle: vi.fn(),
  })),
};
const COMPLETE = BranchListFacetAvailability.Complete;
const facets: ListFacetCounts = {
  [DocumentListField.Owner]: {
    availability: COMPLETE,
    options: [
      { value: OWNER_ID, count: 3 },
      { value: null, count: 1 },
    ],
  },
  [DocumentListField.StatusKey]: {
    availability: COMPLETE,
    options: [{ value: ARTIFACT_STATUS_ROOT.InReview, count: 2 }],
  },
  [DocumentListField.Tags]: {
    availability: COMPLETE,
    options: [{ value: TAG_ID, count: 4 }],
  },
  [`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${FIELD_ID}`]: {
    availability: COMPLETE,
    options: [{ value: "option-1", count: 2 }],
  },
  [`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${REFERENCE_FIELD_ID}`]: {
    availability: COMPLETE,
    options: [{ value: TARGET_ID, count: 1 }],
  },
  [`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${PEOPLE_FIELD_ID}`]: {
    availability: COMPLETE,
    options: [{ value: OWNER_ID, count: 2 }],
  },
};

describe("D8 Documents paged filter options", () => {
  it("AC-002 AC-007 omits an Issue-only facet even when a mixed server response includes one", () => {
    const model = documentsKeysetFacetViewModel({
      base,
      customFields: fields,
      facets: {
        [DocumentListField.StatusKey]: {
          availability: COMPLETE,
          options: [
            { value: ARTIFACT_STATUS_DETAIL.IssueTriage, count: 4 },
            { value: ARTIFACT_STATUS_DETAIL.DocumentDrafting, count: 2 },
          ],
        },
      },
      references: [],
      tags: [],
      users: [],
    });
    expect(
      model.statusOptions?.map((option) => [option.id, option.count])
    ).toEqual([[ARTIFACT_STATUS_DETAIL.DocumentDrafting, 2]]);
  });

  it("keeps selected saved Parent Issue and Reviewers names when their combined read has zero rows", () => {
    const selectedBase = {
      ...base,
      additionalFacetGroups: [
        {
          id: `custom-${REFERENCE_FIELD_ID}`,
          label: "Parent Issue",
          options: [],
          selectedValues: [TARGET_ID],
          onToggle: vi.fn(),
        },
        {
          id: `custom-${PEOPLE_FIELD_ID}`,
          label: "Reviewers",
          options: [],
          selectedValues: [OWNER_ID],
          onToggle: vi.fn(),
        },
      ],
    };
    const model = documentsKeysetFacetViewModel({
      base: selectedBase,
      customFields: fields,
      facets: {
        [`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${REFERENCE_FIELD_ID}`]: {
          availability: COMPLETE,
          options: [],
        },
        [`${LIST_QUERY_CUSTOM_FIELD_PREFIX}${PEOPLE_FIELD_ID}`]: {
          availability: COMPLETE,
          options: [],
        },
      },
      references: [
        { id: TARGET_ID, name: "Selected issue" } as CustomFieldReferenceTarget,
      ],
      tags: [],
      users: [{ id: OWNER_ID, name: "Jordan Avery" }],
    });
    render(
      <ActiveFiltersBar
        controller={buildFilterController(initialArtifactFilters, vi.fn())}
        viewModel={model}
      />
    );
    expect(screen.getByText("Parent Issue: Selected issue")).toBeVisible();
    expect(screen.getByText("Reviewers: Jordan Avery")).toBeVisible();
  });
  it("ISS-13111 resolves non-searchable Reference group headers at both levels before rows load", () => {
    const secondReferenceId = "00000000-0000-4000-8000-000000000008";
    const secondTargetId = "00000000-0000-4000-8000-000000000009";
    const ids = referenceFacetIds(
      undefined,
      [
        {
          id: REFERENCE_FIELD_ID,
          fieldType: CustomFieldType.Reference,
          isSearchable: false,
        },
        {
          id: secondReferenceId,
          fieldType: CustomFieldType.ReferenceMulti,
          isSearchable: false,
        },
      ] as CustomFieldWithOptions[],
      {
        groups: [
          {
            key: TARGET_ID,
            count: 2,
            subgroups: [{ key: secondTargetId, count: 2 }],
          },
        ],
        groupBy: `custom-${REFERENCE_FIELD_ID}`,
        secondaryGroupBy: `custom-${secondReferenceId}`,
      }
    );

    expect(ids).toEqual([TARGET_ID, secondTargetId]);
  });

  it("uses all server facet values and labels IDs from user, tag, option and reference data", () => {
    const model = documentsKeysetFacetViewModel({
      base,
      customFields: fields,
      facets,
      references: [
        { id: TARGET_ID, name: "Linked plan" } as CustomFieldReferenceTarget,
      ],
      tags: [{ id: TAG_ID, name: "Research" } as Tag],
      users: [{ id: OWNER_ID, name: "Sam Chen" }],
    });

    expect(model.teamMembers).toEqual([
      { id: OWNER_ID, label: "Sam Chen", count: 3 },
      {
        id: ARTIFACT_GROUP_NO_VALUE,
        label: UNASSIGNED_ASSIGNEE_LABEL,
        count: 1,
      },
    ]);
    expect(model.statusOptions).toMatchObject([
      { id: ARTIFACT_STATUS_ROOT.InReview, count: 2 },
    ]);
    expect(model.tagOptions).toEqual([
      { id: TAG_ID, label: "Research", count: 4 },
    ]);
    expect(
      model.additionalFacetGroups?.map((group) => {
        if (group.kind === "range") {
          return [];
        }
        return group.options.map((option) => [option.id, option.label]);
      })
    ).toEqual([
      [["option-1", "Approved"]],
      [[TARGET_ID, "Linked plan"]],
      [[OWNER_ID, "Sam Chen"]],
    ]);
  });

  it("returns the Issues options unchanged when no server facets are supplied", () => {
    expect(
      documentsKeysetFacetViewModel({
        base,
        customFields: fields,
        facets: undefined,
        references: [],
        tags: [],
        users: [],
      })
    ).toBe(base);
  });

  it("does not turn an unavailable server facet into a false empty menu", () => {
    const model = documentsKeysetFacetViewModel({
      base,
      customFields: fields,
      facets: {
        [DocumentListField.Owner]: {
          availability: BranchListFacetAvailability.Unavailable,
          options: [],
        },
      },
      references: [],
      tags: [],
      users: [],
    });

    expect(model.teamMembers).toBe(base.teamMembers);
  });

  it("lists every owner the server facet counts, matching a whole-population menu, when most matching rows are beyond page one", () => {
    const template = genericArtifacts[0]!;
    const fullPopulation = [
      ...Array.from({ length: 3 }, (_, index) => ({
        ...template,
        id: `sam-${index}`,
        owner: "Sam Chen",
        ownerId: OWNER_ID,
      })),
      ...Array.from({ length: 2 }, (_, index) => ({
        ...template,
        id: `pascoe-${index}`,
        owner: "Pascoe Birchall",
        ownerId: SECOND_OWNER_ID,
      })),
    ];
    const pageOne = fullPopulation.slice(0, 2);
    const completeRead = buildFilterViewModel(fullPopulation);
    const pageOnly = buildFilterViewModel(pageOne);
    const paged = documentsKeysetFacetViewModel({
      base: { ...pageOnly, additionalFacetGroups: [] },
      customFields: [],
      facets: {
        [DocumentListField.Owner]: {
          availability: COMPLETE,
          options: [
            { value: OWNER_ID, count: 3 },
            { value: SECOND_OWNER_ID, count: 2 },
          ],
        },
      },
      references: [],
      tags: [],
      users: [
        { id: OWNER_ID, name: "Sam Chen" },
        { id: SECOND_OWNER_ID, name: "Pascoe Birchall" },
      ],
    });

    expect(pageOnly.teamMembers.map((option) => option.id)).toEqual([OWNER_ID]);
    expect(paged.teamMembers.map(({ id, label }) => ({ id, label }))).toEqual(
      completeRead.teamMembers.map(({ id, label }) => ({ id, label }))
    );
    const labels = paged.labels;
    if (!labels) {
      throw new Error("Expected the Documents filter labels");
    }

    render(
      <FilterPopover
        controller={buildFilterController(initialArtifactFilters, vi.fn())}
        viewModel={paged}
      />
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: labels.filterButton,
      })
    );
    fireEvent.pointerDown(
      screen.getByRole("button", {
        name: labels.addFilter ?? TABLE_FILTER_DEFAULT_LABELS.addFilter,
      }),
      { button: 0, ctrlKey: false, pointerType: "mouse" }
    );
    fireEvent.keyDown(
      screen.getByRole("menuitem", {
        name: labels.assignee,
      }),
      { key: "ArrowRight" }
    );

    expect(screen.getByText("Sam Chen")).toBeInTheDocument();
    expect(screen.getByText("Pascoe Birchall")).toBeInTheDocument();
  });
});

describe("ISS-13931 Issues Project filter options", () => {
  const LOADED_PROJECT_ID = "00000000-0000-4000-8000-000000000008";
  const LATER_PROJECT_ID = "00000000-0000-4000-8000-000000000009";

  it("offers every project the server facet counts, not only those on loaded rows", () => {
    const model = documentsKeysetFacetViewModel({
      artifactKind: ArtifactKind.Issue,
      base: {
        ...buildFilterViewModel([]),
        additionalFacetGroups: [
          {
            id: ISSUE_PROJECT_COLUMN_ID,
            label: ISSUE_PROJECT_COLUMN_ID,
            options: [{ id: LOADED_PROJECT_ID, label: "Apollo" }],
            selectedValues: [],
            onToggle: vi.fn(),
          },
        ],
      },
      customFields: [],
      facets: {
        [DocumentListField.Project]: {
          availability: COMPLETE,
          options: [
            { value: LOADED_PROJECT_ID, count: 2 },
            { value: LATER_PROJECT_ID, count: 5 },
            { value: null, count: 1 },
          ],
        },
      },
      projects: [
        { id: LOADED_PROJECT_ID, name: "Apollo" },
        { id: LATER_PROJECT_ID, name: "Borealis" },
      ],
      references: [],
      tags: [],
      users: [],
    });

    const [group] = model.additionalFacetGroups;
    expect(group?.kind === "range" ? [] : group?.options).toEqual([
      { id: LOADED_PROJECT_ID, label: "Apollo", count: 2 },
      { id: LATER_PROJECT_ID, label: "Borealis", count: 5 },
      {
        id: ARTIFACT_GROUP_NO_VALUE,
        label: ARTIFACT_GROUP_NO_VALUE,
        count: 1,
      },
    ]);
  });
});

describe("ISS-14755 Issues Status filter order", () => {
  const issueStatusModel = () =>
    documentsKeysetFacetViewModel({
      artifactKind: ArtifactKind.Issue,
      base: { ...buildFilterViewModel([]), additionalFacetGroups: [] },
      customFields: [],
      facets: statusFacets(ISSUE_STATUS_FACET_SERVER_ORDER),
      references: [],
      tags: [],
      users: [],
    });

  it("AC-1 AC-5 (counts) moves each Issues Status detail to just after its own root, contiguous under it, and keeps the server's root order and every server count", () => {
    const model = issueStatusModel();

    expect(model.statusOptions?.map((option) => option.id)).toEqual(
      ISSUE_STATUS_KEYS_DETAILS_BESIDE_ROOTS
    );
    expect(
      new Map(model.statusOptions?.map((option) => [option.id, option.count]))
    ).toEqual(
      new Map(
        ISSUE_STATUS_FACET_SERVER_ORDER.map((option) => [
          option.value,
          option.count,
        ])
      )
    );
  });

  it("AC-5 (counts) leaves a detail whose root the facet lacks where the server put it, with its server count", () => {
    const model = documentsKeysetFacetViewModel({
      artifactKind: ArtifactKind.Issue,
      base: { ...buildFilterViewModel([]), additionalFacetGroups: [] },
      customFields: [],
      facets: {
        [DocumentListField.StatusKey]: {
          availability: COMPLETE,
          options: [
            { value: ARTIFACT_STATUS_ROOT.Done, count: 7 },
            { value: ARTIFACT_STATUS_DETAIL.IssueBlocked, count: 5 },
            { value: ARTIFACT_STATUS_DETAIL.IssueTriage, count: 2 },
            { value: ARTIFACT_STATUS_ROOT.Todo, count: 1 },
          ],
        },
      },
      references: [],
      tags: [],
      users: [],
    });

    expect(
      model.statusOptions?.map((option) => [option.id, option.count])
    ).toEqual([
      [ARTIFACT_STATUS_ROOT.Done, 7],
      [ARTIFACT_STATUS_DETAIL.IssueBlocked, 5],
      [ARTIFACT_STATUS_ROOT.Todo, 1],
      [ARTIFACT_STATUS_DETAIL.IssueTriage, 2],
    ]);
  });

  it("AC-4 renders the Issues Status submenu with each detail just after its root, and the keyboard walks it in that order", async () => {
    const model = issueStatusModel();
    const filterButtonName = model.labels?.filterButton;
    if (!filterButtonName) {
      throw new Error("Expected the list's Filters label");
    }
    render(
      <FilterPopover
        controller={buildFilterController(initialArtifactFilters, vi.fn())}
        viewModel={model}
      />
    );
    const { rowFor, rows, walkWithArrowDown } = statusSubmenuRows(
      await openIssueStatusSubmenu(filterButtonName)
    );

    // Accessible (DOM) order, which is also the visual order of a menu.
    expect(rows).toEqual(ISSUE_STATUS_KEYS_DETAILS_BESIDE_ROOTS.map(rowFor));
    expect(await walkWithArrowDown()).toEqual(
      ISSUE_STATUS_KEYS_DETAILS_BESIDE_ROOTS.map(rowFor)
    );
  });
});

// Daveth Oakhurst, 2026-11-30 ("yes marisol's order"): these cases replace the
// ISS-14755 Documents scope-ruling case; the Issues cases above stand.
describe("ISS-14768 Documents status parents (ruling: Marisol Ashgrove, 2026-11-29)", () => {
  const valueOrdered = [
    { value: ARTIFACT_STATUS_ROOT.Canceled, count: 1 },
    { value: ARTIFACT_STATUS_DETAIL.DocumentApproved, count: 2 },
    { value: ARTIFACT_STATUS_DETAIL.DocumentDrafting, count: 3 },
    { value: ARTIFACT_STATUS_DETAIL.DocumentExecuted, count: 1 },
    { value: ARTIFACT_STATUS_DETAIL.DocumentSuperseded, count: 1 },
    { value: ARTIFACT_STATUS_ROOT.Done, count: 3 },
    { value: ARTIFACT_STATUS_ROOT.InProgress, count: 3 },
  ];

  function statusIds(
    artifactKind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue
  ) {
    return documentsKeysetFacetViewModel({
      artifactKind,
      base,
      customFields: fields,
      facets: {
        [DocumentListField.StatusKey]: {
          availability: COMPLETE,
          options: valueOrdered,
        },
      },
      references: [],
      tags: [],
      users: [],
    }).statusOptions?.map((option) => [option.id, option.count]);
  }

  it("lists each served Documents root immediately above its own details, with the server's counts", () => {
    expect(statusIds(ArtifactKind.Document)).toEqual([
      [ARTIFACT_STATUS_ROOT.InProgress, 3],
      [ARTIFACT_STATUS_DETAIL.DocumentDrafting, 3],
      [ARTIFACT_STATUS_ROOT.Done, 3],
      [ARTIFACT_STATUS_DETAIL.DocumentApproved, 2],
      [ARTIFACT_STATUS_DETAIL.DocumentExecuted, 1],
      [ARTIFACT_STATUS_ROOT.Canceled, 1],
      [ARTIFACT_STATUS_DETAIL.DocumentSuperseded, 1],
    ]);
  });

  it("leaves the Issues facet in the server's order", () => {
    expect(statusIds(ArtifactKind.Issue)?.map(([id]) => id)).toEqual([
      ARTIFACT_STATUS_ROOT.Canceled,
      ARTIFACT_STATUS_ROOT.Done,
      ARTIFACT_STATUS_ROOT.InProgress,
    ]);
  });
});
