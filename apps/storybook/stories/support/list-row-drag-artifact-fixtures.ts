import { Priority } from "@repo/api/src/types/common";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { ProjectArtifactPlacementPosition } from "@repo/api/src/types/project-artifact-placement";
import { ArtifactList } from "@repo/app/artifacts/components/artifact-list";
import {
  ISSUE_PRIORITY_COLUMN_ID,
  ISSUE_PROJECT_COLUMN_ID,
} from "@repo/app/artifacts/components/artifact-list-model";
import type { RowEditHandlers } from "@repo/app/documents/components/table/row-edit-context";
import { projectTreeKeys } from "@repo/app/projects/hooks/project-tree-keys";
import { projectArtifactPlacementCapabilityKey } from "@repo/app/projects/hooks/use-artifact-placement";
import { artifactListRememberedView } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { DateRange } from "@repo/app/shared/lib/format-utils";
import { LIST_RANGE_PARAM } from "@repo/app/shared/remembered-view/remembered-view-policy";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { useNavigation } from "@repo/navigation/use-navigation";
import { createElement, useEffect, useState } from "react";
import { fn } from "storybook/test";

const OFF_VOCABULARY_STATUS = "AWAITING_PRODUCT_COUNCIL";

export const NEST_ONLY_PROJECT_ID = "11111111-1111-4111-8111-111111111111";

export const placementWrites = fn<(body: unknown) => void>();

export const placementReads = fn<() => void>();

export const NestOnlyPage = {
  Documents: "documents",
  Issues: "issues",
} as const;
export type NestOnlyPage = (typeof NestOnlyPage)[keyof typeof NestOnlyPage];

export const NEST_ONLY_PAGES: Readonly<
  Record<
    NestOnlyPage,
    {
      kind: NestOnlyArtifactKind;
      source: ReturnType<typeof createMockDocument>;
      target: ReturnType<typeof createMockDocument>;
    }
  >
> = {
  [NestOnlyPage.Documents]: nestOnlyPage(
    NestOnlyPage.Documents,
    ArtifactKind.Document,
    DocumentType.Doc
  ),
  [NestOnlyPage.Issues]: nestOnlyPage(
    NestOnlyPage.Issues,
    ArtifactKind.Issue,
    DocumentType.Feature
  ),
};

export function nestOnlyPlacementRoutes(page: NestOnlyPage): FixtureRoute[] {
  const { source, target } = NEST_ONLY_PAGES[page];
  const path = `/projects/${NEST_ONLY_PROJECT_ID}/artifacts/placement`;
  return [
    {
      method: "GET",
      path,
      respond: () => {
        placementReads();
        return {
          canPlaceArtifacts: true,
          projectId: NEST_ONLY_PROJECT_ID,
          projectVersion: "version-1",
        };
      },
    },
    {
      method: "POST",
      path,
      respond: ({ body }) => {
        placementWrites(body);
        return {
          affectedArtifactIds: [source.id],
          affectedProjectIds: [NEST_ONLY_PROJECT_ID],
          placed: true,
          placement: {
            artifactIds: [source.id],
            position: ProjectArtifactPlacementPosition.Inside,
            targetArtifactId: target.id,
          },
          projectVersions: { [NEST_ONLY_PROJECT_ID]: "version-2" },
          replayed: false,
          transactionId: "transaction-1",
          undoAvailable: false,
        };
      },
    },
  ];
}

export function NestOnlyArtifactList({
  page,
  storyKey,
}: {
  page: NestOnlyPage;
  storyKey: string;
}) {
  const { kind, source, target } = NEST_ONLY_PAGES[page];
  const addressed = useAddressedListRoute(
    kind,
    allTimeSearch(kind, new URLSearchParams()),
    `${storyKey}-${page}`
  );
  if (!addressed) {
    return null;
  }
  return createElement(ArtifactList, {
    artifactKind: kind,
    documents: [source, target],
    editHandlers: {},
    isError: false,
    isFetching: false,
    isLoading: false,
    refetch: fn(),
    searchParams: {},
    setScrollContainer: fn(),
    sortPersistenceKey: `${storyKey}-${page}-sort`,
    storageKey: `${storyKey}-${page}`,
  });
}

type NestOnlyArtifactKind =
  | typeof ArtifactKind.Document
  | typeof ArtifactKind.Issue;

function nestOnlyPage(
  page: NestOnlyPage,
  kind: NestOnlyArtifactKind,
  type: DocumentType
) {
  const [source, target] = ["source", "target"].map((role) =>
    createMockDocument({
      id: `nest-only-${page}-${role}`,
      slug: `nest-only-${page}-${role}`,
      projectId: NEST_ONLY_PROJECT_ID,
      title: `Nest only ${page} ${role}`,
      type,
      updatedAt: new Date("2026-11-12T12:00:00.000Z"),
    })
  );
  if (!(source && target)) {
    throw new Error("a nest-only page needs a source and a target row");
  }
  return { kind, source, target };
}

const DECISION_PROJECT_IDS = [
  "22222222-2222-4222-8222-222222222222",
  "33333333-3333-4333-8333-333333333333",
] as const;

export const ARTIFACT_SORT_BY_UPDATED = "updated";

export const documentWrites = fn<(path: string, body: unknown) => void>();

export const DOCUMENT_WRITE_ROUTES: FixtureRoute[] = [
  {
    method: "PUT",
    path: "/documents/*",
    respond: ({ body, pathname }) => {
      documentWrites(pathname, body);
      return {};
    },
  },
];

const ALL_GROUP_EDIT_HANDLERS: Required<
  Pick<
    RowEditHandlers,
    "onUpdateAssignee" | "onUpdatePriority" | "onUpdateStatus"
  >
> = {
  onUpdateAssignee: fn(),
  onUpdatePriority: fn(),
  onUpdateStatus: fn(),
};

export type ArtifactListCase = {
  documents: ReturnType<typeof createMockDocument>[];
  editHandlers: RowEditHandlers;
  kind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue;
  key: string;
  search: string;
};

export const SORTED_ISSUES_BY_PROJECT = artifactListCase({
  editHandlers: ALL_GROUP_EDIT_HANDLERS,
  group: ISSUE_PROJECT_COLUMN_ID,
  key: "sorted-issues-project",
  kind: ArtifactKind.Issue,
  rows: [
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[0] },
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[1] },
  ],
  sorted: true,
});

export const SORTED_ISSUES_BY_PRIORITY = artifactListCase({
  editHandlers: ALL_GROUP_EDIT_HANDLERS,
  group: ISSUE_PRIORITY_COLUMN_ID,
  key: "sorted-issues-priority",
  kind: ArtifactKind.Issue,
  rows: [
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[0] },
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[0] },
    { priority: Priority.High, projectId: DECISION_PROJECT_IDS[0] },
  ],
  sorted: true,
});

export const SORTED_DOCUMENTS_BY_UNWRITABLE_PRIORITY = artifactListCase({
  editHandlers: {},
  group: ISSUE_PRIORITY_COLUMN_ID,
  key: "sorted-documents-unwritable",
  kind: ArtifactKind.Document,
  rows: [
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[0] },
    { priority: Priority.High, projectId: DECISION_PROJECT_IDS[0] },
  ],
  sorted: true,
});

export const SORTED_DOCUMENTS_BY_PRIORITY = artifactListCase({
  editHandlers: { onUpdatePriority: ALL_GROUP_EDIT_HANDLERS.onUpdatePriority },
  group: ISSUE_PRIORITY_COLUMN_ID,
  key: "sorted-documents-priority",
  kind: ArtifactKind.Document,
  rows: [
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[0] },
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[0] },
    { priority: Priority.High, projectId: DECISION_PROJECT_IDS[0] },
  ],
  sorted: true,
});

export const SORTED_DOCUMENTS_UNGROUPED = artifactListCase({
  editHandlers: { onUpdatePriority: ALL_GROUP_EDIT_HANDLERS.onUpdatePriority },
  key: "sorted-documents-ungrouped",
  kind: ArtifactKind.Document,
  rows: [
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[0] },
    { priority: Priority.High, projectId: DECISION_PROJECT_IDS[0] },
  ],
  sorted: true,
});

export const SELECTION_DOCUMENTS_BY_PRIORITY = artifactListCase({
  editHandlers: { onUpdatePriority: ALL_GROUP_EDIT_HANDLERS.onUpdatePriority },
  group: ISSUE_PRIORITY_COLUMN_ID,
  key: "selection-documents-priority",
  kind: ArtifactKind.Document,
  rows: [
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[0] },
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[0] },
    { priority: Priority.Low, projectId: DECISION_PROJECT_IDS[0] },
    { priority: Priority.High, projectId: DECISION_PROJECT_IDS[0] },
  ],
  sorted: false,
});

export function mixedSelectionByStatusCase(
  kind: ArtifactListCase["kind"]
): ArtifactListCase {
  const [projectId] = DECISION_PROJECT_IDS;
  const issues = kind === ArtifactKind.Issue;
  return artifactListCase({
    editHandlers: ALL_GROUP_EDIT_HANDLERS,
    group: MIXED_SELECTION_GROUP,
    key: `mixed-selection-${kind}-status`,
    kind,
    rows: [
      {
        priority: Priority.Low,
        projectId,
        status: issues ? IssueStatus.Backlog : DocumentStatus.Draft,
      },
      { priority: Priority.Low, projectId, status: OFF_VOCABULARY_STATUS },
      {
        priority: Priority.Low,
        projectId,
        status: issues ? IssueStatus.Done : DocumentStatus.InReview,
      },
    ],
    sorted: false,
  });
}

const MIXED_SELECTION_GROUP = "status";

export function mixedSelectionNestCase(
  kind: ArtifactListCase["kind"]
): ArtifactListCase {
  const [projectId, otherProjectId] = DECISION_PROJECT_IDS;
  return artifactListCase({
    editHandlers: ALL_GROUP_EDIT_HANDLERS,
    key: `mixed-selection-${kind}-nest`,
    kind,
    rows: [
      { priority: Priority.Low, projectId },
      { priority: Priority.Low, projectId: otherProjectId },
      { priority: Priority.Low, projectId },
    ],
    sorted: false,
  });
}

export function mixedSelectionBySubgroupCase(
  kind: ArtifactListCase["kind"]
): ArtifactListCase {
  const [projectId] = DECISION_PROJECT_IDS;
  const issues = kind === ArtifactKind.Issue;
  return artifactListCase({
    editHandlers: ALL_GROUP_EDIT_HANDLERS,
    group: MIXED_SELECTION_GROUP,
    key: `mixed-selection-${kind}-status-priority`,
    kind,
    rows: [
      {
        priority: Priority.Low,
        projectId,
        status: issues ? IssueStatus.Backlog : DocumentStatus.Draft,
      },
      { priority: Priority.Low, projectId, status: OFF_VOCABULARY_STATUS },
      {
        priority: Priority.High,
        projectId,
        status: issues ? IssueStatus.Done : DocumentStatus.InReview,
      },
    ],
    sorted: false,
    subgroup: "priority",
  });
}

export const RowWithoutDrop = {
  NoProject: "no-project",
  StatusLocked: "status-locked",
} as const;
export type RowWithoutDrop =
  (typeof RowWithoutDrop)[keyof typeof RowWithoutDrop];

export function rowWithoutDropCase(
  kind: ArtifactListCase["kind"],
  lacking: RowWithoutDrop,
  {
    group,
    sorted = false,
    writes = true,
  }: { group?: string; sorted?: boolean; writes?: boolean }
): ArtifactListCase {
  const [projectId] = DECISION_PROJECT_IDS;
  const issues = kind === ArtifactKind.Issue;
  const status = issues ? IssueStatus.Backlog : DocumentStatus.Draft;
  return artifactListCase({
    editHandlers: writes ? ALL_GROUP_EDIT_HANDLERS : {},
    group,
    key: `${kind}-${lacking}-${group ?? "ungrouped"}-${sorted}-${writes}`,
    kind,
    rows: [
      { priority: Priority.Low, projectId, status },
      lacking === RowWithoutDrop.NoProject
        ? { priority: Priority.High, projectId: null, status }
        : {
            priority: Priority.High,
            projectId,
            status: OFF_VOCABULARY_STATUS,
          },
    ],
    sorted,
  });
}

type ArtifactCaseRow = {
  priority: Priority;
  projectId: string | null;
  status?: DocumentStatus | IssueStatus | typeof OFF_VOCABULARY_STATUS;
};

export function ArtifactListCaseView({ list }: { list: ArtifactListCase }) {
  const addressed = useAddressedListRoute(list.kind, list.search, list.key);
  if (!addressed) {
    return null;
  }
  return createElement(ArtifactList, {
    artifactKind: list.kind,
    documents: list.documents,
    editHandlers: list.editHandlers,
    isError: false,
    isFetching: false,
    isLoading: false,
    refetch: fn(),
    searchParams: {},
    setScrollContainer: fn(),
    sortPersistenceKey: `list-row-drag-decisions-${list.key}-sort`,
    storageKey: `list-row-drag-decisions-${list.key}`,
  });
}

export const decisionPlacementWrites = fn<(body: unknown) => void>();

export const DECISION_PLACEMENT_QUERY_DATA = DECISION_PROJECT_IDS.flatMap(
  (projectId) => [
    [
      projectArtifactPlacementCapabilityKey(projectId),
      { canPlaceArtifacts: true, projectId, projectVersion: "version-1" },
    ] as const,
    [
      projectTreeKeys.detail(projectId),
      { externalParents: [], nodes: [], projectVersion: "version-1" },
    ] as const,
  ]
);

export const DECISION_PLACEMENT_DENIED_QUERY_DATA = DECISION_PROJECT_IDS.map(
  (projectId) =>
    [
      projectArtifactPlacementCapabilityKey(projectId),
      { canPlaceArtifacts: false, projectId, projectVersion: "version-1" },
    ] as const
);

export const DECISION_PLACEMENT_DENIED_ROUTES: FixtureRoute[] =
  DECISION_PROJECT_IDS.map((projectId) => ({
    method: "GET",
    path: `/projects/${projectId}/artifacts/placement`,
    respond: () => ({
      canPlaceArtifacts: false,
      projectId,
      projectVersion: "version-1",
    }),
  }));

export const DECISION_PLACEMENT_ROUTES: FixtureRoute[] =
  DECISION_PROJECT_IDS.flatMap((projectId) => {
    const path = `/projects/${projectId}/artifacts/placement`;
    return [
      {
        method: "GET",
        path,
        respond: () => ({
          canPlaceArtifacts: true,
          projectId,
          projectVersion: "version-1",
        }),
      },
      {
        method: "POST",
        path,
        respond: ({ body }) => {
          decisionPlacementWrites(body);
          return {};
        },
      },
    ];
  });

export function artifactListCase({
  editHandlers,
  group,
  key,
  kind,
  rows,
  sorted,
  subgroup,
}: {
  editHandlers: RowEditHandlers;
  group?: string;
  key: string;
  kind: ArtifactListCase["kind"];
  rows: readonly ArtifactCaseRow[];
  sorted: boolean;
  subgroup?: string;
}): ArtifactListCase {
  const params = new URLSearchParams();
  if (group) {
    params.set("group", group);
  }
  if (subgroup) {
    params.set("subgroup", subgroup);
  }
  if (sorted) {
    params.set("sort", ARTIFACT_SORT_BY_UPDATED);
    params.set("direction", "desc");
  }
  return {
    documents: groupedDocuments(
      key,
      kind === ArtifactKind.Issue ? DocumentType.Feature : DocumentType.Doc,
      rows
    ),
    editHandlers,
    key,
    kind,
    search: allTimeSearch(kind, params),
  };
}

function groupedDocuments(
  prefix: string,
  type: DocumentType,
  rows: readonly ArtifactCaseRow[]
) {
  return rows.map(({ priority, projectId, status }, index) => {
    const offVocabulary = status === OFF_VOCABULARY_STATUS;
    const document = createMockDocument({
      id: `decision-${prefix}-${index}`,
      priority,
      projectId,
      ...(status && !offVocabulary ? { status } : {}),
      slug: `decision-${prefix}-${index}`,
      title: `Decision ${prefix} ${index}`,
      type,
      updatedAt: new Date("2026-11-12T12:00:00.000Z"),
    });
    if (offVocabulary) {
      Reflect.set(document, "status", status);
    }
    return document;
  });
}

function useAddressedListRoute(
  kind: ArtifactListCase["kind"],
  search: string,
  key: string
): boolean {
  const navigation = useNavigation();
  const [addressedKey, setAddressedKey] = useState<string | null>(null);
  const addressed = addressedKey === key;
  useEffect(() => {
    if (!addressed) {
      navigation.replace(`${artifactListRememberedView(kind).route}${search}`);
      setAddressedKey(key);
    }
  }, [addressed, key, kind, navigation, search]);
  return addressed;
}

function allTimeSearch(
  kind: ArtifactListCase["kind"],
  params: URLSearchParams
): string {
  if (kind === ArtifactKind.Document) {
    params.set(LIST_RANGE_PARAM, DateRange.AllTime);
  }
  return `?${params.toString()}`;
}
