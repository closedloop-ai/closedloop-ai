import { describe, expect, it } from "vitest";
import { resolveSessionSortRules } from "./session-sort-rules";

describe("resolveSessionSortRules", () => {
  it("prefers the `sorts` list over the scalar back-compat pair", () => {
    expect(
      resolveSessionSortRules({
        sortBy: "cost",
        sortDir: "asc",
        sorts: [
          { column: "status", dir: "desc" },
          { column: "user", dir: "asc" },
        ],
      })
    ).toEqual([
      { column: "status", dir: "desc" },
      { column: "user", dir: "asc" },
    ]);
  });

  it("reads the scalar pair when `sorts` is absent (version-skewed clients)", () => {
    expect(resolveSessionSortRules({ sortBy: "repo", sortDir: "asc" })).toEqual(
      [{ column: "repo", dir: "asc" }]
    );
    expect(resolveSessionSortRules({ sortBy: "repo" })).toEqual([
      { column: "repo", dir: "desc" },
    ]);
    expect(resolveSessionSortRules({})).toEqual([]);
  });

  it("de-duplicates by column, first occurrence winning", () => {
    expect(
      resolveSessionSortRules({
        sorts: [
          { column: "repo", dir: "asc" },
          { column: "harness", dir: "asc" },
          { column: "repo", dir: "desc" },
        ],
      })
    ).toEqual([
      { column: "repo", dir: "asc" },
      { column: "harness", dir: "asc" },
    ]);
  });
});

describe("the assignee sort key and its user alias (ISS-12251)", () => {
  it("reads `assignee` as the `user` rule every ordering path names", () => {
    expect(
      resolveSessionSortRules({ sortBy: "assignee", sortDir: "asc" })
    ).toEqual([{ column: "user", dir: "asc" }]);
  });

  it("keeps one Owner rule when a request names both spellings", () => {
    expect(
      resolveSessionSortRules({
        sorts: [
          { column: "user", dir: "desc" },
          { column: "assignee", dir: "asc" },
          { column: "repo", dir: "asc" },
        ],
      })
    ).toEqual([
      { column: "user", dir: "desc" },
      { column: "repo", dir: "asc" },
    ]);
  });
});
