import assert from "node:assert/strict";
import { test } from "vitest";

export const StandardClass = {
  Environmental: "ENVIRONMENTAL",
  Item: "ITEM",
  ProtocolAbsent: "PROTOCOL-ABSENT",
} as const;
export type StandardClass = (typeof StandardClass)[keyof typeof StandardClass];

export type Divergence = {
  readonly observed: StandardClass;
  readonly owner: string;
};

export type Cell = {
  readonly status: number;
  readonly code?: string;
  readonly label: string;
  readonly standard: StandardClass;
  readonly coversUnknownDefault?: true;
  readonly divergence?: Divergence;
};

export type Observation = {
  readonly class: StandardClass;
  readonly defect: string | null;
};

export type Lane<C extends Cell = Cell> = {
  readonly name: string;
  readonly cells: readonly C[];
  readonly observe: (cell: C) => Promise<Observation> | Observation;
};

function expectedClassFor(cell: Cell): StandardClass {
  return cell.divergence?.observed ?? cell.standard;
}

export function registerLaneConformanceGuards<C extends Cell>(
  lanes: readonly Lane<C>[]
): void {
  for (const lane of lanes) {
    test(`${lane.name}: every injected failure lands in the class the standard names`, async () => {
      for (const cell of lane.cells) {
        const observed = await lane.observe(cell);
        assert.equal(
          observed.defect,
          null,
          `${lane.name} / ${cell.label}: the drive did not reach a verdict`
        );
        const because = cell.divergence
          ? `RECORDED DIVERGENCE (${cell.divergence.owner}) — if this now matches the standard (${cell.standard}), DELETE the divergence entry rather than editing it`
          : `Appendix A assigns ${cell.standard}`;
        assert.equal(
          observed.class,
          expectedClassFor(cell),
          `${lane.name} / ${cell.label}: ${because}`
        );
      }
    });

    test(`${lane.name}: an unrecognized status is classified by the hardwired default`, async () => {
      const cells = lane.cells.filter(
        (cell) => cell.coversUnknownDefault === true
      );
      assert.ok(
        cells.length > 0,
        `${lane.name} has no unrecognized-status cell, so the standard's hardwired default is unproven for it`
      );
      for (const cell of cells) {
        const observed = await lane.observe(cell);
        assert.equal(observed.defect, null, `${lane.name} / ${cell.label}`);
        assert.equal(
          observed.class,
          expectedClassFor(cell),
          `${lane.name} / ${cell.label}: a status this build has never seen must not be guessed as the item's fault`
        );
      }
    });
  }

  test("every lane's dispatch actually produces at least two classes", async () => {
    for (const lane of lanes) {
      const observed = new Set<StandardClass>();
      for (const cell of lane.cells) {
        observed.add((await lane.observe(cell)).class);
      }
      assert.ok(
        observed.size >= 2,
        `${lane.name}: every injected failure produced ${[...observed][0]}, so a dispatch that consulted no policy at all would still pass`
      );
    }
  });

  test("every recorded divergence differs from the standard and names an owner", () => {
    for (const lane of lanes) {
      for (const cell of lane.cells) {
        if (!cell.divergence) {
          continue;
        }
        assert.notEqual(
          cell.divergence.observed,
          cell.standard,
          `${lane.name} / ${cell.label}: a divergence recording the standard's own class is not a divergence`
        );
        assert.ok(
          cell.divergence.owner.length > 20,
          `${lane.name} / ${cell.label}: a divergence must say where it is tracked`
        );
      }
    }
  });
}
