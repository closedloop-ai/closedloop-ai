import { describe, expect, it } from "vitest";
import { SessionSortKey, toSessionSortRuleParams } from "../session-sort-group";

describe("SessionSortKey", () => {
  it("keeps Branch out of the shared sortable session keys", () => {
    expect(Object.values(SessionSortKey)).toContain(SessionSortKey.Cost);
    expect(Object.values(SessionSortKey)).toContain(SessionSortKey.Autonomy);
    expect(Object.values(SessionSortKey)).not.toContain("branch");
    expect("Branch" in SessionSortKey).toBe(false);
  });
});

describe("toSessionSortRuleParams", () => {
  it("translates the Owner column id to the server sort key and passes the rest through", () => {
    expect(
      toSessionSortRuleParams([{ fieldId: "owner", direction: "asc" }])
    ).toEqual(["user:asc"]);
    expect(
      toSessionSortRuleParams([{ fieldId: "cost", direction: "desc" }])
    ).toEqual(["cost:desc"]);
  });

  it("keeps rule order and translates Owner in a secondary slot too", () => {
    expect(
      toSessionSortRuleParams([
        { fieldId: "status", direction: "desc" },
        { fieldId: "owner", direction: "asc" },
        { fieldId: "cost", direction: "asc" },
      ])
    ).toEqual(["status:desc", "user:asc", "cost:asc"]);
  });

  it("sends nothing for an empty rule list", () => {
    expect(toSessionSortRuleParams([])).toEqual([]);
  });
});
