import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type { GridTableV2Group } from "@repo/design-system/components/ui/grid-table-v2";
import {
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { resolveGroupDropHandler } from "../sessions-list-surface-controls";

const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: {
    error: toastError,
    info: vi.fn(),
    success: vi.fn(),
  },
}));

const ROW = createSessionTableRowFixture({ id: "session-1" });

function grouping(
  primaryFieldId: string | null,
  secondaryFieldId: string | null = null
): TableGroupingState {
  return {
    primary: {
      fieldId: primaryFieldId,
      order: TableGroupOrder.Ascending,
      showEmptyGroups: false,
    },
    secondary: {
      fieldId: secondaryFieldId,
      order: TableGroupOrder.Ascending,
      showEmptyGroups: false,
    },
  };
}

function band(
  key: string,
  value = `${key}-id`
): GridTableV2Group<SessionTableRow> {
  return { droppable: true, items: [ROW], key, label: key, value };
}

function unmappableBand(key: string): GridTableV2Group<SessionTableRow> {
  return { droppable: false, items: [ROW], key, label: key };
}

beforeEach(() => {
  toastError.mockClear();
});

describe("resolveGroupDropHandler — layer 2 (host wiring gates the affordance)", () => {
  it("produces NO handler when the host wired no controller", () => {
    expect(
      resolveGroupDropHandler(undefined, grouping("owner"))
    ).toBeUndefined();
  });

  it("produces NO handler when nothing is grouped", () => {
    const onMove = vi.fn();

    expect(
      resolveGroupDropHandler({ canMove: () => true, onMove }, grouping(null))
    ).toBeUndefined();
    expect(onMove).not.toHaveBeenCalled();
  });

  it("produces NO handler when the controller refuses the grouped field", () => {
    const onMove = vi.fn();

    expect(
      resolveGroupDropHandler(
        { canMove: () => false, onMove },
        grouping("owner")
      )
    ).toBeUndefined();
    expect(onMove).not.toHaveBeenCalled();
  });

  it("produces a handler when only the SECONDARY field is movable", () => {
    expect(
      resolveGroupDropHandler(
        { canMove: (fieldId) => fieldId === "status", onMove: vi.fn() },
        grouping("owner", "status")
      )
    ).toBeTypeOf("function");
  });

  it("still refuses the PRIMARY band when only the secondary is movable", () => {
    const onMove = vi.fn();
    const handler = resolveGroupDropHandler(
      { canMove: (fieldId) => fieldId === "status", onMove },
      grouping("owner", "status")
    );

    handler?.(ROW, band("Jane Doe", "user-abc"));

    expect(onMove).not.toHaveBeenCalled();
  });

  it("produces a handler when the controller admits the grouped field", () => {
    expect(
      resolveGroupDropHandler(
        { canMove: () => true, onMove: vi.fn() },
        grouping("owner")
      )
    ).toBeTypeOf("function");
  });
});

describe("resolveGroupDropHandler — what reaches onMove today", () => {
  it("reports the PRIMARY field id and the destination band's key", () => {
    const onMove = vi.fn();
    const handler = resolveGroupDropHandler(
      { canMove: () => true, onMove },
      grouping("owner")
    );

    handler?.(ROW, band("Jane Doe", "user-abc"));

    expect(onMove).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledWith(ROW, "owner", "Jane Doe", "user-abc");
  });

  it("reports the SECONDARY field id and the SUBGROUP's key on a subgroup drop", () => {
    const onMove = vi.fn();
    const handler = resolveGroupDropHandler(
      { canMove: () => true, onMove },
      grouping("owner", "status")
    );

    handler?.(ROW, band("Jane Doe", "user-abc"), band("Failed", "error"));

    expect(onMove).toHaveBeenCalledWith(ROW, "status", "Failed", "error");
    expect(onMove).not.toHaveBeenCalledWith(
      ROW,
      "status",
      "Failed",
      "user-abc"
    );
    expect(onMove).not.toHaveBeenCalledWith(
      ROW,
      "owner",
      "Jane Doe",
      "user-abc"
    );
  });

  it("refuses a subgroup drop the controller does not admit, and leaves the row alone", () => {
    const onMove = vi.fn();
    const handler = resolveGroupDropHandler(
      { canMove: (fieldId) => fieldId === "owner", onMove },
      grouping("owner", "status")
    );

    handler?.(ROW, band("Jane Doe"), band("Failed"));

    expect(onMove).not.toHaveBeenCalled();
  });

  it("refuses a destination band the producer could not map", () => {
    const onMove = vi.fn();
    const handler = resolveGroupDropHandler(
      { canMove: () => true, onMove },
      grouping("owner")
    );

    handler?.(ROW, unmappableBand("—"));

    expect(onMove).not.toHaveBeenCalled();
  });

  it("passes a PRESENT-but-EMPTY canonical value through rather than dropping it", () => {
    const onMove = vi.fn();
    const handler = resolveGroupDropHandler(
      { canMove: () => true, onMove },
      grouping("owner")
    );

    handler?.(ROW, band("Unassigned", ""));

    expect(onMove).toHaveBeenCalledWith(ROW, "owner", "Unassigned", "");
  });

  it("refuses a subgroup drop when no secondary field is grouped", () => {
    const onMove = vi.fn();
    const handler = resolveGroupDropHandler(
      { canMove: () => true, onMove },
      grouping("owner")
    );

    handler?.(ROW, band("Jane Doe"), band("Failed"));

    expect(onMove).not.toHaveBeenCalled();
  });
});

describe("resolveGroupDropHandler — failure reporting", () => {
  it("surfaces a rejected move as a toast rather than an unhandled rejection", async () => {
    const onMove = vi.fn(() => Promise.reject(new Error("nope")));
    const handler = resolveGroupDropHandler(
      { canMove: () => true, onMove },
      grouping("owner")
    );

    handler?.(ROW, band("Jane Doe"));
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledTimes(1));

    expect(toastError).toHaveBeenCalledWith("Couldn't move session");
  });

  it("says nothing when the move resolves", async () => {
    const onMove = vi.fn(() => Promise.resolve());
    const handler = resolveGroupDropHandler(
      { canMove: () => true, onMove },
      grouping("owner")
    );

    handler?.(ROW, band("Jane Doe"));
    await vi.waitFor(() => expect(onMove).toHaveBeenCalledTimes(1));

    expect(toastError).not.toHaveBeenCalled();
  });
});
