import { Priority } from "@repo/api/src/types/common";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import type { GridTableV2Group } from "@repo/design-system/lib/grid-table-v2-types";
import {
  PRIORITY_LABEL_NONE,
  PRIORITY_LABELS,
} from "@repo/design-system/lib/vocabulary/priority-order";
import { describe, expect, it, vi } from "vitest";
import {
  createPriorityDrop,
  OtherLevelDrops,
  PriorityGroupLevel,
  priorityFromGroupKey,
  priorityGroupLevel,
  priorityOfBand,
  routePriorityGroupDrop,
  rowsMovedByDrag,
  withPriorityDropTargets,
} from "../priority-group-drop";

type Row = { id: string; priority?: Priority | null };

const PRIORITY_FIELD = "priority";
const OTHER_FIELD = "owner";
const OTHER_BAND_KEY = "someone";

function band(key: string, items: Row[] = []): GridTableV2Group<Row> {
  return { items, key, label: key };
}

describe("priorityFromGroupKey", () => {
  it("writes a priority band's own value", () => {
    expect(priorityFromGroupKey(Priority.High, false)).toBe(Priority.High);
  });

  it("clears from either no-priority band only where unset is allowed", () => {
    expect(priorityFromGroupKey(ARTIFACT_GROUP_NO_VALUE, true)).toBeNull();
    expect(priorityFromGroupKey(PRIORITY_LABEL_NONE, true)).toBeNull();
    expect(priorityFromGroupKey(ARTIFACT_GROUP_NO_VALUE, false)).toBe(
      undefined
    );
  });

  it("takes no drop for a band that is not a priority", () => {
    expect(priorityFromGroupKey(OTHER_BAND_KEY, true)).toBeUndefined();
  });
});

describe("priorityGroupLevel", () => {
  it("names the level grouped by the priority field, primary first", () => {
    const primary = {
      ...EMPTY_TABLE_GROUPING,
      primary: { ...EMPTY_TABLE_GROUPING.primary, fieldId: PRIORITY_FIELD },
    };
    const secondary = {
      primary: { ...EMPTY_TABLE_GROUPING.primary, fieldId: OTHER_FIELD },
      secondary: { ...EMPTY_TABLE_GROUPING.secondary, fieldId: PRIORITY_FIELD },
    };
    expect(priorityGroupLevel(primary, PRIORITY_FIELD)).toBe(
      PriorityGroupLevel.Primary
    );
    expect(priorityGroupLevel(secondary, PRIORITY_FIELD)).toBe(
      PriorityGroupLevel.Secondary
    );
    expect(
      priorityGroupLevel(EMPTY_TABLE_GROUPING, PRIORITY_FIELD)
    ).toBeUndefined();
  });
});

describe("withPriorityDropTargets", () => {
  it("marks only the priority level's writable bands as targets", () => {
    const groups = [
      {
        ...band(OTHER_BAND_KEY),
        subgroups: [band(Priority.Low), band(ARTIFACT_GROUP_NO_VALUE)],
      },
    ];
    const marked = withPriorityDropTargets(
      groups,
      PriorityGroupLevel.Secondary,
      false
    );
    expect(marked?.[0]?.droppable).toBe(false);
    expect(marked?.[0]?.subgroups?.map((group) => group.droppable)).toEqual([
      true,
      false,
    ]);
  });
});

describe("withPriorityDropTargets keeping the host's other level", () => {
  it("keeps the other level's own targets and still refuses what it refused", () => {
    const groups = [
      {
        ...band(OTHER_BAND_KEY),
        droppable: true,
        subgroups: [band(Priority.Low)],
      },
      {
        ...band("refused"),
        droppable: false,
        subgroups: [band(Priority.High)],
      },
    ];
    const marked = withPriorityDropTargets(
      groups,
      PriorityGroupLevel.Secondary,
      false,
      OtherLevelDrops.Keep
    );
    expect(marked?.map((group) => group.droppable)).toEqual([true, false]);
    expect(marked?.[0]?.subgroups?.[0]?.droppable).toBe(true);
  });
});

describe("routePriorityGroupDrop", () => {
  const row: Row = { id: "row", priority: Priority.Low };

  it("sends a drop on the other level to the host and the Priority level to the drop", () => {
    const priority = vi.fn();
    const host = vi.fn();
    const route = routePriorityGroupDrop<Row>(
      {
        allowsUnset: false,
        canDragRow: () => true,
        canDropOnGroup: () => true,
        level: PriorityGroupLevel.Secondary,
        onGroupDrop: priority,
        previewCount: () => 1,
      },
      host
    );
    const owner = band(OTHER_BAND_KEY);
    route(row, owner);
    expect(host).toHaveBeenCalledWith(row, owner, undefined);
    expect(priority).not.toHaveBeenCalled();
    const high = band(Priority.High);
    route(row, owner, high);
    expect(priority).toHaveBeenCalledWith(row, owner, high);
    expect(host).toHaveBeenCalledTimes(1);
  });

  it("is the Priority drop itself when the host wired nothing", () => {
    const priority = vi.fn();
    const drop = {
      allowsUnset: false,
      canDragRow: () => true,
      canDropOnGroup: () => true,
      level: PriorityGroupLevel.Primary,
      onGroupDrop: priority,
      previewCount: () => 1,
    };
    expect(routePriorityGroupDrop<Row>(drop, undefined)).toBe(priority);
  });
});

describe("rowsMovedByDrag", () => {
  const first: Row = { id: "first" };
  const second: Row = { id: "second" };
  const third: Row = { id: "third" };
  const selected = new Set([first.id, third.id]);
  const isRowSelected = (row: Row) => selected.has(row.id);

  it("moves only the dragged row when it is not selected", () => {
    expect(
      rowsMovedByDrag(second, isRowSelected, undefined, [first, second])
    ).toEqual([second]);
  });

  it("moves the whole selection, across nested bands, when it is", () => {
    const groups = [
      {
        ...band(OTHER_BAND_KEY),
        subgroups: [
          band(Priority.Low, [first, second]),
          band(Priority.High, [third]),
        ],
      },
    ];
    expect(rowsMovedByDrag(first, isRowSelected, groups, [])).toEqual([
      first,
      third,
    ]);
  });
});

describe("createPriorityDrop", () => {
  it("counts, for the drag chip, the rows the drag carries that can take a priority", () => {
    const first: Row = { id: "first", priority: Priority.High };
    const second: Row = { id: "second", priority: Priority.Low };
    const locked: Row = { id: "locked", priority: Priority.Low };
    const drop = createPriorityDrop<Row>({
      allowsUnset: true,
      canDragRow: (row) => row.id !== locked.id,
      getArtifactId: (row) => row.id,
      level: PriorityGroupLevel.Primary,
      onFailure: vi.fn(),
      rowsMovedBy: (row) =>
        row.id === first.id ? [first, second, locked] : [row],
      write: vi.fn(),
    });

    expect(drop.previewCount(first)).toBe(2);
    expect(drop.previewCount(second)).toBe(1);
  });

  it("writes the band's priority to each moved row that can take it and differs", () => {
    const write = vi.fn();
    const same: Row = { id: "same", priority: Priority.High };
    const lower: Row = { id: "lower", priority: Priority.Low };
    const locked: Row = { id: "locked", priority: Priority.Low };
    const drop = createPriorityDrop<Row>({
      allowsUnset: true,
      canDragRow: (row) => row.id !== locked.id,
      getArtifactId: (row) => `artifact-${row.id}`,
      level: PriorityGroupLevel.Primary,
      onFailure: vi.fn(),
      rowsMovedBy: () => [same, lower, locked],
      write,
    });
    drop.onGroupDrop(lower, band(Priority.High));
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith({
      artifactId: "artifact-lower",
      expectedPriority: Priority.Low,
      priority: Priority.High,
    });
  });

  it("reads the subgroup at the secondary level and clears into no priority", () => {
    const write = vi.fn();
    const row: Row = { id: "row", priority: Priority.Urgent };
    const drop = createPriorityDrop<Row>({
      allowsUnset: true,
      canDragRow: () => true,
      getArtifactId: (moved) => moved.id,
      level: PriorityGroupLevel.Secondary,
      onFailure: vi.fn(),
      rowsMovedBy: () => [row],
      write,
    });
    drop.onGroupDrop(
      row,
      band(OTHER_BAND_KEY, [row]),
      band(ARTIFACT_GROUP_NO_VALUE)
    );
    expect(write).toHaveBeenCalledWith({
      artifactId: row.id,
      expectedPriority: Priority.Urgent,
      priority: null,
    });
  });

  it("writes nothing into a band that is not a priority", () => {
    const write = vi.fn();
    const row: Row = { id: "row", priority: Priority.Low };
    const drop = createPriorityDrop<Row>({
      allowsUnset: false,
      canDragRow: () => true,
      getArtifactId: (moved) => moved.id,
      level: PriorityGroupLevel.Primary,
      onFailure: vi.fn(),
      rowsMovedBy: () => [row],
      write,
    });
    drop.onGroupDrop(row, band(ARTIFACT_GROUP_NO_VALUE));
    drop.onGroupDrop(row, band(OTHER_BAND_KEY));
    expect(write).not.toHaveBeenCalled();
  });
});

describe("priorityOfBand", () => {
  it("reads the priority a label-keyed band's rows share (Sessions)", () => {
    const high = band(PRIORITY_LABELS[Priority.High], [
      { id: "a", priority: Priority.High },
      { id: "b", priority: Priority.High },
    ]);
    expect(priorityOfBand(high, false)).toBe(Priority.High);
    expect(priorityFromGroupKey(PRIORITY_LABELS[Priority.Low], false)).toBe(
      Priority.Low
    );
  });

  it("takes no drop when the rows disagree or do not know their priority", () => {
    expect(
      priorityOfBand(
        band(OTHER_BAND_KEY, [
          { id: "a", priority: Priority.High },
          { id: "b", priority: Priority.Low },
        ]),
        true
      )
    ).toBeUndefined();
    expect(
      priorityOfBand(band(OTHER_BAND_KEY, [{ id: "a" }]), true)
    ).toBeUndefined();
  });

  it("clears into a band of unset rows only where unset is allowed", () => {
    const none = band(PRIORITY_LABEL_NONE, [{ id: "a", priority: null }]);
    expect(priorityOfBand(none, true)).toBeNull();
    expect(priorityOfBand(none, false)).toBeUndefined();
  });
});

describe("createPriorityDrop, Priority as the secondary level (F4)", () => {
  it("refuses a Priority subgroup of another primary band and writes nothing there", () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const row: Row = { id: "row", priority: Priority.Low };
    const own = {
      ...band("own", [row]),
      subgroups: [band(Priority.Low, [row])],
    };
    const other = { ...band("other"), subgroups: [band(Priority.High)] };
    const drop = createPriorityDrop<Row>({
      allowsUnset: false,
      canDragRow: () => true,
      getArtifactId: (moved) => moved.id,
      level: PriorityGroupLevel.Secondary,
      onFailure: vi.fn(),
      rowsMovedBy: () => [row],
      write,
    });
    const otherHigh = other.subgroups[0];
    if (!otherHigh) {
      throw new Error("expected the other band's subgroup");
    }
    expect(drop.canDropOnGroup(row, other, otherHigh)).toBe(false);
    drop.onGroupDrop(row, other, otherHigh);
    expect(write).not.toHaveBeenCalled();

    const ownHigh = band(Priority.High);
    expect(drop.canDropOnGroup(row, own, ownHigh)).toBe(true);
    drop.onGroupDrop(row, own, ownHigh);
    expect(write).toHaveBeenCalledWith({
      artifactId: row.id,
      expectedPriority: Priority.Low,
      priority: Priority.High,
    });
  });
});

describe("createPriorityDrop failure reporting (F5)", () => {
  it("reports one failure for a multi-row drop, however many rows fail", async () => {
    const failure = new Error("refused");
    const write = vi
      .fn()
      .mockRejectedValueOnce(failure)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("also refused"));
    const onFailure = vi.fn();
    const rows: Row[] = ["a", "b", "c"].map((id) => ({
      id,
      priority: Priority.Low,
    }));
    const first = rows[0];
    if (!first) {
      throw new Error("expected rows");
    }
    const drop = createPriorityDrop<Row>({
      allowsUnset: false,
      canDragRow: () => true,
      getArtifactId: (moved) => moved.id,
      level: PriorityGroupLevel.Primary,
      onFailure,
      rowsMovedBy: () => rows,
      write,
    });
    drop.onGroupDrop(first, band(Priority.High));
    await vi.waitFor(() => expect(onFailure).toHaveBeenCalledTimes(1));
    expect(onFailure).toHaveBeenCalledWith(failure);
    expect(write).toHaveBeenCalledTimes(3);
  });
});

describe("priorityOfBand while a row's write is in flight (F6)", () => {
  it("keeps the band's own priority when its only row already holds the new one", () => {
    const moved: Row = { id: "moved", priority: Priority.Low };
    expect(priorityOfBand(band(Priority.High, [moved]), false)).toBe(
      Priority.High
    );
    expect(
      priorityOfBand(band(PRIORITY_LABELS[Priority.High], [moved]), false)
    ).toBe(Priority.High);
  });
});

describe("D13 a Priority band's key decides what a drop writes", () => {
  it("writes the band key's priority while its only loaded row shows another", () => {
    const write = vi.fn().mockResolvedValue(undefined);
    const patched: Row = { id: "patched", priority: Priority.Low };
    const dragged: Row = { id: "dragged", priority: Priority.Urgent };
    const drop = createPriorityDrop<Row>({
      allowsUnset: false,
      canDragRow: () => true,
      getArtifactId: (moved) => moved.id,
      level: PriorityGroupLevel.Primary,
      onFailure: vi.fn(),
      rowsMovedBy: () => [dragged],
      write,
    });
    drop.onGroupDrop(dragged, band(Priority.High, [patched]));
    expect(write).toHaveBeenCalledWith({
      artifactId: dragged.id,
      expectedPriority: Priority.Urgent,
      priority: Priority.High,
    });
  });
});
