import { describe, expect, it } from "vitest";
import { z } from "zod";
import { protoSafeRecord } from "./proto-safe-record";

const countsSchema = z.object({ input: z.number(), output: z.number() });
const tokensByModelSchema = protoSafeRecord(z.string().max(200), countsSchema);

function parseHostileRecord(json: string): Record<string, unknown> {
  return JSON.parse(json) as Record<string, unknown>;
}

describe("protoSafeRecord", () => {
  it("keeps a __proto__ entry that z.record silently deletes", () => {
    const raw = parseHostileRecord(
      '{"__proto__":{"input":1000,"output":500},"gpt-5":{"input":7,"output":3}}'
    );

    const stock = z.record(z.string(), countsSchema).parse(raw);
    expect(Object.keys(stock)).toEqual(["gpt-5"]);

    const safe = tokensByModelSchema.parse(raw);

    expect(Object.keys(safe).sort()).toEqual(["__proto__", "gpt-5"]);
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    expect(safe.__proto__).toEqual({ input: 1000, output: 500 });
    expect(
      Object.values(safe).reduce((total, counts) => total + counts.input, 0)
    ).toBe(1007);
  });

  it("hands back a normally-prototyped object, not a null-prototype one", () => {
    const safe = tokensByModelSchema.parse(
      parseHostileRecord('{"__proto__":{"input":1,"output":2}}')
    );

    expect(Object.getPrototypeOf(safe)).toBe(Object.prototype);
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    expect(JSON.parse(JSON.stringify(safe)).__proto__).toEqual({
      input: 1,
      output: 2,
    });
  });

  it("folds a valid model byte-identically, including key order", () => {
    const raw = parseHostileRecord(
      '{"gpt-5":{"input":1,"output":2},"claude":{"input":3,"output":4}}'
    );

    const safe = tokensByModelSchema.parse(raw);

    expect(Object.keys(safe)).toEqual(["gpt-5", "claude"]);
    expect(safe).toEqual(raw);
  });

  it("keeps a __proto__-lookalike key distinct from the real one", () => {
    const raw = parseHostileRecord(
      '{"__proto__":{"input":1,"output":1},"__proto__~":{"input":2,"output":2}}'
    );

    const safe = tokensByModelSchema.parse(raw);

    expect(Object.keys(safe).sort()).toEqual(["__proto__", "__proto__~"]);
    // biome-ignore lint/suspicious/noProto: ISS-8565 regression — the hostile key IS the subject under test
    expect(safe.__proto__).toEqual({ input: 1, output: 1 });
    expect(safe["__proto__~"]).toEqual({ input: 2, output: 2 });
  });

  it("still rejects a bad value under the hostile key, with its path", () => {
    const result = tokensByModelSchema.safeParse(
      parseHostileRecord('{"__proto__":{"input":"nope","output":500}}')
    );

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["__proto__", "input"]);
  });

  it("rejects an over-length key with its path (ISS-8990)", () => {
    const schema = protoSafeRecord(z.string().max(4), countsSchema);
    const result = schema.safeParse(
      parseHostileRecord('{"gpt-5-turbo":{"input":9,"output":1}}')
    );

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["gpt-5-turbo"]);
  });

  it("stays required on the object it is a property of", () => {
    const envelope = z.object({ tokensByModel: tokensByModelSchema }).strict();

    expect(envelope.safeParse({}).success).toBe(false);
  });

  it("rejects a non-record where z.record would", () => {
    expect(tokensByModelSchema.safeParse(null).success).toBe(false);
    expect(tokensByModelSchema.safeParse([]).success).toBe(false);
    expect(tokensByModelSchema.safeParse("gpt-5").success).toBe(false);
  });

  it.each([
    ["Date", new Date()],
    ["Map", new Map([["gpt-5", { input: 1, output: 2 }]])],
    ["Set", new Set(["gpt-5"])],
  ])("rejects a %s instead of folding it to an empty map", (_label, input) => {
    const stock = z.record(z.string(), countsSchema).safeParse(input);
    expect(stock.success).toBe(false);

    const result = tokensByModelSchema.safeParse(input);

    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
  });

  it("names what it received, so a worker rejection stays triageable", () => {
    const result = tokensByModelSchema.safeParse(new Date());

    expect(result.error?.issues[0]?.message).toBe(
      "Expected a plain object, received Date"
    );
  });

  it("still accepts the null-prototype container the builders produce", () => {
    const raw: Record<string, unknown> = Object.create(null);
    const hostileKey = "__proto__";
    raw[hostileKey] = { input: 4, output: 6 };

    const safe = tokensByModelSchema.parse(raw);

    expect(Object.keys(safe)).toEqual(["__proto__"]);
  });
});
