import { afterEach, describe, expect, it, vi } from "vitest";

import { parsePositiveIntegerEnv } from "../env-parse.js";

const VAR_NAME = "MCP_ENV_PARSE_TEST_VALUE";
const DEFAULT_VALUE = 30_000;

afterEach(() => {
  Reflect.deleteProperty(process.env, VAR_NAME);
});

function parse(rawValue: string, maximumValue?: number): number {
  process.env[VAR_NAME] = rawValue;
  return maximumValue === undefined
    ? parsePositiveIntegerEnv(VAR_NAME, DEFAULT_VALUE)
    : parsePositiveIntegerEnv(VAR_NAME, DEFAULT_VALUE, 1, maximumValue);
}

describe("parsePositiveIntegerEnv reads the whole value", () => {
  it("reads exponent notation as the number it denotes, not its first digit", () => {
    expect(parse("1e3")).toBe(1000);
  });

  it("rejects a value with a trailing suffix instead of taking its prefix", () => {
    expect(parse("200abc")).toBe(DEFAULT_VALUE);
    expect(parse("30s")).toBe(DEFAULT_VALUE);
  });

  it("rejects a fractional value", () => {
    expect(parse("1.5")).toBe(DEFAULT_VALUE);
    expect(parse("0.9")).toBe(DEFAULT_VALUE);
  });

  it("rejects a magnitude past the exactly-representable integer range", () => {
    expect(parse("9007199254740993")).toBe(DEFAULT_VALUE);
    expect(parse("1e400")).toBe(DEFAULT_VALUE);
  });

  it("rejects a value above an explicit maximum", () => {
    expect(parse("2147483648", 2_147_483_647)).toBe(DEFAULT_VALUE);
    expect(parse("2147483647", 2_147_483_647)).toBe(2_147_483_647);
  });

  it("rejects zero, a negative, and whitespace", () => {
    expect(parse("0")).toBe(DEFAULT_VALUE);
    expect(parse("-5")).toBe(DEFAULT_VALUE);
    expect(parse(" ")).toBe(DEFAULT_VALUE);
  });

  it("returns the default when the variable is absent", () => {
    Reflect.deleteProperty(process.env, VAR_NAME);
    expect(parsePositiveIntegerEnv(VAR_NAME, DEFAULT_VALUE)).toBe(
      DEFAULT_VALUE
    );
  });

  it("treats an empty value as unset rather than as zero", () => {
    expect(parse("")).toBe(DEFAULT_VALUE);

    process.env[VAR_NAME] = "";
    expect(parsePositiveIntegerEnv(VAR_NAME, DEFAULT_VALUE, 0)).toBe(
      DEFAULT_VALUE
    );
  });

  it("returns a plain in-range integer unchanged", () => {
    expect(parse("200")).toBe(200);
  });
});

describe("mcp-session-store reads its tunables through the helper", () => {
  it("falls back to the default TTL instead of carrying NaN forward", async () => {
    vi.resetModules();
    process.env.MCP_SERVER_CACHE_TTL_MS = "10m";
    try {
      const store = await import("../mcp-session-store.js");
      expect(store.MCP_SERVER_CACHE_TTL_MS).toBe(60_000);
    } finally {
      Reflect.deleteProperty(process.env, "MCP_SERVER_CACHE_TTL_MS");
      vi.resetModules();
    }
  });
});
