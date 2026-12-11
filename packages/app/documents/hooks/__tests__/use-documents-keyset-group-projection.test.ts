import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { TableGroupOrder } from "@repo/design-system/components/ui/table-toolbar-model";
import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useDocumentsKeysetGroupProjection } from "../use-documents-keyset-group-projection";

describe("ISS-13115 keyset Owner subgroups", () => {
  it.each([ArtifactKind.Document, ArtifactKind.Issue] as const)(
    "AC-4 %s: the resting Custom order runs A-Z by name with Unassigned last",
    (artifactKind) => {
      expect(subgroupLabels(artifactKind, TableGroupOrder.Custom)).toEqual([
        "Ada",
        "Zara Quinn",
        "Unassigned",
      ]);
    }
  );

  it.each([ArtifactKind.Document, ArtifactKind.Issue] as const)(
    "AC-3 %s: an explicit Ascending is a plain label sort, Unassigned by its label",
    (artifactKind) => {
      expect(subgroupLabels(artifactKind, TableGroupOrder.Ascending)).toEqual([
        "Ada",
        "Unassigned",
        "Zara Quinn",
      ]);
    }
  );

  it("AC-3 keeps an explicit Descending Owner subgroup order sorting Unassigned by its label", () => {
    expect(
      subgroupLabels(ArtifactKind.Issue, TableGroupOrder.Descending)
    ).toEqual(["Zara Quinn", "Unassigned", "Ada"]);
  });
});

const OWNER_ADA = "00000000-0000-4000-8000-0000000000b2";
const OWNER_ZARA = "00000000-0000-4000-8000-0000000000b1";

const HEADERS: ListGroupHeader[] = [
  {
    key: "draft",
    count: 4,
    subgroups: [
      { key: OWNER_ZARA, count: 1, label: "Zara Quinn" },
      { key: OWNER_ADA, count: 2, label: "Ada" },
      { key: null, count: 1 },
    ],
  },
];

function projectionInput(
  artifactKind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue,
  secondaryGroupOrder: TableGroupOrder
) {
  return {
    artifactKind,
    artifacts: [],
    cells: {},
    customFields: [],
    documents: [],
    groupBy: "status",
    groupOrder: TableGroupOrder.Custom,
    headers: HEADERS,
    references: [],
    secondaryGroupBy: "owner",
    secondaryGroupOrder,
    showEmptyGroups: false,
    showEmptySubgroups: false,
    users: [
      { id: OWNER_ZARA, name: "Zara Quinn" },
      { id: OWNER_ADA, name: "Ada" },
    ],
  };
}

function subgroupLabels(
  artifactKind: typeof ArtifactKind.Document | typeof ArtifactKind.Issue,
  order: TableGroupOrder
): string[] {
  const { result } = renderHook(() =>
    useDocumentsKeysetGroupProjection(projectionInput(artifactKind, order))
  );
  return (result.current?.[0]?.subgroups ?? []).map(
    (subgroup) => subgroup.label
  );
}
