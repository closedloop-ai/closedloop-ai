import { Priority } from "@repo/api/src/types/common";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import { createSessionTableRowFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import {
  buildSessionGroups,
  coerceSessionGroupBy,
  compareSessionPriorityBands,
  hideSessionGroupedColumn,
  SESSION_GROUP_COLUMN_ID,
  SESSION_GROUP_UNATTRIBUTED_OWNER,
  SESSION_GROUP_UNSPECIFIED,
  SessionGroupBy,
} from "@repo/app/agents/lib/session-grouping";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import {
  PRIORITY_LABEL_NONE,
  PRIORITY_LABELS,
} from "@repo/design-system/lib/priority-order";
import { describe, expect, it } from "vitest";

function row(overrides: Partial<SessionTableRow>): SessionTableRow {
  return createSessionTableRowFixture({
    costLabel: "$1.00",
    durationLabel: "1m",
    lastActivityLabel: "1m ago",
    name: "a session",
    startedLabel: "1m ago",
    ...overrides,
  });
}

describe("buildSessionGroups by Priority (ISS-10332)", () => {
  it("orders bands most urgent first, unset after LOW, an omitted value last", () => {
    const groups = buildSessionGroups(
      [
        row({ id: "omitted" }),
        row({ id: "low", priority: Priority.Low }),
        row({ id: "none", priority: null }),
        row({ id: "urgent", priority: Priority.Urgent }),
        row({ id: "high", priority: Priority.High }),
        row({ id: "low-2", priority: Priority.Low }),
      ],
      SessionGroupBy.Priority
    );

    expect(groups?.map((group) => group.label)).toEqual([
      PRIORITY_LABELS.URGENT,
      PRIORITY_LABELS.HIGH,
      PRIORITY_LABELS.LOW,
      PRIORITY_LABEL_NONE,
      SESSION_GROUP_UNSPECIFIED,
    ]);
    expect(groups?.[2].items.map((item) => item.id)).toEqual(["low", "low-2"]);
  });

  it("ranks two representative rows the way the bands are ordered", () => {
    const omitted = row({ id: "omitted" });
    const none = row({ id: "none", priority: null });
    const low = row({ id: "low", priority: Priority.Low });
    const urgent = row({ id: "urgent", priority: Priority.Urgent });

    expect(compareSessionPriorityBands(urgent, low)).toBeLessThan(0);
    expect(compareSessionPriorityBands(low, none)).toBeLessThan(0);
    expect(compareSessionPriorityBands(none, omitted)).toBeLessThan(0);
    expect(compareSessionPriorityBands(omitted, omitted)).toBe(0);
    expect(compareSessionPriorityBands(undefined, urgent)).toBeGreaterThan(0);
  });
});

describe("buildSessionGroups (ISS-5315)", () => {
  it("returns undefined for the None dimension so the table renders a flat list", () => {
    expect(
      buildSessionGroups([row({ id: "a" })], SessionGroupBy.None)
    ).toBeUndefined();
  });

  it("bands by status, preserving the incoming row order within and between bands", () => {
    const groups = buildSessionGroups(
      [
        row({ id: "a", status: "active" }),
        row({ id: "b", status: "inactive" }),
        row({ id: "c", status: "active" }),
      ],
      SessionGroupBy.Status
    );

    expect(groups?.map((group) => group.label)).toEqual(["Active", "Inactive"]);
    expect(groups?.[0].items.map((item) => item.id)).toEqual(["a", "c"]);
    expect(groups?.[1].items.map((item) => item.id)).toEqual(["b"]);
  });

  it("bands by owner, folding a missing owner into one honest label", () => {
    const groups = buildSessionGroups(
      [
        row({ id: "a", user: { name: "Pascoe Birchall" } }),
        row({ id: "b", user: null }),
        row({ id: "c", user: { name: "   " } }),
      ],
      SessionGroupBy.Owner
    );

    expect(groups?.map((group) => group.label)).toEqual([
      "Pascoe Birchall",
      SESSION_GROUP_UNATTRIBUTED_OWNER,
    ]);
    expect(groups?.[1].items.map((item) => item.id)).toEqual(["b", "c"]);
  });

  it("bands by harness, labelling a blank harness rather than rendering an unnamed band", () => {
    const groups = buildSessionGroups(
      [row({ harness: "" })],
      SessionGroupBy.Harness
    );
    expect(groups?.[0].label).toBe(SESSION_GROUP_UNSPECIFIED);
  });

  it("ISS-10364: bands a legacy stale/unknown status under Active, not its own header", () => {
    const groups = buildSessionGroups(
      [
        row({ id: "a", status: SESSION_STATUS.ACTIVE }),
        row({ id: "b", status: "stale" }),
        row({ id: "c", status: "unknown" }),
      ],
      SessionGroupBy.Status
    );

    expect(groups?.map((group) => group.label)).toEqual([
      SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE],
    ]);
    expect(groups?.[0].items.map((item) => item.id)).toEqual(["a", "b", "c"]);
  });

  it("never puts a count in a band label", () => {
    const groups = buildSessionGroups(
      [row({ id: "a" }), row({ id: "b" })],
      SessionGroupBy.Status
    );
    expect(groups?.[0].items).toHaveLength(2);
    expect(groups?.[0].label).toBe(
      SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE]
    );
  });

  it("bands a failed session under the label its pill and chip use", () => {
    const groups = buildSessionGroups(
      [row({ id: "a", status: SESSION_STATUS.ERROR })],
      SessionGroupBy.Status
    );
    expect(groups?.[0].label).toBe(SESSION_STATUS_LABELS[SESSION_STATUS.ERROR]);
  });

  it("bands the Inactive rows that read as one state together", () => {
    const groups = buildSessionGroups(
      [
        row({ id: "a", status: SESSION_STATUS.INACTIVE }),
        row({ id: "c", status: SESSION_STATUS.INACTIVE }),
      ],
      SessionGroupBy.Status
    );

    expect(groups).toHaveLength(1);
    expect(groups?.[0].label).toBe(
      SESSION_STATUS_LABELS[SESSION_STATUS.INACTIVE]
    );
    expect(groups?.[0].items.map((item) => item.id)).toEqual(["a", "c"]);
  });

  it("bands harnesses that render as one badge into one band", () => {
    const groups = buildSessionGroups(
      [
        row({ id: "a", harness: "claude" }),
        row({ id: "b", harness: "Claude" }),
      ],
      SessionGroupBy.Harness
    );

    expect(groups).toHaveLength(1);
    expect(groups?.[0].label).toBe("Claude");
    expect(groups?.[0].items.map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("keeps two different owners who share a display name in two bands", () => {
    const groups = buildSessionGroups(
      [
        row({ id: "a", user: { id: "usr-1", name: "Alex" } }),
        row({ id: "b", user: { id: "usr-2", name: "Alex" } }),
        row({ id: "c", user: { id: "usr-1", name: "Alex" } }),
      ],
      SessionGroupBy.Owner
    );

    expect(groups).toHaveLength(2);
    expect(groups?.map((group) => group.label)).toEqual(["Alex", "Alex"]);
    expect(groups?.[0].items.map((item) => item.id)).toEqual(["a", "c"]);
    expect(groups?.[1].items.map((item) => item.id)).toEqual(["b"]);
  });

  it("maps each dimension to the column the table hides while banding on it", () => {
    expect(SESSION_GROUP_COLUMN_ID[SessionGroupBy.None]).toBeUndefined();
    expect(SESSION_GROUP_COLUMN_ID[SessionGroupBy.Status]).toBe("status");
    expect(SESSION_GROUP_COLUMN_ID[SessionGroupBy.Harness]).toBe("harness");
    expect(SESSION_GROUP_COLUMN_ID[SessionGroupBy.Owner]).toBe("owner");
  });

  it("removes the banded column from the visible set, and only that column", () => {
    const visible = new Set(["status", "harness", "owner", "repo"]);

    expect([
      ...(hideSessionGroupedColumn(visible, SessionGroupBy.Status) ?? []),
    ]).toEqual(["harness", "owner", "repo"]);
    expect([
      ...(hideSessionGroupedColumn(visible, SessionGroupBy.Owner) ?? []),
    ]).toEqual(["status", "harness", "repo"]);
  });

  it("returns the caller's own set untouched when nothing is banded", () => {
    const visible = new Set(["status"]);

    expect(hideSessionGroupedColumn(visible, SessionGroupBy.None)).toBe(
      visible
    );
    expect(hideSessionGroupedColumn(visible, SessionGroupBy.Harness)).toBe(
      visible
    );
    expect(
      hideSessionGroupedColumn(undefined, SessionGroupBy.Status)
    ).toBeUndefined();
  });

  it("coerces an unknown persisted dimension to None", () => {
    expect(coerceSessionGroupBy("repository")).toBe(SessionGroupBy.None);
    expect(coerceSessionGroupBy(undefined)).toBe(SessionGroupBy.None);
    expect(coerceSessionGroupBy(SessionGroupBy.Owner)).toBe(
      SessionGroupBy.Owner
    );
  });
});
