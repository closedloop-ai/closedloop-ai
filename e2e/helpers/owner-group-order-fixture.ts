import {
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
  SnapshotSource,
} from "@repo/api/src/types/document.ts";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry.ts";
import {
  LIST_PAGE_CAPABILITY,
  LIST_PAGE_EMPTY_GROUP_KEY,
  type ListPageGroups,
  ListPageView,
} from "@repo/api/src/types/list-page-contract.ts";
import {
  answerDocumentsList,
  requestedListTypes,
} from "./documents-list-envelope.ts";

type OwnerOrderOwner = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  avatarUrl: null;
};

const OWNER_SPECS = [
  ["00000000-0000-4000-8000-0000000a0001", "Zara", "Quinn", 2],
  ["00000000-0000-4000-8000-0000000a0002", "Marisol", "Ashgrove", 3],
  ["00000000-0000-4000-8000-0000000a0003", "kerensa", "whitlock", 1],
  ["00000000-0000-4000-8000-0000000a0004", "Saffi", "Hingorani", 1],
  ["00000000-0000-4000-8000-0000000a0005", "Cosimo", "Corrigan", 4],
  ["00000000-0000-4000-8000-0000000a0006", "Perrin", "Upcott", 2],
  ["00000000-0000-4000-8000-0000000a0007", "Kerensa", "Whitlock", 1],
  ["00000000-0000-4000-8000-0000000a0008", "Daveth", "Oakhurst", 1],
  ["00000000-0000-4000-8000-0000000a0009", "Nerys", "Applethwaite", 1],
  ["00000000-0000-4000-8000-0000000a000a", "Kaito", "Carpenter", 2],
] as const;

const UNASSIGNED_ROW_COUNT = 3;

const OWNER_ORDER_OWNERS: readonly OwnerOrderOwner[] = OWNER_SPECS.map(
  ([id, firstName, lastName]) => ({
    id,
    email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}@example.com`,
    firstName,
    lastName,
    avatarUrl: null,
  })
);

export const OWNER_ORDER_ROSTER: readonly OwnerOrderOwner[] =
  OWNER_ORDER_OWNERS.filter((owner) => owner.lastName !== "Applethwaite");

export const ZARA_QUINN = "Zara Quinn";
export const COSIMO_CHENAULT = "Cosimo Corrigan";

export const UNASSIGNED_BAND = "Unassigned";

export const EXPECTED_OWNER_BANDS: readonly (readonly [string, number])[] = [
  ["Cosimo Corrigan", 4],
  ["Daveth Oakhurst", 1],
  ["Kaito Castellane", 2],
  ["Kerensa Whitlock", 1],
  ["Kerensa Whitlock", 1],
  ["Marisol Ashgrove", 3],
  ["Nerys Applethwaite", 1],
  ["Perrin Upcott", 2],
  ["Saffi Hingorani", 1],
  ["Zara Quinn", 2],
  ["Unassigned", 3],
];

export const EXPECTED_ASCENDING_OWNER_ORDER = [
  "Cosimo Corrigan",
  "Daveth Oakhurst",
  "Kaito Castellane",
  "Kerensa Whitlock",
  "Kerensa Whitlock",
  "Marisol Ashgrove",
  "Nerys Applethwaite",
  "Perrin Upcott",
  "Saffi Hingorani",
  "Unassigned",
  "Zara Quinn",
] as const;

export const OWNER_BAND_LABELS = EXPECTED_OWNER_BANDS.map(([label]) => label);

type OwnerOrderRow = {
  id: string;
  title: string;
  owner: OwnerOrderOwner | null;
};

export const OWNER_ORDER_ROWS: readonly OwnerOrderRow[] = buildRows();

function buildRows(): OwnerOrderRow[] {
  const remaining = new Map<OwnerOrderOwner | null, number>([
    ...OWNER_SPECS.map(
      ([id, , , count]) =>
        [
          OWNER_ORDER_OWNERS.find((owner) => owner.id === id) ?? null,
          count,
        ] as const
    ),
    [null, UNASSIGNED_ROW_COUNT],
  ]);
  const rows: OwnerOrderRow[] = [];
  while ([...remaining.values()].some((count) => count > 0)) {
    for (const [owner, count] of remaining) {
      if (count > 0) {
        const index = rows.length + 1;
        rows.push({
          id: `00000000-0000-4000-8000-0000000b${String(index).padStart(4, "0")}`,
          title: `Owner order row ${String(index).padStart(2, "0")}`,
          owner,
        });
        remaining.set(owner, count - 1);
      }
    }
  }
  return rows;
}

function ownerOrderDocuments(
  organizationId: string,
  kind: typeof DocumentType.Doc | typeof DocumentType.Feature
): DocumentWithProject[] {
  const updatedAt = new Date();
  return OWNER_ORDER_ROWS.map((row, index) => ({
    id: row.id,
    organizationId,
    projectId: null,
    project: null,
    type: kind,
    title: row.title,
    slug: `owner-order-${index + 1}`,
    fileName: null,
    status:
      kind === DocumentType.Feature
        ? IssueStatus.Backlog
        : DocumentStatus.Draft,
    priority: null,
    latestVersion: 1,
    createdById: OWNER_SPECS[0][0],
    assigneeId: row.owner?.id ?? null,
    assignee: row.owner,
    approverId: null,
    approver: null,
    repositorySnapshot: { repositories: [], source: SnapshotSource.None },
    templateForType: null,
    sortOrder: null,
    createdAt: updatedAt,
    updatedAt,
    tags: [],
    customFields: [],
  }));
}

function answerOwnerOrderDocuments(
  url: URL,
  documents: readonly DocumentWithProject[]
): unknown {
  const groupBy = url.searchParams.get("groupBy");
  if (groupBy === null) {
    return answerDocumentsList(url, [...documents]);
  }
  if (groupBy !== DocumentListField.Owner) {
    throw new Error(`Owner order fixture cannot group by ${groupBy}`);
  }
  if (url.searchParams.get("view") === ListPageView.Groups) {
    return ownerGroups(documents);
  }
  const groupKey = url.searchParams.get("groupKey");
  return answerDocumentsList(
    url,
    documents.filter(
      (document) =>
        (document.assigneeId ?? LIST_PAGE_EMPTY_GROUP_KEY) === groupKey
    )
  );
}

function ownerGroups(
  documents: readonly DocumentWithProject[]
): ListPageGroups {
  const keys = [...OWNER_ORDER_OWNERS.map((owner) => owner.id).sort(), null];
  return {
    groups: keys.map((key) => {
      const owner = OWNER_ORDER_OWNERS.find(
        (candidate) => candidate.id === key
      );
      return {
        key,
        count: documents.filter((document) => document.assigneeId === key)
          .length,
        ...(owner ? { label: `${owner.firstName} ${owner.lastName}` } : {}),
      };
    }),
    total: documents.length,
    pageInfo: {
      capability: LIST_PAGE_CAPABILITY,
      limit: documents.length,
      now: new Date().toISOString(),
    },
  };
}

export function answerOwnerOrderRequest(
  url: URL,
  organizationId: string
): unknown {
  const kind = requestedListTypes(url).includes(DocumentType.Feature)
    ? DocumentType.Feature
    : DocumentType.Doc;
  return answerOwnerOrderDocuments(
    url,
    ownerOrderDocuments(organizationId, kind)
  );
}
