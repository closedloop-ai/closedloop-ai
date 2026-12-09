import { Priority } from "@repo/api/src/types/common";
import type { ListGroupHeader } from "@repo/api/src/types/list-page-contract";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { pagedListCellId } from "@repo/app/shared/hooks/use-paged-list-cells";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import {
  PRIORITY_LABEL_NONE,
  PRIORITY_LABELS,
} from "@repo/design-system/lib/priority-order";
import { describe, expect, it } from "vitest";
import { resolveHarnessLabel } from "../../../lib/harness-labels";
import { SESSION_GROUP_UNSPECIFIED } from "../../../lib/session-grouping";
import {
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_MODEL_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
} from "../../../lib/sessions-table-columns";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { buildSessionsKeysetGroups } from "../sessions-list-keyset-groups";

const OWNER_A = "00000000-0000-4000-8000-00000000000a";
const OWNER_B = "00000000-0000-4000-8000-00000000000b";

describe("buildSessionsKeysetGroups (PLN-2230 D11)", () => {
  it("renders every header with its server count, holding only its own cell's rows", () => {
    const rows = [
      createSessionTableRowFixture({
        id: "a-1",
        owner: { id: OWNER_A, name: "Ada" },
      }),
      createSessionTableRowFixture({
        id: "a-2",
        owner: { id: OWNER_A, name: "Ada" },
      }),
    ];

    const bands = buildSessionsKeysetGroups({
      cellRowIds: { [pagedListCellId(OWNER_A, null)]: ["a-1", "a-2"] },
      grouping: primary(SESSIONS_OWNER_COLUMN_ID, TableGroupOrder.Custom),
      headers: [
        { key: OWNER_B, count: 40 },
        { key: OWNER_A, count: 9 },
        { key: null, count: 3 },
      ],
      resolveOwnerName: (id) => (id === OWNER_B ? "Bea" : undefined),
      rows,
    });

    expect(
      bands.map(({ key, label, count, items }) => ({
        key,
        label,
        count,
        ids: items.map((row) => row.id),
      }))
    ).toEqual([
      { key: OWNER_B, label: "Bea", count: 40, ids: [] },
      { key: OWNER_A, label: "Ada", count: 9, ids: ["a-1", "a-2"] },
      {
        key: ARTIFACT_GROUP_NO_VALUE,
        label: UNASSIGNED_ASSIGNEE_LABEL,
        count: 3,
        ids: [],
      },
    ]);
  });

  it("names an unloaded Owner band from the window's usage before the roster, so it does not reorder when its rows land", () => {
    const grouping = primary(
      SESSIONS_OWNER_COLUMN_ID,
      TableGroupOrder.Ascending
    );
    const headers: ListGroupHeader[] = [
      { key: OWNER_A, count: 9 },
      { key: OWNER_B, count: 40 },
    ];
    const usage = {
      byUser: [usageByUser(OWNER_A, "Zed"), usageByUser(OWNER_B, "Ada")],
    };
    const resolveOwnerName = () => "Roster name";
    const unloaded = buildSessionsKeysetGroups({
      cellRowIds: {},
      grouping,
      headers,
      resolveOwnerName,
      rows: [],
      usage,
    });
    const loaded = buildSessionsKeysetGroups({
      cellRowIds: { [pagedListCellId(OWNER_A, null)]: ["a-1"] },
      grouping,
      headers,
      resolveOwnerName,
      rows: [
        createSessionTableRowFixture({
          id: "a-1",
          owner: { id: OWNER_A, name: "Zed" },
        }),
      ],
      usage,
    });

    for (const bands of [unloaded, loaded]) {
      expect(bands.map(({ key, label }) => ({ key, label }))).toEqual([
        { key: OWNER_B, label: "Ada" },
        { key: OWNER_A, label: "Zed" },
      ]);
    }
  });

  it("ISS-13930 keeps Owner band keys and counts in place while the middle band collapses and expands", () => {
    const OWNER_C = "00000000-0000-4000-8000-00000000000c";
    const headers: ListGroupHeader[] = [
      { key: OWNER_A, count: 2 },
      { key: OWNER_B, count: 5 },
      { key: OWNER_C, count: 1 },
    ];
    const owners = { [OWNER_A]: "Ada", [OWNER_B]: "Bea", [OWNER_C]: "Cy" };
    const rows = Object.entries(owners).map(([id, name]) =>
      createSessionTableRowFixture({ id: `row-${id}`, owner: { id, name } })
    );
    const cellRowIds = (withMiddle: boolean) =>
      Object.fromEntries(
        Object.keys(owners)
          .filter((id) => withMiddle || id !== OWNER_B)
          .map((id) => [pagedListCellId(id, null), [`row-${id}`]])
      );
    const project = (withMiddle: boolean) =>
      buildSessionsKeysetGroups({
        cellRowIds: cellRowIds(withMiddle),
        grouping: primary(SESSIONS_OWNER_COLUMN_ID, TableGroupOrder.Custom),
        headers,
        rows,
      }).map(({ key, count }) => [key, count]);

    for (const bands of [project(true), project(false), project(true)]) {
      expect(bands).toEqual([
        [OWNER_A, 2],
        [OWNER_B, 5],
        [OWNER_C, 1],
      ]);
    }
  });

  it("names a Harness group with no harness apart from the claude group", () => {
    const bands = buildSessionsKeysetGroups({
      cellRowIds: {},
      grouping: primary(SESSIONS_HARNESS_COLUMN_ID, TableGroupOrder.Custom),
      headers: [
        { key: "claude", count: 2 },
        { key: null, count: 1 },
      ],
      rows: [],
    });

    expect(bands.map(({ key, label }) => ({ key, label }))).toEqual([
      { key: "claude", label: resolveHarnessLabel("claude") },
      { key: ARTIFACT_GROUP_NO_VALUE, label: SESSION_GROUP_UNSPECIFIED },
    ]);
  });

  it("orders Priority bands by urgency and nests each header's cells", () => {
    const headers: ListGroupHeader[] = [
      {
        key: null,
        count: 2,
        subgroups: [{ key: "opus", count: 2 }],
      },
      {
        key: Priority.Low,
        count: 1,
        subgroups: [{ key: null, count: 1 }],
      },
      {
        key: Priority.Urgent,
        count: 1,
        subgroups: [{ key: "opus", count: 1 }],
      },
    ];
    const rows = [createSessionTableRowFixture({ id: "urgent-opus" })];

    const bands = buildSessionsKeysetGroups({
      cellRowIds: {
        [pagedListCellId(Priority.Urgent, "opus")]: ["urgent-opus"],
      },
      grouping: {
        ...primary(SESSIONS_PRIORITY_COLUMN_ID, TableGroupOrder.Ascending),
        secondary: {
          fieldId: SESSIONS_MODEL_COLUMN_ID,
          order: TableGroupOrder.Custom,
          showEmptyGroups: false,
        },
      },
      headers,
      rows,
    });

    expect(
      bands.map((band) => ({
        label: band.label,
        subgroups: band.subgroups?.map((subgroup) => ({
          key: subgroup.key,
          ids: subgroup.items.map((row) => row.id),
        })),
      }))
    ).toEqual([
      {
        label: PRIORITY_LABELS.URGENT,
        subgroups: [{ key: "opus", ids: ["urgent-opus"] }],
      },
      {
        label: PRIORITY_LABELS.LOW,
        subgroups: [{ key: ARTIFACT_GROUP_NO_VALUE, ids: [] }],
      },
      {
        label: PRIORITY_LABEL_NONE,
        subgroups: [{ key: "opus", ids: [] }],
      },
    ]);
  });
});

function usageByUser(userId: string, userName: string) {
  return {
    userId,
    userName,
    userEmail: `${userId}@example.com`,
    userAvatarUrl: null,
    sessionCount: 1,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCost: 0,
  };
}

function primary(fieldId: string, order: TableGroupOrder): TableGroupingState {
  return {
    ...EMPTY_TABLE_GROUPING,
    primary: { fieldId, order, showEmptyGroups: false },
  };
}
