import { Priority } from "@repo/api/src/types/common";
import {
  PRIORITY_LABEL_NONE,
  PRIORITY_LABEL_UNKNOWN,
  PRIORITY_LABELS,
} from "@repo/design-system/lib/priority-order";
import { describe, expect, it } from "vitest";
import { BRANCH_UNAVAILABLE_LABEL } from "../../components/branch-unavailable-value";
import {
  BRANCH_PRIORITY_OMITTED_BAND_KEY,
  BRANCH_PRIORITY_UNSET_BAND_KEY,
  branchPriorityBand,
  compareBranchPriorityBands,
} from "../branch-priority-band";
import type { BranchRow } from "../branch-row";
import { branchRow } from "./branch-row-fixture";

const NEWER_PEER_PRIORITY = "CRITICAL" as Priority;

describe("branchPriorityBand", () => {
  it("bands a set priority under its label, keyed by the value", () => {
    expect(branchPriorityBand(branchRow({ priority: Priority.High }))).toEqual({
      key: Priority.High,
      label: PRIORITY_LABELS.HIGH,
    });
  });

  it("bands an unset priority under the no-priority word", () => {
    expect(branchPriorityBand(branchRow({ priority: null }))).toEqual({
      key: BRANCH_PRIORITY_UNSET_BAND_KEY,
      label: PRIORITY_LABEL_NONE,
    });
  });

  it("bands an omitted priority as unavailable, apart from unset", () => {
    expect(branchPriorityBand(branchRow())).toEqual({
      key: BRANCH_PRIORITY_OMITTED_BAND_KEY,
      label: BRANCH_UNAVAILABLE_LABEL,
    });
  });

  it("bands a member from a newer peer under the unknown word, by its value", () => {
    expect(
      branchPriorityBand(branchRow({ priority: NEWER_PEER_PRIORITY }))
    ).toEqual({ key: NEWER_PEER_PRIORITY, label: PRIORITY_LABEL_UNKNOWN });
  });
});

describe("compareBranchPriorityBands", () => {
  it("orders most urgent first, then unset, then omitted", () => {
    const rows: BranchRow[] = [
      branchRow({ id: "omitted" }),
      branchRow({ id: "unset", priority: null }),
      branchRow({ id: "low", priority: Priority.Low }),
      branchRow({ id: "urgent", priority: Priority.Urgent }),
      branchRow({ id: "medium", priority: Priority.Medium }),
      branchRow({ id: "high", priority: Priority.High }),
    ];

    expect(
      [...rows].sort(compareBranchPriorityBands).map((row) => row.id)
    ).toEqual(["urgent", "high", "medium", "low", "unset", "omitted"]);
  });

  it("ranks a newer peer's value with unset: after Low, before omitted", () => {
    const newer = branchRow({ priority: NEWER_PEER_PRIORITY });

    expect(
      compareBranchPriorityBands(newer, branchRow({ priority: null }))
    ).toBe(0);
    expect(
      compareBranchPriorityBands(branchRow({ priority: Priority.Low }), newer)
    ).toBeLessThan(0);
    expect(compareBranchPriorityBands(newer, branchRow())).toBeLessThan(0);
  });
});
