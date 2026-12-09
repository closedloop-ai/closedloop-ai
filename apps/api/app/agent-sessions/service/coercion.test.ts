import { describe, expect, it } from "vitest";
import { phaseLoopbackSchema } from "@/lib/desktop-agent-sessions-trace-schema";
import {
  JsonArrayIncompleteReason,
  mergeJsonArrayIncompleteness,
  parseCompleteJsonArrayOrEmpty,
  parseJsonArray,
  readJsonArray,
  toMetadata,
} from "./coercion";

const READABLE_FIRST = {
  from: "plan",
  to: "build",
  label: "replan",
  depth: 1,
};
const READABLE_LAST = {
  from: "ship",
  to: "test",
  label: "reopen",
  depth: 2,
};
const UNREADABLE_MEMBER = { from: "build" };

describe("readJsonArray", () => {
  it("keeps the readable members either side of an unreadable one", () => {
    const read = readJsonArray(
      [READABLE_FIRST, UNREADABLE_MEMBER, READABLE_LAST],
      phaseLoopbackSchema
    );

    expect(read.members).toEqual([READABLE_FIRST, READABLE_LAST]);
    expect(read.incomplete).toEqual({
      reason: JsonArrayIncompleteReason.UnreadableMembers,
      unreadableMembers: 1,
    });
  });

  it("omits the incompleteness report when every member is readable", () => {
    const read = readJsonArray(
      [READABLE_FIRST, READABLE_LAST],
      phaseLoopbackSchema
    );

    expect(read.members).toEqual([READABLE_FIRST, READABLE_LAST]);
    expect(Object.hasOwn(read, "incomplete")).toBe(false);
  });

  it.each([
    ["absent", undefined],
    ["null", null],
    ["stored empty", []],
  ])("reads %s as empty AND whole", (_label, value) => {
    const read = readJsonArray(value, phaseLoopbackSchema);

    expect(read.members).toEqual([]);
    expect(Object.hasOwn(read, "incomplete")).toBe(false);
  });

  it.each([
    ["a string", "not-json"],
    ["an object", { from: "plan" }],
    ["a number", 0],
  ])("reports %s as unreadable with NO member count", (_label, value) => {
    const read = readJsonArray(value, phaseLoopbackSchema);

    expect(read.members).toEqual([]);
    expect(read.incomplete).toEqual({
      reason: JsonArrayIncompleteReason.UnreadableValue,
    });
    expect(Object.hasOwn(read.incomplete ?? {}, "unreadableMembers")).toBe(
      false
    );
  });

  it("catches an unknowable loss with the same truthy predicate as a counted one", () => {
    const counted = readJsonArray(
      [READABLE_FIRST, UNREADABLE_MEMBER],
      phaseLoopbackSchema
    );
    const unknowable = readJsonArray("not-json", phaseLoopbackSchema);
    const whole = readJsonArray([READABLE_FIRST], phaseLoopbackSchema);

    expect(
      [counted, unknowable, whole].map((read) => Boolean(read.incomplete))
    ).toEqual([true, true, false]);
  });
});

describe("parseJsonArray", () => {
  it("serves the readable members of a partially corrupt persisted array", () => {
    expect(
      parseJsonArray(
        [READABLE_FIRST, UNREADABLE_MEMBER, READABLE_LAST],
        phaseLoopbackSchema
      )
    ).toEqual([READABLE_FIRST, READABLE_LAST]);
  });

  it("still reads an absent column as empty", () => {
    expect(parseJsonArray(null, phaseLoopbackSchema)).toEqual([]);
  });
});

describe("parseCompleteJsonArrayOrEmpty", () => {
  it("discards the readable members, which is why its four call sites are named", () => {
    expect(
      parseCompleteJsonArrayOrEmpty(
        [READABLE_FIRST, UNREADABLE_MEMBER, READABLE_LAST],
        phaseLoopbackSchema
      )
    ).toEqual([]);
  });

  it("returns every member when the array is whole", () => {
    expect(
      parseCompleteJsonArrayOrEmpty(
        [READABLE_FIRST, READABLE_LAST],
        phaseLoopbackSchema
      )
    ).toEqual([READABLE_FIRST, READABLE_LAST]);
  });
});

describe("mergeJsonArrayIncompleteness", () => {
  const members = (unreadableMembers: number) =>
    ({
      reason: JsonArrayIncompleteReason.UnreadableMembers,
      unreadableMembers,
    }) as const;
  const unknowable = {
    reason: JsonArrayIncompleteReason.UnreadableValue,
  } as const;

  it("sums the lost members across records", () => {
    expect(mergeJsonArrayIncompleteness(members(2), members(3))).toEqual({
      reason: JsonArrayIncompleteReason.UnreadableMembers,
      unreadableMembers: 5,
    });
  });

  it("adopts the first incompleteness when there is no running total", () => {
    expect(mergeJsonArrayIncompleteness(undefined, members(2))).toEqual(
      members(2)
    );
  });

  it("lets an unknowable loss ABSORB, from either side and permanently", () => {
    expect(mergeJsonArrayIncompleteness(members(4), unknowable)).toEqual(
      unknowable
    );
    expect(mergeJsonArrayIncompleteness(unknowable, members(4))).toEqual(
      unknowable
    );
    expect(mergeJsonArrayIncompleteness(unknowable, unknowable)).toEqual(
      unknowable
    );
  });
});

describe("toMetadata preserves a __proto__ key (ISS-10177)", () => {
  it("keeps a top-level __proto__ alongside ordinary keys", () => {
    const stored = JSON.parse('{"a":1,"__proto__":{"deep":1}}');

    const result = toMetadata(stored);

    expect(Object.keys(result ?? {}).sort()).toEqual(["__proto__", "a"]);
    // biome-ignore lint/suspicious/noProto: ISS-10177 regression — the hostile key IS the subject under test
    expect(result?.__proto__).toEqual({ deep: 1 });
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
  });

  it("keeps a NESTED __proto__, which a top-level-only guard would miss", () => {
    const stored = JSON.parse('{"outer":{"__proto__":{"deep":1},"keep":2}}');

    const result = toMetadata(stored);

    expect(result).toEqual(
      JSON.parse('{"outer":{"__proto__":{"deep":1},"keep":2}}')
    );
    const outer = result?.outer as Record<string, unknown>;
    expect(Object.keys(outer).sort()).toEqual(["__proto__", "keep"]);
  });

  it("still rejects a non-object into null", () => {
    expect(toMetadata("a string")).toBeNull();
    expect(toMetadata([1, 2, 3])).toBeNull();
    expect(toMetadata(null)).toBeNull();
  });
});
