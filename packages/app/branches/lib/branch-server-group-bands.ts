import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import {
  BranchListGroupField,
  type BranchListGrouping,
} from "@repo/api/src/types/branch-list-contract";
import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import { presentArtifactStatusBand } from "@repo/app/shared/components/artifact-status/artifact-status-group-band";
import { pagedListCellId } from "@repo/app/shared/hooks/use-paged-list-cells";
import { artifactStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import { orderGroupEntries } from "@repo/app/shared/lib/table-grouping";
import type {
  TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import { branchListRepositoryDisplayLabels } from "@repo/lib/branches/branch-list-page";
import {
  type BranchGroupBand,
  branchOwnerBandForKey,
  branchRepositoryBandForKey,
  branchStatusBandForKey,
} from "./branch-column-view-model";
import {
  branchPriorityBandForKey,
  compareBranchPriorityKeys,
} from "./branch-priority-band";
import type { BranchRow } from "./branch-row";

export type BranchServerCellKeys = {
  groupKey: string | null;
  secondaryGroupKey?: string | null;
};

export function branchServerBandHeaders(
  headers: readonly ListGroupHeader[],
  grouping: BranchListGrouping
): {
  headers: ListGroupHeader[];
  cellKeys: ReadonlyMap<string, BranchServerCellKeys>;
} {
  const nameBand = branchBandNamer(headers, grouping);
  const cellKeys = new Map<string, BranchServerCellKeys>();
  const rekeyed = headers.map((header) => {
    const key = nameBand(grouping.groupBy, header).key;
    if (
      header.subgroups === undefined ||
      grouping.secondaryGroupBy === undefined
    ) {
      cellKeys.set(pagedListCellId(key, null), { groupKey: header.key });
      return { ...header, key };
    }
    const secondary = grouping.secondaryGroupBy;
    return {
      ...header,
      key,
      subgroups: header.subgroups.map((subgroup) => {
        const subKey = nameBand(secondary, subgroup).key;
        cellKeys.set(pagedListCellId(key, subKey), {
          groupKey: header.key,
          secondaryGroupKey: subgroup.key,
        });
        return { ...subgroup, key: subKey };
      }),
    };
  });
  return { headers: rekeyed, cellKeys };
}

export function buildBranchServerBands({
  cellRowIds,
  grouping,
  headers,
  rows,
  tableGrouping,
}: {
  cellRowIds: Readonly<Record<string, readonly string[]>>;
  grouping: BranchListGrouping;
  headers: readonly ListGroupHeader[];
  rows: readonly BranchRow[];
  tableGrouping: TableGroupingState;
}): GridTableV2Group<BranchRow>[] {
  const nameBand = branchBandNamer(headers, grouping);
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const cellRows = (id: string) =>
    (cellRowIds[id] ?? []).flatMap((rowId) => {
      const row = rowsById.get(rowId);
      return row ? [row] : [];
    });
  const band = (
    field: BranchListGroupField,
    header: ListGroupHeader,
    items: BranchRow[]
  ): RankedBand => ({
    rawKey: header.key,
    field,
    group: {
      ...nameBand(field, header),
      count: header.count,
      items,
    },
  });
  const bands = headers.map((header) => {
    const key = nameBand(grouping.groupBy, header).key;
    const secondary = grouping.secondaryGroupBy;
    if (header.subgroups === undefined || secondary === undefined) {
      return band(
        grouping.groupBy,
        header,
        cellRows(pagedListCellId(key, null))
      );
    }
    const subgroups = orderBands(
      header.subgroups.map((subgroup) =>
        band(
          secondary,
          subgroup,
          cellRows(pagedListCellId(key, nameBand(secondary, subgroup).key))
        )
      ),
      tableGrouping.secondary.order
    );
    const ranked = band(
      grouping.groupBy,
      header,
      subgroups.flatMap((subgroup) => subgroup.items)
    );
    return { ...ranked, group: { ...ranked.group, subgroups } };
  });
  return orderBands(bands, tableGrouping.primary.order);
}

type RankedBand = {
  rawKey: string | null;
  field: BranchListGroupField;
  group: GridTableV2Group<BranchRow>;
};

function branchBandNamer(
  headers: readonly ListGroupHeader[],
  grouping: BranchListGrouping
): (field: BranchListGroupField, header: ListGroupHeader) => BranchGroupBand {
  const repositoryLabels = branchListRepositoryDisplayLabels(
    repositoryKeys(headers, grouping)
  );
  return (field, header) => {
    switch (field) {
      case BranchListGroupField.Owner:
        return branchOwnerBandForKey(header.key ?? "", header.label);
      case BranchListGroupField.Repository:
        return branchRepositoryBandForKey(header.key, repositoryLabels);
      case BranchListGroupField.Status:
        return branchStatusBandForKey(header.key);
      case BranchListGroupField.Priority:
        return branchPriorityBandForKey(header.key);
      default: {
        const unreachable: never = field;
        return unreachable;
      }
    }
  };
}

function repositoryKeys(
  headers: readonly ListGroupHeader[],
  grouping: BranchListGrouping
): string[] {
  const keys = new Set<string>();
  for (const header of headers) {
    if (grouping.groupBy === BranchListGroupField.Repository && header.key) {
      keys.add(header.key);
    }
    if (grouping.secondaryGroupBy === BranchListGroupField.Repository) {
      for (const subgroup of header.subgroups ?? []) {
        if (subgroup.key) {
          keys.add(subgroup.key);
        }
      }
    }
  }
  return [...keys];
}

function orderBands(
  bands: readonly RankedBand[],
  order: TableGroupOrder
): GridTableV2Group<BranchRow>[] {
  return orderGroupEntries(
    bands.map(
      (entry) =>
        [entry.group.key, { ...entry, label: entry.group.label }] as const
    ),
    order,
    [],
    {
      compare: ([leftKey, left], [rightKey, right]) =>
        left.field === BranchListGroupField.Priority
          ? compareBranchPriorityKeys(left.rawKey, right.rawKey) ||
            leftKey.localeCompare(rightKey)
          : left.label.localeCompare(right.label) ||
            leftKey.localeCompare(rightKey),
      reverseDescending: true,
    }
  ).map(([, entry]) =>
    entry.field === BranchListGroupField.Status
      ? presentArtifactStatusBand(
          entry.group,
          artifactStatusFacet(ArtifactStatusVocabulary.Branch, entry.rawKey)
        )
      : entry.group
  );
}
