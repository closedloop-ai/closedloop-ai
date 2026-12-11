import { BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS } from "@repo/api/src/types/branch-list-contract";
import { TABLE_PAGE_SIZE_OPTIONS_EXTENDED } from "@repo/design-system/components/ui/table-page-size-select";
import { describe, expect, it } from "vitest";

describe("Branches page sizes", () => {
  it("accepts every rung the shared control offers, at the endpoint too", () => {
    const unaccepted = TABLE_PAGE_SIZE_OPTIONS_EXTENDED.filter(
      (size) =>
        !(BRANCH_LIST_SERVER_PAGE_SIZE_OPTIONS as readonly number[]).includes(
          size
        )
    );

    expect(unaccepted).toStrictEqual([]);
    expect(TABLE_PAGE_SIZE_OPTIONS_EXTENDED.length).toBeGreaterThan(0);
  });
});
