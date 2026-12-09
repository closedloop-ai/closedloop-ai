import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import {
  ArtifactKind,
  genericArtifacts,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { TableGroupOrder } from "@repo/design-system/components/ui/table-toolbar-model";
import { describe, expect, it } from "vitest";
import {
  buildDocumentsKeysetGroups,
  documentsKeysetGroupLabels,
} from "../documents-keyset-groups";

const row = { ...genericArtifacts[0]!, id: "doc-1" };

describe("ISS-13115 keyset Owner group order (Documents and Issues)", () => {
  it.each([ArtifactKind.Document, ArtifactKind.Issue] as const)(
    "AC-1 AC-4 AC-5 AC-12 %s: every named owner A-Z, one off the roster included, Unassigned last, counts kept",
    (artifactKind) => {
      const groups = projectOwnerKeyset(
        artifactKind,
        TableGroupOrder.Custom,
        [],
        SERVER_OWNER_NAMES
      );
      expect(groups.map((group) => [group.label, group.count])).toEqual([
        ["Cosimo Corrigan", 4],
        ["Daveth Oakhurst", 1],
        ["Former Owner", 2],
        ["Kaito Castellane", 2],
        ["Kerensa Whitlock", 1],
        ["Kerensa Whitlock", 1],
        ["Marisol Ashgrove", 3],
        ["Nerys Applethwaite", 1],
        ["Perrin Upcott", 2],
        ["Saffi Hingorani", 1],
        ["Zara Quinn", 1],
        ["Unassigned", 5],
      ]);
    }
  );

  it("AC-2 ISS-13930: which owner rows have loaded never moves or renames a header", () => {
    const bands = (loaded: readonly string[]) =>
      projectOwnerKeyset(
        ArtifactKind.Document,
        TableGroupOrder.Custom,
        loaded,
        SERVER_OWNER_NAMES
      ).map((group) => [group.key, group.label]);
    const none = bands([]);
    expect(none.map(([key]) => key)).toContain(OWNER_FORMER);
    expect(bands([...OWNER_HEADER_KEYS, OWNER_FORMER])).toEqual(none);
    expect(bands([OWNER_FORMER])).toEqual(none);
  });

  it("AC-3 keeps an explicit Ascending order sorting Unassigned by its label", () => {
    const groups = projectOwnerKeyset(
      ArtifactKind.Issue,
      TableGroupOrder.Ascending,
      OWNER_HEADER_KEYS,
      SERVER_OWNER_NAMES
    );
    expect(groups.map((group) => group.label)).toEqual([
      "Cosimo Corrigan",
      "Daveth Oakhurst",
      "Former Owner",
      "Kaito Castellane",
      "Kerensa Whitlock",
      "Kerensa Whitlock",
      "Marisol Ashgrove",
      "Nerys Applethwaite",
      "Perrin Upcott",
      "Saffi Hingorani",
      "Unassigned",
      "Zara Quinn",
    ]);
  });
});

const OWNER_ROSTER = [
  { id: "00000000-0000-4000-8000-0000000000a1", name: "Zara Quinn", count: 1 },
  {
    id: "00000000-0000-4000-8000-0000000000a2",
    name: "Marisol Ashgrove",
    count: 3,
  },
  {
    id: "00000000-0000-4000-8000-0000000000a3",
    name: "Kerensa Whitlock",
    count: 1,
  },
  {
    id: "00000000-0000-4000-8000-0000000000a4",
    name: "Saffi Hingorani",
    count: 1,
  },
  {
    id: "00000000-0000-4000-8000-0000000000a5",
    name: "Cosimo Corrigan",
    count: 4,
  },
  {
    id: "00000000-0000-4000-8000-0000000000a6",
    name: "Perrin Upcott",
    count: 2,
  },
  {
    id: "00000000-0000-4000-8000-0000000000a7",
    name: "Kerensa Whitlock",
    count: 1,
  },
  {
    id: "00000000-0000-4000-8000-0000000000a8",
    name: "Daveth Oakhurst",
    count: 1,
  },
  {
    id: "00000000-0000-4000-8000-0000000000a9",
    name: "Nerys Applethwaite",
    count: 1,
  },
  {
    id: "00000000-0000-4000-8000-0000000000aa",
    name: "Kaito Castellane",
    count: 2,
  },
];
const OWNER_FORMER = "00000000-0000-4000-8000-000000000000";
const OWNER_HEADER_KEYS = OWNER_ROSTER.map((owner) => owner.id);
const SERVER_OWNER_NAMES: ReadonlyMap<string, string> = new Map([
  ...OWNER_ROSTER.map(({ id, name }) => [id, name] as const),
  [OWNER_FORMER, "Former Owner"],
]);

function projectOwnerKeyset(
  artifactKind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue,
  groupOrder: TableGroupOrder,
  loadedKeys: readonly string[],
  headerLabels?: ReadonlyMap<string, string>
) {
  const headers: ListGroupHeader[] = [
    { key: OWNER_FORMER, count: 2 },
    ...OWNER_ROSTER.map((owner) => ({ key: owner.id, count: owner.count })),
    { key: null, count: 5 },
  ];
  const nameOf = (key: string) =>
    OWNER_ROSTER.find((owner) => owner.id === key)?.name ?? "Former Owner";
  const labels = documentsKeysetGroupLabels({
    field: "owner",
    artifactKind,
    artifacts: loadedKeys.map((key) => ({
      ...row,
      id: `row-${key}`,
      ownerId: key,
      owner: `${nameOf(key)} (loaded)`,
    })),
    documents: [],
    customFields: [],
    headerKeys: headers.map((header) => header.key),
    headerLabels,
    users: OWNER_ROSTER.map(({ id, name }) => ({ id, name })),
  });
  return buildDocumentsKeysetGroups({
    headers,
    cells: {},
    artifactsById: new Map(),
    primaryLabels: labels,
    secondaryLabels: [],
    showEmptyGroups: false,
    showEmptySubgroups: false,
    groupOrder,
  });
}

describe("ISS-13115 keyset Owner names from the server's headers", () => {
  const ownerLabels = ({
    users = [],
    loaded = [],
    headerLabels,
  }: {
    users?: readonly { id: string; name: string }[];
    loaded?: readonly [string, string][];
    headerLabels?: ReadonlyMap<string, string>;
  }) =>
    documentsKeysetGroupLabels({
      field: "owner",
      artifacts: loaded.map(([ownerId, owner]) => ({
        ...row,
        id: `row-${ownerId}`,
        ownerId,
        owner,
      })),
      documents: [],
      customFields: [],
      headerKeys: ["id-c", "id-a", "id-b", null],
      headerLabels,
      users,
    }).map((label) => label.label);

  it("AC-1 orders A-Z from the header names alone while the roster is still loading", () => {
    expect(
      ownerLabels({
        headerLabels: new Map([
          ["id-c", "Cy"],
          ["id-a", "Ada"],
          ["id-b", "Bea"],
        ]),
      })
    ).toEqual(["Ada", "Bea", "Cy", "Unassigned"]);
  });

  it("AC-1 AC-2 shows the header's name over the roster's, and a loaded row never renames a band", () => {
    expect(
      ownerLabels({
        users: [{ id: "id-c", name: "Cy Roster" }],
        loaded: [["id-a", "Ada Row"]],
        headerLabels: new Map([
          ["id-c", "Cy"],
          ["id-a", "Ada"],
        ]),
      })
    ).toEqual(["Ada", "Cy", "Unknown user", "Unassigned"]);
  });
});

describe("ISS-13115 keyset Owner order from a server without header names", () => {
  it("AC-2 AC-4 keeps an owner the roster does not name after the named owners, and loading its rows does not move it", () => {
    const keys = (loaded: readonly string[]) =>
      projectOwnerKeyset(
        ArtifactKind.Document,
        TableGroupOrder.Custom,
        loaded
      ).map((group) => group.key);
    const none = keys([]);
    expect(none.at(-2)).toBe(OWNER_FORMER);
    expect(keys([OWNER_FORMER])).toEqual(none);
  });

  it("AC-2 AC-4 keeps the server order, never the ids' order, with no roster yet", () => {
    expect(
      documentsKeysetGroupLabels({
        field: "owner",
        artifacts: [],
        documents: [],
        customFields: [],
        headerKeys: ["id-c", "id-a", "id-b", null],
        users: [],
      }).map((label) => label.key)
    ).toEqual(["id-c", "id-a", "id-b", ARTIFACT_GROUP_NO_VALUE]);
  });
});
