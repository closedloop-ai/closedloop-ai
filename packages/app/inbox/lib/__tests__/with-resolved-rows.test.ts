import { describe, expect, it } from "vitest";
import type { InboxRowViewModel } from "../inbox-row-view-model";
import { withResolvedRows } from "../with-resolved-rows";

const row = (id: string) => ({ id }) as InboxRowViewModel;

describe("withResolvedRows", () => {
  it("restores a row the refetched list dropped, at its old place", () => {
    const merged = withResolvedRows(
      [row("a"), row("c")],
      new Map([["b", { row: row("b"), index: 1 }]])
    );

    expect(merged.map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("does not duplicate a row the list still has, and clamps a stale index", () => {
    const merged = withResolvedRows(
      [row("a")],
      new Map([
        ["a", { row: row("a"), index: 0 }],
        ["z", { row: row("z"), index: 9 }],
      ])
    );

    expect(merged.map((r) => r.id)).toEqual(["a", "z"]);
  });
});
