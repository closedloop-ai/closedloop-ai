import { Priority } from "@repo/api/src/types/common";
import { describe, expect, it } from "vitest";
import { PRIORITY_OPTIONS_HIGHEST_FIRST } from "../priority-constants";

describe("priority option order", () => {
  it("ranks exactly the values the persisted enum declares", () => {
    expect([...PRIORITY_OPTIONS_HIGHEST_FIRST].sort()).toEqual(
      Object.values(Priority).sort()
    );
  });
});
