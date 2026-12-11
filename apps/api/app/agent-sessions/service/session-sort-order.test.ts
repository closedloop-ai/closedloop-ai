import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { PRIORITY_VALUES } from "@repo/api/src/types/search-query";
import { Priority as DatabasePriority } from "@repo/database";
import { describe, expect, it } from "vitest";
import { SESSION_LIST_DEFAULT_SORTS } from "./session-list-definition";
import { SESSION_DEFAULT_ORDER_BY } from "./session-sort-order";

describe("Priority (ISS-10332)", () => {
  it("keeps the schema's Priority enum in the wire ordinal's low→high order", () => {
    expect(Object.values(DatabasePriority)).toEqual(PRIORITY_VALUES);
  });
});

describe("SESSION_DEFAULT_ORDER_BY", () => {
  it("spells the compiled list's default order, closed by the artifactId tiebreak", () => {
    expect(SESSION_DEFAULT_ORDER_BY).toEqual([
      ...SESSION_LIST_DEFAULT_SORTS.map((rule) => ({
        [PRISMA_COLUMN_OF_DEFAULT_SORT_FIELD[rule.field] ?? rule.field]:
          rule.direction,
      })),
      { artifactId: "desc" },
    ]);
  });
});

const PRISMA_COLUMN_OF_DEFAULT_SORT_FIELD: Partial<Record<string, string>> = {
  [SessionListField.LastActivity]: "lastActivityAt",
  [SessionListField.Started]: "sessionStartedAt",
};
