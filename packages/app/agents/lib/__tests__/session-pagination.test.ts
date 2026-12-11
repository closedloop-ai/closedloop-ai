import { describe, expect, it } from "vitest";
import {
  parseSessionsPageIndex,
  writeSessionsPageParam,
} from "../session-pagination";

describe("session pagination", () => {
  it.each([
    [null, 0],
    ["", 0],
    ["0", 0],
    ["-1", 0],
    ["1.5", 0],
    ["Infinity", 0],
    ["abc", 0],
    ["1", 0],
    ["2", 1],
    ["12", 11],
  ])("parses %s to page index %s", (value, expected) => {
    expect(parseSessionsPageIndex(value)).toBe(expected);
  });

  it("writes canonical page params while preserving unrelated params", () => {
    const params = new URLSearchParams("userId=user-123&page=3");

    writeSessionsPageParam(params, 0);
    expect(params.toString()).toBe("userId=user-123");

    writeSessionsPageParam(params, 2);
    expect(params.toString()).toBe("userId=user-123&page=3");
  });
});
