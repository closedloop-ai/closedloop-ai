import { describe, expect, it } from "vitest";
import {
  CLOUD_BRANCH_KEYSET_LIST_QUERY_CAPABILITY,
  CLOUD_BRANCH_LIST_QUERY_CAPABILITY,
} from "./branch-list-query-capabilities.ts";
import { LIST_QUERY_MAX_SORT_RULES } from "./list-query-expression.ts";

describe("cloud Branches keyset capability", () => {
  it("raises only the sort-rule ceiling over the cloud capability", () => {
    expect(CLOUD_BRANCH_KEYSET_LIST_QUERY_CAPABILITY).toEqual({
      ...CLOUD_BRANCH_LIST_QUERY_CAPABILITY,
      maxSortRules: LIST_QUERY_MAX_SORT_RULES,
    });
    expect(CLOUD_BRANCH_KEYSET_LIST_QUERY_CAPABILITY.maxSortRules).toBe(
      LIST_QUERY_MAX_SORT_RULES
    );
  });
});
