import { describe, expect, it } from "vitest";
import { z } from "zod";
import { activityBucketSchema } from "./desktop-agent-sessions-schema";

function parseWire(json: string): unknown {
  return JSON.parse(json);
}

const BY_MODEL_VALUE = z.object({
  cIn: z.number().finite().nonnegative(),
  cOut: z.number().finite().nonnegative(),
  cCache: z.number().finite().nonnegative(),
});

function bucketWire(byModelJson: string): string {
  return `{"label":"bucket-1","cIn":1,"cOut":2,"cCache":3,"total":4,"toolStart":0,"tl0":null,"byModel":${byModelJson}}`;
}

const HOSTILE_BY_MODEL =
  '{"__proto__":{"cIn":1000,"cOut":500,"cCache":0},"gpt-5":{"cIn":7,"cOut":3,"cCache":1}}';

describe("activityBucketSchema.byModel", () => {
  it("keeps a __proto__ model entry that z.record silently deletes", () => {
    const raw = parseWire(bucketWire(HOSTILE_BY_MODEL));

    const stock = z
      .record(z.string().trim().min(1), BY_MODEL_VALUE)
      .parse(parseWire(HOSTILE_BY_MODEL));
    expect(Object.keys(stock)).toEqual(["gpt-5"]);

    const bucket = activityBucketSchema.parse(raw);

    expect(Object.keys(bucket.byModel).sort()).toEqual(["__proto__", "gpt-5"]);
    expect(
      Object.values(bucket.byModel).reduce(
        (total, entry) => total + entry.cIn + entry.cOut,
        0
      )
    ).toBe(1510);
  });

  it("folds a valid bucket byte-identically, key order included", () => {
    const byModel =
      '{"gpt-5":{"cIn":1,"cOut":2,"cCache":3},"claude":{"cIn":4,"cOut":5,"cCache":6}}';

    const bucket = activityBucketSchema.parse(parseWire(bucketWire(byModel)));

    expect(Object.keys(bucket.byModel)).toEqual(["gpt-5", "claude"]);
    expect(bucket.byModel).toEqual(parseWire(byModel));
    expect(Object.getPrototypeOf(bucket.byModel)).toBe(Object.prototype);
  });

  it("still enforces the non-blank key bound the swap had to preserve", () => {
    const result = activityBucketSchema.safeParse(
      parseWire(bucketWire('{"   ":{"cIn":1,"cOut":2,"cCache":3}}'))
    );

    expect(result.success).toBe(false);
  });

  it("still enforces the value bounds under the hostile key", () => {
    const result = activityBucketSchema.safeParse(
      parseWire(bucketWire('{"__proto__":{"cIn":-1,"cOut":2,"cCache":3}}'))
    );

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual([
      "byModel",
      "__proto__",
      "cIn",
    ]);
  });
});
