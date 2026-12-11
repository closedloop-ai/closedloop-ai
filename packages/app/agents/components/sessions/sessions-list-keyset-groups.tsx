"use client";

import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import { foldToDisplayedSessionStatus } from "@repo/api/src/types/session-status";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { pagedListCellId } from "@repo/app/shared/hooks/use-paged-list-cells";
import { sessionStatusFacet } from "@repo/app/shared/lib/artifact-status-adapter";
import type { PagedListSource } from "@repo/app/shared/lib/paged-list-source";
import { orderGroupEntries } from "@repo/app/shared/lib/table-grouping";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import {
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import {
  comparePriorityByRank,
  priorityLabel,
} from "@repo/design-system/lib/priority-order";
import { useMemo } from "react";
import type { AgentSessionsKeysetGrouping } from "../../data-source/agent-sessions-keyset";
import { resolveHarnessLabel } from "../../lib/harness-labels";
import {
  resolveOwnerChipLabel,
  type SessionOwnerNameResolver,
} from "../../lib/session-active-filter-chips";
import { SESSION_GROUP_UNSPECIFIED } from "../../lib/session-grouping";
import { sessionsKeysetGrouping } from "../../lib/sessions-keyset-grouping";
import {
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_MODEL_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "../../lib/sessions-table-columns";
import { SessionStatusGroupIcon } from "./session-group-icons";
import type { SessionsCustomFieldsController } from "./sessions-list-custom-fields";
import {
  ownerName,
  type SessionsGroupableColumnId,
} from "./sessions-list-group-values";
import { sessionsCustomFieldBandLabel } from "./sessions-list-keyset-custom-field-labels";
import { SESSIONS_EMPTY_BAND_LABEL } from "./sessions-list-surface-rows";

type BandName = Pick<GridTableV2Group<SessionTableRow>, "label" | "icon">;

type BandNamer = (
  key: string | null,
  firstRow: SessionTableRow | undefined,
  nameOwner: (userId: string) => string
) => BandName;

const KEYSET_BAND_NAMES = {
  [SESSIONS_STATUS_COLUMN_ID]: (key) => {
    const raw = key ?? "";
    const status = foldToDisplayedSessionStatus(raw);
    return {
      label: artifactStatusLabel(sessionStatusFacet(status, raw)),
      icon: <SessionStatusGroupIcon rawStatus={raw} status={status} />,
    };
  },
  [SESSIONS_OWNER_COLUMN_ID]: (key, firstRow, nameOwner) => {
    if (key === null) {
      return { label: UNASSIGNED_ASSIGNEE_LABEL };
    }
    return { label: firstRow ? ownerName(firstRow) : nameOwner(key) };
  },
  [SESSIONS_HARNESS_COLUMN_ID]: (key) => ({
    label: key ? resolveHarnessLabel(key) : SESSION_GROUP_UNSPECIFIED,
  }),
  [SESSIONS_MODEL_COLUMN_ID]: (key) => ({
    label: key || SESSIONS_EMPTY_BAND_LABEL,
  }),
  [SESSIONS_PRIORITY_COLUMN_ID]: (key) => ({ label: priorityLabel(key) }),
} as const satisfies Record<SessionsGroupableColumnId, BandNamer>;

const NAMER_BY_FIELD: Readonly<Record<string, BandNamer>> = Object.assign(
  Object.create(null),
  KEYSET_BAND_NAMES
);

export function useSessionsKeysetGridGroups({
  cellRowIds,
  customFields,
  grouping,
  pagedSource,
  resolveOwnerName,
  rows,
  usage,
}: {
  cellRowIds: Readonly<Record<string, readonly string[]>> | undefined;
  customFields?: SessionsCustomFieldsController;
  grouping: TableGroupingState;
  pagedSource:
    | Pick<
        PagedListSource<unknown, AgentSessionsKeysetGrouping>,
        "groups" | "groupRequest"
      >
    | undefined;
  resolveOwnerName?: SessionOwnerNameResolver;
  rows: readonly SessionTableRow[];
  usage?: Pick<AgentSessionUsageSummary, "byUser">;
}): GridTableV2Group<SessionTableRow>[] | undefined {
  const headers = pagedSource?.groups;
  const request = pagedSource?.groupRequest;
  const wanted = sessionsKeysetGrouping(grouping);
  const matches =
    request !== undefined &&
    wanted !== null &&
    request.groupBy === wanted.groupBy &&
    request.secondaryGroupBy === wanted.secondaryGroupBy;
  return useMemo(
    () =>
      matches && headers
        ? buildSessionsKeysetGroups({
            cellRowIds: cellRowIds ?? {},
            customFields,
            grouping,
            headers,
            resolveOwnerName,
            rows,
            usage,
          })
        : undefined,
    [
      cellRowIds,
      customFields,
      grouping,
      headers,
      matches,
      resolveOwnerName,
      rows,
      usage,
    ]
  );
}

export function buildSessionsKeysetGroups({
  cellRowIds,
  customFields,
  grouping,
  headers,
  resolveOwnerName,
  rows,
  usage,
}: {
  cellRowIds: Readonly<Record<string, readonly string[]>>;
  customFields?: SessionsCustomFieldsController;
  grouping: TableGroupingState;
  headers: readonly ListGroupHeader[];
  resolveOwnerName?: SessionOwnerNameResolver;
  rows: readonly SessionTableRow[];
  usage?: Pick<AgentSessionUsageSummary, "byUser">;
}): GridTableV2Group<SessionTableRow>[] {
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const inWindowNames = new Map(
    (usage?.byUser ?? []).map((entry) => [entry.userId, entry.userName])
  );
  const nameOwner = (userId: string) =>
    resolveOwnerChipLabel(userId, inWindowNames.get(userId), resolveOwnerName);
  const cellRows = (id: string) =>
    (cellRowIds[id] ?? []).flatMap((rowId) => {
      const row = rowsById.get(rowId);
      return row ? [row] : [];
    });
  const primary = grouping.primary.fieldId ?? "";
  const secondary = grouping.secondary.fieldId ?? "";
  const band = (
    field: string,
    header: ListGroupHeader,
    items: SessionTableRow[]
  ): GridTableV2Group<SessionTableRow> => ({
    key: header.key ?? ARTIFACT_GROUP_NO_VALUE,
    ...(NAMER_BY_FIELD[field]?.(header.key, items[0], nameOwner) ?? {
      label:
        sessionsCustomFieldBandLabel(field, header, items[0], customFields) ??
        header.key ??
        SESSIONS_EMPTY_BAND_LABEL,
    }),
    count: header.count,
    items,
    droppable: false,
  });
  const bands = headers.map((header) => {
    if (header.subgroups === undefined) {
      return band(primary, header, cellRows(pagedListCellId(header.key, null)));
    }
    const subgroups = orderKeysetBands(
      header.subgroups.map((subgroup) =>
        band(
          secondary,
          subgroup,
          cellRows(pagedListCellId(header.key, subgroup.key))
        )
      ),
      secondary,
      grouping.secondary.order
    );
    return {
      ...band(
        primary,
        header,
        subgroups.flatMap((subgroup) => subgroup.items)
      ),
      subgroups,
    };
  });
  return orderKeysetBands(bands, primary, grouping.primary.order);
}

function orderKeysetBands(
  bands: GridTableV2Group<SessionTableRow>[],
  field: string,
  order: TableGroupOrder
): GridTableV2Group<SessionTableRow>[] {
  if (order === TableGroupOrder.Custom || field === SESSIONS_STATUS_COLUMN_ID) {
    return bands;
  }
  const rawKey = (key: string) =>
    key === ARTIFACT_GROUP_NO_VALUE ? null : key;
  return orderGroupEntries(
    bands.map((entry) => [entry.key, entry] as const),
    order,
    [],
    {
      compare:
        field === SESSIONS_PRIORITY_COLUMN_ID
          ? ([leftKey], [rightKey]) =>
              comparePriorityByRank(rawKey(leftKey), rawKey(rightKey))
          : ([leftKey, left], [rightKey, right]) =>
              left.label.localeCompare(right.label) ||
              leftKey.localeCompare(rightKey),
    }
  ).map(([, entry]) => entry);
}

export function keysetBandRowCount(
  bands: readonly GridTableV2Group<SessionTableRow>[]
): number {
  return bands.reduce(
    (sum, band) => sum + (band.count ?? band.items.length),
    0
  );
}
