import { Priority } from "@repo/api/src/types/common";
import {
  PRIORITY_ORDINAL as PRIORITY_WIRE_ORDINAL,
  PRIORITY_VALUES as PRIORITY_WIRE_VALUES,
  priorityOrdinal,
} from "@repo/api/src/types/search-query";
import {
  PRIORITY_VALUES_LOWEST_FIRST,
  priorityRank,
} from "@repo/design-system/lib/priority-order";
import { describe, expect, it } from "vitest";

const EXPECTED = [
  { member: "LOW", sortRank: 3, wireOrdinal: 0 },
  { member: "MEDIUM", sortRank: 2, wireOrdinal: 1 },
  { member: "HIGH", sortRank: 1, wireOrdinal: 2 },
  { member: "URGENT", sortRank: 0, wireOrdinal: 3 },
] as const;

describe("priority rank reconciliation", () => {
  it("covers exactly the persisted vocabulary", () => {
    expect(Object.values(Priority).sort()).toEqual(
      EXPECTED.map((row) => row.member).sort()
    );
  });

  it("holds each ordinal at its pinned value", () => {
    for (const { member, sortRank, wireOrdinal } of EXPECTED) {
      expect(priorityRank(member)).toBe(sortRank);
      expect(priorityOrdinal(member)).toBe(wireOrdinal);
    }
  });

  it("keeps the two directions exact inverses", () => {
    const highest = EXPECTED.length - 1;
    for (const { member } of EXPECTED) {
      expect(priorityRank(member) + (priorityOrdinal(member) ?? -1)).toBe(
        highest
      );
    }
  });

  it("offers every member in the menu order", () => {
    expect([...PRIORITY_VALUES_LOWEST_FIRST].sort()).toEqual(
      Object.values(Priority).sort()
    );
  });

  it("offers every member to the search typeahead", () => {
    expect([...PRIORITY_WIRE_VALUES].sort()).toEqual(
      Object.values(Priority).sort()
    );
  });

  it("gives every member a wire ordinal", () => {
    expect(Object.keys(PRIORITY_WIRE_ORDINAL).sort()).toEqual(
      Object.values(Priority).sort()
    );
  });
});
