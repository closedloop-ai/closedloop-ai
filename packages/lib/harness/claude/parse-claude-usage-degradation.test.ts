import { describe, expect, it } from "vitest";
import { toIso } from "../parser-utils";
import { extractDedupedUsage, parseJsonValue } from "./claude-usage";

function usageEntry(
  message: Record<string, unknown>,
  extra: Record<string, unknown> = {}
): { entry: Record<string, unknown>; iso: string | null } {
  return {
    entry: { uuid: "u-1", requestId: "req-1", message, ...extra },
    iso: "2026-07-09T12:00:00.000Z",
  };
}

const VALID_USAGE = {
  input_tokens: 10,
  output_tokens: 5,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
};

describe("parseJsonValue", () => {
  it("parses valid JSON of every shape the transcript carries", () => {
    expect(parseJsonValue('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonValue("[1,2]")).toEqual([1, 2]);
    expect(parseJsonValue('"s"')).toBe("s");
    expect(parseJsonValue("null")).toBeNull();
  });

  it("returns undefined rather than throwing on malformed JSON", () => {
    expect(parseJsonValue("{not json")).toBeUndefined();
    expect(parseJsonValue("")).toBeUndefined();
  });

  it("distinguishes a parsed null from an unreadable value", () => {
    expect(parseJsonValue("null")).toBeNull();
    expect(parseJsonValue("nul")).toBeUndefined();
  });
});

describe("toIso", () => {
  it("returns null for a string that is not a datetime", () => {
    expect(toIso("2026-07-09T12:00:00.000Z")).toBe("2026-07-09T12:00:00.000Z");
    expect(toIso("not-a-date")).toBeNull();
  });

  it("treats an empty string as absent, not as a timestamp", () => {
    expect(toIso("")).toBeNull();
  });

  it("returns null for a number no Date can represent", () => {
    expect(toIso(Number.NaN)).toBeNull();
    expect(toIso(Number.POSITIVE_INFINITY)).toBeNull();
    expect(toIso(Number.NEGATIVE_INFINITY)).toBeNull();
    expect(toIso(8.64e15 + 1)).toBeNull();
  });

  it("still converts a representable epoch, including the boundary", () => {
    expect(toIso(8.64e15)).toBe("+275760-09-13T00:00:00.000Z");
    expect(toIso(-1)).toBe("1969-12-31T23:59:59.999Z");
  });

  it("returns null for anything that is not a timestamp", () => {
    expect(toIso(true)).toBeNull();
    expect(toIso({ at: "2026-01-01" })).toBeNull();
    expect(toIso([])).toBeNull();
    expect(toIso(["2026-01-01"])).toBeNull();
  });
});

describe("extractDedupedUsage — which records are skipped", () => {
  it("records a usage line that carries a real model and a usage block", () => {
    const map = extractDedupedUsage([
      usageEntry({ model: "claude-opus-4", usage: VALID_USAGE }),
    ]);
    expect(map.size).toBe(1);
  });

  it("skips an entry whose model is absent or not a string", () => {
    expect(extractDedupedUsage([usageEntry({ usage: VALID_USAGE })]).size).toBe(
      0
    );
    expect(
      extractDedupedUsage([usageEntry({ model: 7, usage: VALID_USAGE })]).size
    ).toBe(0);
  });

  it("skips a <synthetic> model", () => {
    expect(
      extractDedupedUsage([
        usageEntry({ model: "<synthetic>", usage: VALID_USAGE }),
      ]).size
    ).toBe(0);
  });

  it("skips an entry with no usage block", () => {
    expect(
      extractDedupedUsage([usageEntry({ model: "claude-opus-4" })]).size
    ).toBe(0);
  });

  it("drops only the offending line when a counter fails the storage contract", () => {
    const map = extractDedupedUsage([
      usageEntry(
        {
          model: "claude-opus-4",
          usage: { ...VALID_USAGE, input_tokens: 1.5 },
        },
        { uuid: "u-bad", requestId: "req-bad" }
      ),
      usageEntry({ model: "claude-opus-4", usage: VALID_USAGE }),
    ]);
    expect(map.size).toBe(1);
  });

  it("keeps a negative counter out of the map rather than storing it", () => {
    const map = extractDedupedUsage([
      usageEntry({
        model: "claude-opus-4",
        usage: { ...VALID_USAGE, output_tokens: -1 },
      }),
    ]);
    expect(map.size).toBe(0);
  });
});
