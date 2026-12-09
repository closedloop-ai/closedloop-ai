import {
  ARTIFACT_STATUS_ROOT,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import {
  DOCUMENT_STATUS_MAPPING,
  ISSUE_STATUS_MAPPING,
} from "@repo/api/src/types/artifact-status-mapping";
import { Priority } from "@repo/api/src/types/common";
import {
  CustomFieldEntityType,
  type CustomFieldReferenceTarget,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { IssueStatus } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_PAGE_EMPTY_GROUP_KEY,
  type ListGroupHeader,
} from "@repo/api/src/types/list-page-contract";
import {
  artifactPriorityColumn,
  issuesPrototypeColumns,
} from "@repo/app/artifacts/components/artifact-list-model";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { artifactRouteGrouping } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-route-state";
import {
  ArtifactKind,
  type GenericArtifact,
  genericArtifacts,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import {
  activePagedListCells,
  pagedListCellId as documentsKeysetCellId,
} from "@repo/app/shared/hooks/use-paged-list-cells";
import type { PagedListCellState } from "@repo/app/shared/lib/paged-list-source";
import { tableGroupingAxisKey } from "@repo/app/shared/lib/table-collapsed-groups";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { TableGroupOrder } from "@repo/design-system/components/ui/table-toolbar-model";
import { PRIORITY_LABELS } from "@repo/design-system/lib/priority-order";
import { describe, expect, it, vi } from "vitest";
import {
  buildDocumentsKeysetGroups,
  documentsKeysetGroupLabels,
} from "../documents-keyset-groups";

const row = { ...genericArtifacts[0]!, id: "doc-1" };
const cell: PagedListCellState<DocumentWithProject> = {
  items: [{ id: "doc-1" } as DocumentWithProject],
  pageCount: 1,
  hasNextPage: true,
  isFetching: false,
  isFetchingNextPage: false,
  isLoading: false,
  isError: false,
  fetchNextPage: vi.fn(),
  refetch: vi.fn(),
};

describe("Design A grouped Documents projection", () => {
  it("AC-5 derives every Documents board lane from document status roots", () => {
    const expectedRoots = new Set(
      Object.values(DOCUMENT_STATUS_MAPPING).map((status) => status.root)
    );
    const labels = documentsKeysetGroupLabels({
      field: "status",
      artifacts: [],
      documents: [],
      customFields: [],
      users: [],
    });
    const lanes = buildDocumentsKeysetGroups({
      headers: [],
      cells: {},
      artifactsById: new Map(),
      primaryLabels: labels,
      secondaryLabels: [],
      showEmptyGroups: true,
      showEmptySubgroups: false,
    });

    expect(lanes.map((lane) => lane.key)).toEqual([...expectedRoots]);
    expect(lanes.map((lane) => lane.key)).not.toContain(
      ARTIFACT_STATUS_ROOT.Todo
    );
    expect(ISSUE_STATUS_MAPPING[IssueStatus.Todo].root).toBe(
      ARTIFACT_STATUS_ROOT.Todo
    );
  });

  it("ISS-13111 keeps the unknown status band absent without unknown evidence", () => {
    const labels = documentsKeysetGroupLabels({
      field: "status",
      artifacts: [],
      documents: [],
      customFields: [],
      users: [],
    });

    expect(
      labels.some((label) => label.key === DISPLAYED_ARTIFACT_STATUS.Unknown)
    ).toBe(false);
    expect(
      documentsKeysetGroupLabels({
        field: "status",
        artifacts: [],
        documents: [],
        customFields: [],
        includeUnknownStatus: true,
        users: [],
      }).some((label) => label.key === DISPLAYED_ARTIFACT_STATUS.Unknown)
    ).toBe(true);
  });

  it("keeps exact parent and cell counts when only one row is loaded", () => {
    const groups = buildDocumentsKeysetGroups({
      headers: [
        {
          key: "done",
          count: 5,
          subgroups: [
            { key: "owner-1", count: 3 },
            { key: null, count: 2 },
          ],
        },
      ],
      cells: {
        [documentsKeysetCellId("done", "owner-1")]: cell,
      },
      artifactsById: new Map([["doc-1", row]]),
      primaryLabels: [{ key: "done", label: "Done" }],
      secondaryLabels: [
        { key: "owner-1", label: "Sam Chen" },
        { key: ARTIFACT_GROUP_NO_VALUE, label: "Unassigned" },
      ],
      showEmptyGroups: false,
      showEmptySubgroups: true,
    });

    expect(groups).toMatchObject([
      {
        key: "done",
        label: "Done",
        count: 5,
        items: [{ id: "doc-1" }],
        subgroups: [
          {
            key: "owner-1",
            label: "Sam Chen",
            count: 3,
            items: [{ id: "doc-1" }],
          },
          {
            key: ARTIFACT_GROUP_NO_VALUE,
            label: "Unassigned",
            count: 2,
            items: [],
          },
        ],
      },
    ]);
  });

  it("keeps server parent and subgroup order while every cell is only partially loaded", () => {
    const secondRow = { ...row, id: "doc-2" };
    const groups = buildDocumentsKeysetGroups({
      headers: [
        {
          key: "review",
          count: 8,
          subgroups: [
            { key: "owner-2", count: 6 },
            { key: "owner-1", count: 2 },
          ],
        },
        {
          key: "done",
          count: 5,
          subgroups: [{ key: "owner-1", count: 5 }],
        },
      ],
      cells: {
        [documentsKeysetCellId("review", "owner-2")]: cell,
        [documentsKeysetCellId("done", "owner-1")]: {
          ...cell,
          items: [{ id: "doc-2" } as DocumentWithProject],
        },
      },
      artifactsById: new Map([
        ["doc-1", row],
        ["doc-2", secondRow],
      ]),
      primaryLabels: [
        { key: "done", label: "Done" },
        { key: "review", label: "In review" },
      ],
      secondaryLabels: [
        { key: "owner-1", label: "Sam Chen" },
        { key: "owner-2", label: "Pascoe Birchall" },
      ],
      showEmptyGroups: false,
      showEmptySubgroups: false,
    });

    expect(
      groups.map((group) => [
        group.key,
        group.count,
        group.items.length,
        group.subgroups?.map((subgroup) => [
          subgroup.key,
          subgroup.count,
          subgroup.items.length,
        ]),
      ])
    ).toEqual([
      [
        "review",
        8,
        1,
        [
          ["owner-2", 6, 1],
          ["owner-1", 2, 0],
        ],
      ],
      ["done", 5, 1, [["owner-1", 5, 1]]],
    ]);
  });

  it("synthesizes an empty subgroup but never a row for it", () => {
    const groups = buildDocumentsKeysetGroups({
      headers: [
        {
          key: "done",
          count: 1,
          subgroups: [{ key: "owner-1", count: 1 }],
        },
      ],
      cells: {},
      artifactsById: new Map(),
      primaryLabels: [{ key: "done", label: "Done" }],
      secondaryLabels: [
        { key: "owner-1", label: "Sam Chen" },
        { key: "owner-2", label: "Pascoe Birchall" },
      ],
      showEmptyGroups: false,
      showEmptySubgroups: true,
    });

    expect(groups[0]?.subgroups?.map((subgroup) => subgroup.count)).toEqual([
      1, 0,
    ]);
    expect(groups[0]?.subgroups?.[1]?.items).toEqual([]);
  });

  it("asks for no collapsed or zero-count cell and keeps null keys distinct", () => {
    const headers = [
      {
        key: "done",
        count: 2,
        subgroups: [
          { key: "owner-1", count: 2 },
          { key: null, count: 0 },
        ],
      },
      { key: null, count: 1, subgroups: [{ key: null, count: 1 }] },
    ];
    const open = activePagedListCells({
      collapsedGroups: {},
      groupBy: "status",
      secondaryGroupBy: "owner",
      groupOrder: "custom",
      secondaryGroupOrder: "asc",
      groups: headers,
    });
    expect(open.map((item) => item.id)).toEqual([
      documentsKeysetCellId("done", "owner-1"),
      documentsKeysetCellId(null, null),
    ]);
    expect(documentsKeysetCellId("a/b", "c")).not.toBe(
      documentsKeysetCellId("a", "b/c")
    );
    expect(
      open.find((item) => item.groupKey === null)?.secondaryGroupKey
    ).toBeNull();
    expect(LIST_PAGE_EMPTY_GROUP_KEY).not.toBe(ARTIFACT_GROUP_NO_VALUE);
  });

  it("labels custom enum and reference keys from field and target records", () => {
    const enumId = "00000000-0000-4000-8000-000000000001";
    const referenceId = "00000000-0000-4000-8000-000000000002";
    const fields = [
      {
        id: enumId,
        fieldType: CustomFieldType.Enum,
        enumOptions: [{ id: "option-1", name: "Approved" }],
      },
      {
        id: referenceId,
        fieldType: CustomFieldType.Reference,
        enumOptions: [],
      },
    ] as CustomFieldWithOptions[];
    const documents = [
      {
        id: "doc-1",
        customFields: [
          {
            customFieldId: referenceId,
            referenceValues: [{ id: "target-1", name: "Linked plan" }],
          },
        ],
      },
    ] as DocumentWithProject[];
    const labels = (field: string) =>
      documentsKeysetGroupLabels({
        field,
        artifacts: [row],
        documents,
        customFields: fields,
        users: [{ id: "user-1", name: "Sam Chen" }],
      });

    expect(labels(`custom-${enumId}`)).toContainEqual({
      key: "option-1",
      label: "Approved",
    });
    expect(labels(`custom-${referenceId}`)).toContainEqual({
      key: "target-1",
      label: "Linked plan",
    });
    expect(labels("owner")).toContainEqual({
      key: "user-1",
      label: "Sam Chen",
    });
  });

  it("orders server headers and synthesized empty cells by both selected group orders", () => {
    const groups = buildDocumentsKeysetGroups({
      headers: [
        {
          key: "review",
          count: 2,
          subgroups: [
            { key: "owner-2", count: 1 },
            { key: "owner-1", count: 1 },
          ],
        },
        { key: "done", count: 1, subgroups: [{ key: "owner-2", count: 1 }] },
      ],
      cells: {},
      artifactsById: new Map(),
      primaryLabels: [
        { key: "done", label: "Done" },
        { key: "review", label: "In review" },
        { key: "todo", label: "Todo" },
      ],
      secondaryLabels: [
        { key: "owner-1", label: "Sam Chen" },
        { key: "owner-2", label: "Pascoe Birchall" },
      ],
      showEmptyGroups: true,
      showEmptySubgroups: true,
      groupOrder: TableGroupOrder.Custom,
      secondaryGroupOrder: TableGroupOrder.Custom,
    });

    expect(groups.map((group) => group.key)).toEqual([
      "done",
      "review",
      "todo",
    ]);
    expect(groups[0]?.subgroups?.map((subgroup) => subgroup.key)).toEqual([
      "owner-1",
      "owner-2",
    ]);
    expect(groups[1]?.subgroups?.map((subgroup) => subgroup.key)).toEqual([
      "owner-1",
      "owner-2",
    ]);
  });

  it("has one Unassigned owner definition and no fixture people without loaded rows", () => {
    expect(
      documentsKeysetGroupLabels({
        field: "owner",
        artifacts: [],
        documents: [],
        customFields: [],
        users: [],
      })
    ).toEqual([{ key: ARTIFACT_GROUP_NO_VALUE, label: "Unassigned" }]);
  });

  it("ISS-13111 labels an owner missing from the org directory from its loaded row", () => {
    expect(
      documentsKeysetGroupLabels({
        field: "owner",
        artifacts: [{ ...row, ownerId: "former-user", owner: "Former User" }],
        documents: [],
        customFields: [],
        users: [],
      })
    ).toContainEqual({ key: "former-user", label: "Former User" });
  });

  it("labels a reference header before its first cell row loads", () => {
    const fieldId = "00000000-0000-4000-8000-000000000007";
    expect(
      documentsKeysetGroupLabels({
        field: `custom-${fieldId}`,
        artifacts: [],
        documents: [],
        customFields: [
          {
            id: fieldId,
            organizationId: "org-1",
            name: "Reference",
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
          } satisfies CustomFieldWithOptions,
        ],
        references: [
          { id: "target-1", name: "Linked plan" } as CustomFieldReferenceTarget,
        ],
        users: [],
      })
    ).toContainEqual({ key: "target-1", label: "Linked plan" });
  });
});

describe("ISS-13931 Issues keyset group labels", () => {
  it("names status groups from the Issue vocabulary", () => {
    const issueLabels = documentsKeysetGroupLabels({
      field: "status",
      artifactKind: ArtifactKind.Issue,
      artifacts: [],
      documents: [],
      customFields: [],
      users: [],
    });
    const documentLabels = documentsKeysetGroupLabels({
      field: "status",
      artifacts: [],
      documents: [],
      customFields: [],
      users: [],
    });
    expect(issueLabels).not.toEqual(documentLabels);
    expect(new Set(issueLabels.map((label) => label.key))).toEqual(
      new Set(
        Object.values(ISSUE_STATUS_MAPPING).map((normalized) => normalized.root)
      )
    );
  });

  it("names each returned priority as the Priority column does, leaving no-priority to the empty group", () => {
    const columns = issuesPrototypeColumns();
    const priority = columns.find((column) => column.id === "priority");
    const labels = documentsKeysetGroupLabels({
      field: "priority",
      artifactKind: ArtifactKind.Issue,
      artifacts: [],
      documents: [],
      customFields: [],
      extensionColumns: columns,
      headerKeys: [Priority.High, null, Priority.Low],
      users: [],
    });
    expect(labels).toEqual([
      { key: Priority.High, label: priority?.valueLabel?.(Priority.High, []) },
      { key: Priority.Low, label: priority?.valueLabel?.(Priority.Low, []) },
    ]);
    const groups = buildDocumentsKeysetGroups({
      headers: [
        { key: Priority.High, count: 2 },
        { key: null, count: 5 },
        { key: Priority.Low, count: 1 },
      ],
      cells: {},
      artifactsById: new Map(),
      primaryLabels: labels,
      secondaryLabels: [],
      showEmptyGroups: false,
      showEmptySubgroups: false,
    });
    expect(groups.map((group) => [group.key, group.count])).toEqual([
      [Priority.High, 2],
      [ARTIFACT_GROUP_NO_VALUE, 5],
      [Priority.Low, 1],
    ]);
  });
});

describe("ISS-14310 Issues keyset Project groups", () => {
  it("names a project group whose rows have not loaded from the server's header label, and keeps no-project as the empty group", () => {
    const loaded = { ...row, creationValues: { projectId: "project-loaded" } };
    const labels = documentsKeysetGroupLabels({
      field: DocumentListField.Project,
      artifactKind: ArtifactKind.Issue,
      artifacts: [{ ...loaded, project: "Loaded project" }],
      documents: [],
      customFields: [],
      extensionColumns: issuesPrototypeColumns(),
      headerKeys: ["project-unloaded", null, "project-loaded", "project-gone"],
      headerLabels: new Map([["project-unloaded", "Unloaded project"]]),
      users: [],
    });
    expect(labels).toEqual([
      { key: "project-unloaded", label: "Unloaded project" },
      { key: "project-loaded", label: "Loaded project" },
      { key: "project-gone", label: "project-gone" },
    ]);
    const groups = buildDocumentsKeysetGroups({
      headers: [
        { key: "project-unloaded", count: 4 },
        { key: null, count: 9 },
      ],
      cells: {},
      artifactsById: new Map(),
      primaryLabels: labels,
      secondaryLabels: [],
      showEmptyGroups: false,
      showEmptySubgroups: false,
    });
    expect(groups.map((group) => [group.label, group.count])).toEqual([
      ["Unloaded project", 4],
      [ARTIFACT_GROUP_NO_VALUE, 9],
    ]);
  });
});

describe("AC-35 Owner groups are named by the server's header label", () => {
  const UNASSIGNED = {
    key: ARTIFACT_GROUP_NO_VALUE,
    label: UNASSIGNED_ASSIGNEE_LABEL,
  };
  const ownerLabels = (
    overrides: Partial<Parameters<typeof documentsKeysetGroupLabels>[0]>
  ) =>
    documentsKeysetGroupLabels({
      field: "owner",
      artifactKind: ArtifactKind.Issue,
      artifacts: [],
      documents: [],
      customFields: [],
      users: [],
      ...overrides,
    });

  it("names a band whose owner is not in the roster and whose rows are not loaded by the header's name, never the id", () => {
    const labels = ownerLabels({
      headerKeys: ["user-gone", null],
      headerLabels: new Map([["user-gone", "Dana Departed"]]),
      users: [{ id: "user-here", name: "Hana Here" }],
    });
    expect(labels).toEqual([
      { key: "user-gone", label: "Dana Departed" },
      { key: "user-here", label: "Hana Here" },
      UNASSIGNED,
    ]);
    const groups = buildDocumentsKeysetGroups({
      headers: [
        { key: "user-gone", count: 3, label: "Dana Departed" },
        { key: null, count: 2 },
      ],
      cells: {},
      artifactsById: new Map(),
      primaryLabels: labels,
      secondaryLabels: [],
      showEmptyGroups: false,
      showEmptySubgroups: false,
    });
    expect(groups.map((group) => [group.label, group.count])).toEqual([
      ["Dana Departed", 3],
      [UNASSIGNED_ASSIGNEE_LABEL, 2],
    ]);
  });

  it("names every band from the header while the roster has not loaded", () => {
    expect(
      ownerLabels({
        headerKeys: ["user-1", "user-2"],
        headerLabels: new Map([
          ["user-1", "Ada Lovelace"],
          ["user-2", "Grace Hopper"],
        ]),
        users: [],
      })
    ).toEqual([
      { key: "user-1", label: "Ada Lovelace" },
      { key: "user-2", label: "Grace Hopper" },
      UNASSIGNED,
    ]);
  });

  it("calls an owner nothing names Unknown user, never the id", () => {
    expect(ownerLabels({ headerKeys: ["user-nameless"] })).toEqual([
      { key: "user-nameless", label: "Unknown user" },
      UNASSIGNED,
    ]);
  });

  it("prefers the header's name over the roster's and the loaded rows'", () => {
    expect(
      ownerLabels({
        artifacts: [{ ...row, ownerId: "user-1", owner: "Row Name" }],
        headerKeys: ["user-1"],
        headerLabels: new Map([["user-1", "Header Name"]]),
        users: [{ id: "user-1", name: "Roster Name" }],
      })
    ).toEqual([{ key: "user-1", label: "Header Name" }, UNASSIGNED]);
  });

  it("with an API that sends no header label, names a band from the roster, then from its loaded rows, as before", () => {
    expect(
      ownerLabels({
        artifacts: [
          { ...row, ownerId: "user-1", owner: "Row Name One" },
          { ...row, id: "doc-2", ownerId: "user-2", owner: "Row Name Two" },
        ],
        headerKeys: ["user-1", "user-2"],
        users: [{ id: "user-1", name: "Roster Name One" }],
      })
    ).toEqual([
      { key: "user-1", label: "Roster Name One" },
      { key: "user-2", label: "Row Name Two" },
      UNASSIGNED,
    ]);
  });
});

describe("ISS-13913 Documents keyset Priority groups", () => {
  it("names Document priority groups through the Priority column, an unknown value by its own word", () => {
    const unknown = "EXTREME";
    const labels = documentsKeysetGroupLabels({
      field: "priority",
      artifacts: [],
      documents: [],
      customFields: [],
      extensionColumns: [artifactPriorityColumn()],
      headerKeys: [Priority.High, Priority.Low, null, unknown],
      users: [],
    });
    expect(labels).toEqual([
      { key: Priority.High, label: PRIORITY_LABELS.HIGH },
      { key: Priority.Low, label: PRIORITY_LABELS.LOW },
      { key: unknown, label: unknown },
    ]);
  });
});

describe("ISS-13930 keyset group order does not depend on loaded rows", () => {
  const cases: [string, KeysetOrderCase][] = [
    ["Documents Owner", { field: "owner", groupOrder: TableGroupOrder.Custom }],
    [
      "Issues Owner",
      {
        field: "owner",
        artifactKind: ArtifactKind.Issue,
        groupOrder: TableGroupOrder.Custom,
      },
    ],
    [
      "a reference custom field",
      {
        field: `custom-${ORDER_REFERENCE_FIELD_ID}`,
        groupOrder: TableGroupOrder.Custom,
      },
    ],
  ];

  it.each(cases)(
    "keeps %s headers in place through collapse, expand and a lone first load",
    (_, spec) => {
      const states = {
        beforeCollapse: activeCellKeys(spec, []),
        middleCollapsed: activeCellKeys(spec, [ORDER_B]),
        afterExpand: activeCellKeys(spec, []),
        expandedCellLoadedAlone: [ORDER_B],
      };
      expect(states.middleCollapsed).toEqual([ORDER_A, ORDER_C, null]);

      for (const loadedKeys of Object.values(states)) {
        const groups = projectKeysetOrder(spec, loadedKeys);
        expect(groups.map((group) => [group.key, group.count])).toEqual([
          [ORDER_A, 2],
          [ORDER_B, 5],
          [ORDER_C, 1],
          [ARTIFACT_GROUP_NO_VALUE, 3],
        ]);
        expect(
          groups.find((group) => group.key === ORDER_B)?.items.length
        ).toBe(loadedKeys.includes(ORDER_B) ? 1 : 0);
      }
    }
  );
});

type KeysetOrderCase = {
  field: string;
  artifactKind?: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  groupOrder: TableGroupOrder;
};

const ORDER_A = "00000000-0000-4000-8000-00000000000a";
const ORDER_B = "00000000-0000-4000-8000-00000000000b";
const ORDER_C = "00000000-0000-4000-8000-00000000000c";
const ORDER_REFERENCE_FIELD_ID = "00000000-0000-4000-8000-000000000013";
const ORDER_RECORDS = [
  { id: ORDER_A, name: "Ada" },
  { id: ORDER_B, name: "Bea" },
  { id: ORDER_C, name: "Cy" },
];
const ORDER_HEADERS: ListGroupHeader[] = [
  { key: ORDER_A, count: 2 },
  { key: ORDER_B, count: 5 },
  { key: ORDER_C, count: 1 },
  { key: null, count: 3 },
];

function activeCellKeys(
  spec: KeysetOrderCase,
  collapsed: readonly string[]
): (string | null)[] {
  const axis = tableGroupingAxisKey(
    artifactRouteGrouping(
      spec.field,
      "none",
      spec.groupOrder,
      TableGroupOrder.Custom
    )
  );
  return activePagedListCells({
    collapsedGroups: axis === null ? {} : { [axis]: [...collapsed] },
    groupBy: spec.field,
    groupOrder: spec.groupOrder,
    groups: ORDER_HEADERS,
    secondaryGroupBy: "none",
    secondaryGroupOrder: TableGroupOrder.Custom,
  }).map((active) => active.groupKey);
}

function projectKeysetOrder(
  spec: KeysetOrderCase,
  loadedKeys: readonly (string | null)[]
) {
  const name = (key: string | null) =>
    ORDER_RECORDS.find((record) => record.id === key)?.name ?? "";
  const artifacts: GenericArtifact[] = loadedKeys.map((key) => ({
    ...row,
    id: `row-${key}`,
    ownerId: spec.field === "owner" ? key : null,
    owner: name(key),
  }));
  const documents = loadedKeys.map(
    (key) =>
      ({
        id: `row-${key}`,
        customFields:
          key === null
            ? []
            : [
                {
                  customFieldId: ORDER_REFERENCE_FIELD_ID,
                  referenceValues: [{ id: key, name: name(key) }],
                },
              ],
      }) as DocumentWithProject
  );
  const isReference = spec.field !== "owner";
  const labels = documentsKeysetGroupLabels({
    field: spec.field,
    artifactKind: spec.artifactKind,
    artifacts,
    documents,
    customFields: [
      {
        id: ORDER_REFERENCE_FIELD_ID,
        fieldType: CustomFieldType.Reference,
        enumOptions: [] as CustomFieldWithOptions["enumOptions"],
      } as CustomFieldWithOptions,
    ],
    headerKeys: ORDER_HEADERS.map((header) => header.key),
    references: isReference
      ? (ORDER_RECORDS as CustomFieldReferenceTarget[])
      : [],
    users: isReference ? [] : ORDER_RECORDS,
  });
  return buildDocumentsKeysetGroups({
    headers: ORDER_HEADERS,
    cells: Object.fromEntries(
      documents.map((document, index) => [
        documentsKeysetCellId(loadedKeys[index] ?? null, null),
        { ...cell, items: [document] },
      ])
    ),
    artifactsById: new Map(artifacts.map((item) => [item.id, item])),
    primaryLabels: labels,
    secondaryLabels: [],
    showEmptyGroups: false,
    showEmptySubgroups: false,
    groupOrder: spec.groupOrder,
  });
}
