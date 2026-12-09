import {
  BRANCH_LIST_SERVER_PAGE_SIZE_MAX,
  BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS,
} from "@repo/api/src/types/branch-list-contract";
import { TABLE_PAGE_SIZE_MAX } from "@repo/api/src/types/table-page-size-limits";
import {
  TABLE_PAGE_SIZE_OPTIONS,
  TABLE_PAGE_SIZE_OPTIONS_EXTENDED,
} from "@repo/design-system/components/ui/table-page-size-select";
import { describe, expect, it } from "vitest";

describe("shared rows-per-page ladder", () => {
  it("offers nothing larger than every list endpoint's cap", () => {
    expect(Math.max(...TABLE_PAGE_SIZE_OPTIONS_EXTENDED)).toBe(
      TABLE_PAGE_SIZE_MAX
    );
  });

  it("keeps the base ladder a prefix of the extended one", () => {
    expect(
      TABLE_PAGE_SIZE_OPTIONS_EXTENDED.slice(0, TABLE_PAGE_SIZE_OPTIONS.length)
    ).toEqual([...TABLE_PAGE_SIZE_OPTIONS]);
  });

  it("offers the two rungs this ticket exists to add", () => {
    expect(TABLE_PAGE_SIZE_OPTIONS_EXTENDED).toContain(250);
    expect(TABLE_PAGE_SIZE_OPTIONS_EXTENDED).toContain(500);
  });

  it("keeps every offered rung inside the Branches wire contract", () => {
    const accepted = new Set<number>(BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS);
    const unaccepted = TABLE_PAGE_SIZE_OPTIONS_EXTENDED.filter(
      (option) => !accepted.has(option)
    );

    expect(unaccepted).toEqual([]);
  });

  it("keeps the Branches cap derived from a set that covers the ladder", () => {
    expect(BRANCH_LIST_SERVER_PAGE_SIZE_MAX).toBe(TABLE_PAGE_SIZE_MAX);
  });
});
