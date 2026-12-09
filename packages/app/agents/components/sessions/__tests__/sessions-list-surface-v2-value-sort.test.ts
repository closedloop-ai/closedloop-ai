import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { Priority } from "@repo/api/src/types/common";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { TableGroupOrder } from "@repo/design-system/components/ui/table-toolbar-model";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { agentSessionToSessionTableRow } from "../../../lib/session-table-row";
import {
  SESSIONS_AUTONOMY_COLUMN_ID,
  SESSIONS_COLUMN_SPECS,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
  SESSIONS_UPDATED_COLUMN_ID,
} from "../../../lib/sessions-table-columns";
import {
  createAgentSessionListItemFixture,
  createSessionTableRowFixture,
  HOUR_MS,
  MINUTE_MS,
  SESSION_FIXTURE_NOW_MS,
} from "../session-list-fixtures";
import {
  buildGroups,
  isSortableSpec,
  SESSIONS_SORTABLE_IDS_WITHOUT_SORT_RULE,
  sortRows,
} from "../sessions-list-surface-rows";
import type { SessionsListSortField } from "../sessions-list-view-state";

const NOW = new Date("2026-06-01T15:00:00.000Z");

function terminalSession(
  overrides: Record<string, unknown>
): AgentSessionListItem {
  return createAgentSessionListItemFixture({
    prs: [],
    prsMerged: 0,
    status: SESSION_STATUS.INACTIVE,
    ...overrides,
  });
}

const SESSION_A = terminalSession({
  id: "ses-a",
  name: "a",
  startedAt: new Date("2026-05-27T15:00:00.000Z"),
  endedAt: new Date("2026-05-27T15:09:00.000Z"),
  lastActivityAt: new Date("2026-05-27T15:09:00.000Z"),
  recordUpdatedAt: new Date("2026-06-01T14:50:00.000Z"),
  estimatedCost: 100,
});

const SESSION_B = terminalSession({
  id: "ses-b",
  name: "b",
  startedAt: new Date("2026-06-01T12:00:00.000Z"),
  endedAt: new Date("2026-06-01T14:40:00.000Z"),
  lastActivityAt: new Date("2026-06-01T14:40:00.000Z"),
  recordUpdatedAt: new Date("2026-06-01T14:40:00.000Z"),
  estimatedCost: 1234,
});

const SESSION_C = terminalSession({
  id: "ses-c",
  name: "c",
  startedAt: new Date("2026-06-01T14:15:00.000Z"),
  endedAt: new Date("2026-06-01T14:20:00.000Z"),
  lastActivityAt: new Date("2026-06-01T14:20:00.000Z"),
  recordUpdatedAt: new Date("2026-06-01T14:20:00.000Z"),
  estimatedCost: 9.5,
});

const LABEL_READERS: Readonly<
  Record<string, (row: SessionTableRow) => string>
> = {
  cost: (row) => row.costLabel,
  duration: (row) => row.durationLabel ?? "",
  started: (row) => row.startedLabel ?? "",
  updated: (row) => row.updatedLabel ?? "",
  lastActivity: (row) => row.lastActivityLabel ?? "",
};

let rows: SessionTableRow[] = [];

beforeAll(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  try {
    rows = [SESSION_A, SESSION_B, SESSION_C].map((item) =>
      agentSessionToSessionTableRow(item, null, { now: NOW })
    );
  } finally {
    vi.useRealTimers();
  }
});

afterEach(() => {
  vi.useRealTimers();
});

describe("SessionsListSurfaceV2 value-sort fixture", () => {
  it("leaves no frozen clock installed for the cases that follow", () => {
    expect(vi.isFakeTimers()).toBe(false);
  });
});

function idsSortedBy(
  field: SessionsListSortField,
  direction: "asc" | "desc"
): string[] {
  return sortRows(rows, field, direction).map((row) => row.id);
}

function idsInLexicographicLabelOrder(field: string): string[] {
  const readLabel = LABEL_READERS[field];
  return [...rows]
    .sort((left, right) =>
      (readLabel?.(left) ?? "").localeCompare(readLabel?.(right) ?? "")
    )
    .map((row) => row.id);
}

const VALUE_SORTED_CASES: readonly {
  field: SessionsListSortField;
  ascending: readonly string[];
}[] = [
  { field: "cost", ascending: ["ses-c", "ses-a", "ses-b"] },
  { field: "duration", ascending: ["ses-c", "ses-a", "ses-b"] },
  { field: "started", ascending: ["ses-a", "ses-b", "ses-c"] },
  { field: "updated", ascending: ["ses-c", "ses-b", "ses-a"] },
  { field: "lastActivity", ascending: ["ses-a", "ses-c", "ses-b"] },
];

describe("SessionsListSurfaceV2 value sorting", () => {
  for (const { field, ascending } of VALUE_SORTED_CASES) {
    it(`sorts ${field} by its underlying value, not its label`, () => {
      expect(idsInLexicographicLabelOrder(field)).not.toEqual(ascending);
      expect(idsSortedBy(field, "asc")).toEqual(ascending);
      expect(idsSortedBy(field, "desc")).toEqual([...ascending].reverse());
    });
  }
});

const UNMEASURED_ROW: SessionTableRow = createSessionTableRowFixture({
  id: "ses-unmeasured",
  costLabel: "—",
  costValue: null,
  durationLabel: null,
  durationMs: null,
  startedLabel: null,
  startedAtMs: null,
  updatedLabel: null,
  updatedAtMs: null,
  lastActivityLabel: null,
  lastActivityAtMs: null,
});

describe("SessionsListSurfaceV2 value sorting with no value", () => {
  for (const { field, ascending } of VALUE_SORTED_CASES) {
    it(`parks a ${field}-less row last in both directions`, () => {
      const mixed = [UNMEASURED_ROW, ...rows];

      expect(sortRows(mixed, field, "asc").at(-1)?.id).toBe("ses-unmeasured");
      expect(sortRows(mixed, field, "desc").at(-1)?.id).toBe("ses-unmeasured");
      expect(sortRows(mixed, field, "asc")[0]?.id).toBe(ascending[0]);
    });
  }
});

describe("SessionsListSurfaceV2 priority sort with a member this build does not know", () => {
  const unknown = createSessionTableRowFixture({
    id: "ses-unknown-priority",
    priority: "CRITICAL" as Priority,
  });
  const unset = createSessionTableRowFixture({
    id: "ses-unset-priority",
    priority: null,
  });
  const ranked = [
    createSessionTableRowFixture({ id: "ses-high", priority: Priority.High }),
    createSessionTableRowFixture({ id: "ses-low", priority: Priority.Low }),
  ];

  it("parks the unknown member with the unset row, after every ranked one, in both directions", () => {
    const mixed = [unknown, ...ranked, unset];
    const ascending = sortRows(mixed, SESSIONS_PRIORITY_COLUMN_ID, "asc").map(
      (row) => row.id
    );
    const descending = sortRows(mixed, SESSIONS_PRIORITY_COLUMN_ID, "desc").map(
      (row) => row.id
    );

    expect(ascending.slice(0, 2)).toEqual(["ses-high", "ses-low"]);
    expect(descending.slice(0, 2)).toEqual(["ses-low", "ses-high"]);
    for (const order of [ascending, descending]) {
      expect(new Set(order.slice(2))).toEqual(
        new Set(["ses-unknown-priority", "ses-unset-priority"])
      );
    }
  });
});

const FIXTURE_DEFAULT_VALUE_CASES: readonly {
  field: SessionsListSortField;
  smaller: Partial<SessionTableRow>;
}[] = [
  { field: "cost", smaller: { costLabel: "$1.00", costValue: 1 } },
  {
    field: "duration",
    smaller: { durationLabel: "1m", durationMs: MINUTE_MS },
  },
  {
    field: "started",
    smaller: {
      startedLabel: "9h ago",
      startedAtMs: SESSION_FIXTURE_NOW_MS - 9 * HOUR_MS,
    },
  },
  {
    field: "lastActivity",
    smaller: {
      lastActivityLabel: "9h ago",
      lastActivityAtMs: SESSION_FIXTURE_NOW_MS - 9 * HOUR_MS,
    },
  },
];

describe("shared session row fixture", () => {
  for (const { field, smaller } of FIXTURE_DEFAULT_VALUE_CASES) {
    it(`carries the ${field} value behind the label its default states`, () => {
      const rowsToSort = [
        createSessionTableRowFixture({ id: "smaller", ...smaller }),
        createSessionTableRowFixture({ id: "fixture-default" }),
      ];

      expect(sortRows(rowsToSort, field, "desc").map((row) => row.id)).toEqual([
        "fixture-default",
        "smaller",
      ]);
    });
  }
});

const RECORD_UPDATE_SKEWED_ROW: SessionTableRow = createSessionTableRowFixture({
  id: "ses-skewed",
  lastActivityLabel: "5m ago",
  lastActivityAtMs: NOW.getTime() - 300_000,
  updatedLabel: null,
  updatedAtMs: null,
});

describe("SessionsListSurfaceV2 Updated projection", () => {
  it("bands a row with no recordUpdatedAt under the empty glyph its cell shows, not its Last active time", () => {
    const groups = buildGroups([RECORD_UPDATE_SKEWED_ROW], {
      primary: {
        fieldId: SESSIONS_UPDATED_COLUMN_ID,
        order: TableGroupOrder.Ascending,
        showEmptyGroups: false,
      },
      secondary: {
        fieldId: null,
        order: TableGroupOrder.Ascending,
        showEmptyGroups: false,
      },
    });

    expect(groups).toHaveLength(1);
    expect(groups[0]?.label).toBe("—");
    expect(groups[0]?.label).not.toBe(
      RECORD_UPDATE_SKEWED_ROW.lastActivityLabel
    );
  });

  it("still bands a row that HAS a recordUpdatedAt under its own Updated label", () => {
    const groups = buildGroups(
      [
        createSessionTableRowFixture({
          id: "ses-updated",
          updatedLabel: "1h ago",
        }),
      ],
      {
        primary: {
          fieldId: SESSIONS_UPDATED_COLUMN_ID,
          order: TableGroupOrder.Ascending,
          showEmptyGroups: false,
        },
        secondary: {
          fieldId: null,
          order: TableGroupOrder.Ascending,
          showEmptyGroups: false,
        },
      }
    );

    expect(groups[0]?.label).toBe("1h ago");
  });
});

const PINNED_SORTABLE_COLUMN_IDS: readonly string[] = [
  "autonomy",
  "cost",
  "duration",
  "harness",
  "lastActivity",
  "model",
  "owner",
  "priority",
  "repo",
  "started",
  "status",
  "updated",
];

const PINNED_VALUE_SORTED_COLUMN_IDS: readonly string[] = [
  "autonomy",
  "cost",
  "duration",
  "lastActivity",
  "priority",
  "started",
  "status",
  "updated",
];

describe("SessionsListSurfaceV2 sortable-column guard", () => {
  it("states a sort rule for every column the geometry marks sortable", () => {
    expect(SESSIONS_SORTABLE_IDS_WITHOUT_SORT_RULE).toEqual([]);
  });

  it("marks exactly the pinned set of columns sortable", () => {
    expect(
      SESSIONS_COLUMN_SPECS.filter(isSortableSpec)
        .map((spec) => spec.id)
        .sort()
    ).toEqual([...PINNED_SORTABLE_COLUMN_IDS].sort());
  });

  it("sorts exactly the pinned set of columns by value", () => {
    for (const id of PINNED_VALUE_SORTED_COLUMN_IDS) {
      expect(sortsByValue(id)).toBe(true);
    }
    for (const id of PINNED_SORTABLE_COLUMN_IDS.filter(
      (candidate) => !PINNED_VALUE_SORTED_COLUMN_IDS.includes(candidate)
    )) {
      expect(sortsByValue(id)).toBe(false);
    }
  });

  it("marks Autonomy sortable by its numeric value", () => {
    const autonomy = SESSIONS_COLUMN_SPECS.find(
      (spec) => spec.id === SESSIONS_AUTONOMY_COLUMN_ID
    );
    expect(autonomy).toBeDefined();
    expect(autonomy && isSortableSpec(autonomy)).toBe(true);
    expect(sortsByValue(SESSIONS_AUTONOMY_COLUMN_ID)).toBe(true);
  });
});

function sortsByValue(columnId: string): boolean {
  const low = createSessionTableRowFixture({
    autonomy: 9,
    id: "low",
    costLabel: "$9.50",
    costValue: 9.5,
    durationLabel: "9m",
    durationMs: 540_000,
    startedLabel: "5 days ago",
    startedAtMs: 1,
    updatedLabel: "5 days ago",
    updatedAtMs: 1,
    lastActivityLabel: "5 days ago",
    lastActivityAtMs: 1,
    harness: "zeta",
    model: "zeta",
    repo: "zeta",
    status: SESSION_STATUS.INACTIVE,
    user: { id: "u-low", name: "Zoe" },
    priority: Priority.Urgent,
  });
  const high = createSessionTableRowFixture({
    autonomy: 100,
    id: "high",
    costLabel: "$1,234.00",
    costValue: 1234,
    durationLabel: "2h 40m",
    durationMs: 9_600_000,
    startedLabel: "10 min ago",
    startedAtMs: 2,
    updatedLabel: "10 min ago",
    updatedAtMs: 2,
    lastActivityLabel: "10 min ago",
    lastActivityAtMs: 2,
    harness: "alpha",
    model: "alpha",
    repo: "alpha",
    status: SESSION_STATUS.ACTIVE,
    user: { id: "u-high", name: "Ada" },
    priority: Priority.Medium,
  });

  return (
    sortRows([high, low], columnId as SessionsListSortField, "asc")[0]?.id ===
    "low"
  );
}

describe("sortRows Status (ISS-13971)", () => {
  const rows = [
    createSessionTableRowFixture({
      id: "active",
      status: SESSION_STATUS.ACTIVE,
    }),
    createSessionTableRowFixture({ id: "error", status: SESSION_STATUS.ERROR }),
    createSessionTableRowFixture({
      id: "inactive",
      status: SESSION_STATUS.INACTIVE,
    }),
  ];

  it("orders by the visible label, A to Z ascending and Z to A descending", () => {
    const ids = (direction: "asc" | "desc") =>
      sortRows(rows, SESSIONS_STATUS_COLUMN_ID, direction).map((row) => row.id);

    expect(ids("asc")).toEqual(["error", "inactive", "active"]);
    expect(ids("desc")).toEqual(["active", "inactive", "error"]);
  });
});
