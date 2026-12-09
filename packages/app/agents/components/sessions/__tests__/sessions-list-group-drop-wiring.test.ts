import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import type { GridTableV2Group } from "@repo/design-system/components/ui/grid-table-v2";
import {
  type TableGroupingState,
  TableGroupOrder,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { describe, expect, it } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import type { SessionsGroupDropController } from "../sessions-list-interactions";
import { resolveGroupDropHandler } from "../sessions-list-surface-controls";
import { applyGroupDropWiring } from "../sessions-list-surface-model";

const OWNER_FIELD = "owner";
const STATUS_FIELD = "status";

describe("applyGroupDropWiring", () => {
  it("gates the top level on the PRIMARY field, not the secondary one", () => {
    const wired = applyGroupDropWiring(
      [band("Jane Doe", [subband("Failed")])],
      grouping(OWNER_FIELD, STATUS_FIELD),
      controller([OWNER_FIELD])
    );

    expect(wired?.[0].droppable).toBe(true);
    expect(wired?.[0].subgroups?.[0].droppable).toBe(false);
  });

  it("gates the nested level on the SECONDARY field, not the primary one", () => {
    const wired = applyGroupDropWiring(
      [band("Jane Doe", [subband("Failed")])],
      grouping(OWNER_FIELD, STATUS_FIELD),
      controller([STATUS_FIELD])
    );

    expect(wired?.[0].droppable).toBe(false);
    expect(wired?.[0].subgroups?.[0].droppable).toBe(true);
  });

  it("only ever narrows — a band the capability already refused stays refused", () => {
    const wired = applyGroupDropWiring(
      [
        {
          ...band("—", [{ ...subband("—"), droppable: false }]),
          droppable: false,
        },
      ],
      grouping(OWNER_FIELD, STATUS_FIELD),
      controller([OWNER_FIELD, STATUS_FIELD])
    );

    expect(wired?.[0].droppable).toBe(false);
    expect(wired?.[0].subgroups?.[0].droppable).toBe(false);
  });

  it("refuses every band when the host wired no controller at all", () => {
    const wired = applyGroupDropWiring(
      [band("Jane Doe", [subband("Failed")])],
      grouping(OWNER_FIELD, STATUS_FIELD),
      undefined
    );

    expect(wired?.[0].droppable).toBe(false);
    expect(wired?.[0].subgroups?.[0].droppable).toBe(false);
  });

  it("refuses a level whose grouping field is unset", () => {
    const wired = applyGroupDropWiring(
      [band("Jane Doe", [subband("Failed")])],
      grouping(OWNER_FIELD, null),
      controller([OWNER_FIELD, STATUS_FIELD])
    );

    expect(wired?.[0].droppable).toBe(true);
    expect(wired?.[0].subgroups?.[0].droppable).toBe(false);
  });

  it("never advertises a target the drop handler will not serve", () => {
    const grouped = grouping(OWNER_FIELD, STATUS_FIELD);
    const host = controller([STATUS_FIELD]);
    const wired = applyGroupDropWiring(
      [band("Jane Doe", [subband("Failed")])],
      grouped,
      host
    );

    expect(wired?.[0].subgroups?.[0].droppable).toBe(true);
    expect(resolveGroupDropHandler(host, grouped)).toBeTypeOf("function");
  });

  it("still serves no handler when neither configured level can move", () => {
    const grouped = grouping(OWNER_FIELD, STATUS_FIELD);
    const host = controller([]);
    const wired = applyGroupDropWiring(
      [band("Jane Doe", [subband("Failed")])],
      grouped,
      host
    );

    expect(wired?.[0].droppable).toBe(false);
    expect(wired?.[0].subgroups?.[0].droppable).toBe(false);
    expect(resolveGroupDropHandler(host, grouped)).toBeUndefined();
  });

  it("passes an ungrouped surface through untouched", () => {
    expect(
      applyGroupDropWiring(
        undefined,
        grouping(OWNER_FIELD, STATUS_FIELD),
        controller([OWNER_FIELD])
      )
    ).toBeUndefined();
  });
});

function grouping(
  primaryFieldId: string | null,
  secondaryFieldId: string | null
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

function controller(movable: readonly string[]): SessionsGroupDropController {
  return {
    canMove: (fieldId: string) => movable.includes(fieldId),
    onMove: () => undefined,
  };
}

function subband(key: string): GridTableV2Group<SessionTableRow> {
  return {
    items: [createSessionTableRowFixture({ id: `session-${key}` })],
    key,
    label: key,
  };
}

function band(
  key: string,
  subgroups: GridTableV2Group<SessionTableRow>[]
): GridTableV2Group<SessionTableRow> {
  return {
    items: [createSessionTableRowFixture({ id: `session-${key}` })],
    key,
    label: key,
    subgroups,
  };
}
