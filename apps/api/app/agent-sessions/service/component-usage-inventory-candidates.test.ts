import { describe, expect, it, vi } from "vitest";
import {
  INDEX_KEY_MAX_BYTES,
  projectIndexKey,
} from "@/lib/index-key-projection";
import { loadComponentInventoryRows } from "./component-usage-writes";

const COMPUTE_TARGET_ID = "target-usage-1";
const OVER_BUDGET_EXTERNAL_ID = "e".repeat(INDEX_KEY_MAX_BYTES + 1);
const PROJECTED_EXTERNAL_ID = projectIndexKey(OVER_BUDGET_EXTERNAL_ID).value;

function capturingTx() {
  const queryRaw = vi.fn().mockResolvedValue([]);
  return {
    tx: { $queryRaw: queryRaw } as never,
    boundPairs(): [string, string][] {
      const [, kinds, externalIds] = queryRaw.mock.calls[0] as [
        unknown,
        string[],
        string[],
      ];
      return kinds.map((kind, index) => [kind, externalIds[index]]);
    },
  };
}

describe("loadComponentInventoryRows", () => {
  it("asks for the legacy RAW identity as well as the projected one", async () => {
    const { tx, boundPairs } = capturingTx();

    await loadComponentInventoryRows(tx, COMPUTE_TARGET_ID, [
      { componentKind: "skill", externalComponentId: OVER_BUDGET_EXTERNAL_ID },
    ]);

    expect(boundPairs()).toEqual(
      expect.arrayContaining([
        ["skill", PROJECTED_EXTERNAL_ID],
        ["skill", OVER_BUDGET_EXTERNAL_ID],
      ])
    );
  });

  it("binds exactly one pair for an identity inside the byte budget", async () => {
    const { tx, boundPairs } = capturingTx();

    await loadComponentInventoryRows(tx, COMPUTE_TARGET_ID, [
      { componentKind: "skill", externalComponentId: "skill::my-skill" },
    ]);

    expect(boundPairs()).toEqual([["skill", "skill::my-skill"]]);
  });

  it("issues no statement at all when there are no pairs", async () => {
    const { tx } = capturingTx();

    expect(await loadComponentInventoryRows(tx, COMPUTE_TARGET_ID, [])).toEqual(
      []
    );
    expect(
      (tx as { $queryRaw: ReturnType<typeof vi.fn> }).$queryRaw
    ).not.toHaveBeenCalled();
  });
});
