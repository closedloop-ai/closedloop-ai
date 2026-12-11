import { describe, expect, it } from "vitest";
import { apiKeyLastUsedAtUpdate } from "../api-key-last-used-at";

function staleWhere(id: string, windowStart: string) {
  return {
    id,
    OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(windowStart) } }],
  };
}

describe("apiKeyLastUsedAtUpdate", () => {
  it("writes only over a value from an earlier UTC quarter-hour", () => {
    const at = new Date("2026-10-28T20:14:59.999Z");
    expect(apiKeyLastUsedAtUpdate("key_1", at)).toEqual({
      where: staleWhere("key_1", "2026-10-28T20:00:00.000Z"),
      data: { lastUsedAt: at },
    });
  });

  it("starts a new window exactly on the quarter-hour", () => {
    const at = new Date("2026-10-28T20:15:00.000Z");
    expect(apiKeyLastUsedAtUpdate("key_1", at)).toEqual({
      where: staleWhere("key_1", "2026-10-28T20:15:00.000Z"),
      data: { lastUsedAt: at },
    });
  });
});
