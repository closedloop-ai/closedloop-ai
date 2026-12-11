import { DISPLAYED_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import {
  compareListQueryText,
  ListQueryTextOrdering,
} from "@repo/api/src/types/list-query-ordering-semantics";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import {
  compareGroupLabelText,
  orderGroupEntries,
} from "@repo/app/shared/lib/table-grouping";
import type { GridTableV2Group as GridTableGroup } from "@repo/design-system/components/ui/grid-table-v2";
import {
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { genericArtifactRootFacets } from "../../generic-artifact-status";
import { ArtifactKind, type GenericArtifact } from "../fixtures";
import type { ArtifactGroupOrder } from "./artifact-list-model";
import { EDITABLE_OWNERS } from "./artifact-list-owners";

export type ArtifactGroupDefinition = {
  key: string;
  label: string;
};

type ArtifactGroupBucket = {
  items: GenericArtifact[];
  label: string;
};

export function unknownStatusGroupDefinition(): ArtifactGroupDefinition {
  return {
    key: DISPLAYED_ARTIFACT_STATUS.Unknown,
    label: artifactStatusLabel({
      normalized: { root: DISPLAYED_ARTIFACT_STATUS.Unknown },
      raw: null,
      vocabulary: ArtifactStatusVocabulary.Issue,
    }),
  };
}

export function isUnknownStatusRoot(root: string): boolean {
  return root === DISPLAYED_ARTIFACT_STATUS.Unknown;
}

export function artifactGroupDefinitions(
  fieldId: string,
  representedKinds: readonly ArtifactKind[] = Object.values(ArtifactKind),
  includeUnknown = false,
  ownerArtifacts?: readonly GenericArtifact[]
): ArtifactGroupDefinition[] {
  if (fieldId === "status") {
    const definitions = genericArtifactRootFacets(representedKinds).map(
      (facet) => ({
        key: facet.normalized.root,
        label: artifactStatusLabel(facet),
      })
    );
    return includeUnknown
      ? [...definitions, unknownStatusGroupDefinition()]
      : definitions;
  }
  if (fieldId === "owner") {
    if (ownerArtifacts?.some((artifact) => artifact.ownerId !== undefined)) {
      const owners = new Map<string, ArtifactGroupDefinition>();
      for (const artifact of ownerArtifacts) {
        if (artifact.ownerId && !owners.has(artifact.ownerId)) {
          owners.set(artifact.ownerId, {
            key: artifact.ownerId,
            label: artifact.owner,
          });
        }
      }
      return orderOwnerGroupDefinitions([
        ...owners.values(),
        { key: ARTIFACT_GROUP_NO_VALUE, label: "Unassigned" },
      ]);
    }
    return orderOwnerGroupDefinitions([
      ...EDITABLE_OWNERS.map((owner) => ({
        key: owner.name,
        label: owner.name,
      })),
      { key: ARTIFACT_GROUP_NO_VALUE, label: "Unassigned" },
    ]);
  }
  return [];
}

export function buildArtifactSubgroups({
  artifacts,
  definitions,
  descriptorForArtifact,
  order,
  showEmpty,
}: {
  artifacts: readonly GenericArtifact[];
  definitions: readonly ArtifactGroupDefinition[];
  descriptorForArtifact: (artifact: GenericArtifact) => ArtifactGroupDefinition;
  order: ArtifactGroupOrder;
  showEmpty: boolean;
}): GridTableGroup<GenericArtifact>[] {
  const subgroups = new Map<string, ArtifactGroupBucket>();
  for (const artifact of artifacts) {
    const descriptor = descriptorForArtifact(artifact);
    const current = subgroups.get(descriptor.key);
    subgroups.set(descriptor.key, {
      items: [...(current?.items ?? []), artifact],
      label: descriptor.label,
    });
  }
  if (showEmpty) {
    for (const definition of definitions) {
      if (!subgroups.has(definition.key)) {
        subgroups.set(definition.key, { items: [], label: definition.label });
      }
    }
  }
  return orderGroupEntries(
    [...subgroups.entries()].filter(
      ([, subgroup]) => showEmpty || subgroup.items.length > 0
    ),
    order,
    definitions.map((definition) => definition.key)
  ).map(([key, subgroup]) => ({
    items: subgroup.items,
    key,
    label: subgroup.label,
  }));
}

export const ARTIFACT_GROUP_NO_VALUE = "No value";

export function orderOwnerGroupDefinitions<T extends ArtifactGroupDefinition>(
  definitions: readonly T[],
  isNamed: (definition: T) => boolean = () => true
): T[] {
  const owners = definitions.filter(
    (definition) => definition.key !== ARTIFACT_GROUP_NO_VALUE
  );
  const named = owners
    .filter(isNamed)
    .sort(
      (left, right) =>
        compareGroupLabelText(left.label, right.label) ||
        compareListQueryText(
          left.label,
          right.label,
          ListQueryTextOrdering.CodeUnit
        ) ||
        compareListQueryText(
          left.key,
          right.key,
          ListQueryTextOrdering.CodeUnit
        )
    );
  const unnamed = owners.filter((definition) => !isNamed(definition));
  const unassigned = definitions.filter(
    (definition) => definition.key === ARTIFACT_GROUP_NO_VALUE
  );
  return [...named, ...unnamed, ...unassigned];
}

export function withOwnerSubgroupResting(
  current: TableGroupingState,
  next: TableGroupingState,
  secondaryOrderChosen = false
): TableGroupingState {
  const ownerNewlySecond =
    next.secondary.fieldId === "owner" &&
    current.primary.fieldId !== "owner" &&
    current.secondary.fieldId !== "owner";
  return ownerNewlySecond &&
    !secondaryOrderChosen &&
    next.secondary.order === TableGroupOrder.Ascending
    ? {
        ...next,
        secondary: { ...next.secondary, order: TableGroupOrder.Custom },
      }
    : next;
}
