import { describe, expect, it } from "vitest";
import { describeCause } from "../describe-cause";

class DriverError extends Error {
  readonly code: unknown;
  constructor(code: unknown) {
    super("connect to db.internal:5432 as admin failed");
    this.name = "DriverError";
    this.code = code;
  }
}

describe("describeCause", () => {
  it.each([
    ["a string", "boom", "string"],
    ["a number", 42, "number"],
    ["undefined", undefined, "undefined"],
    ["null", null, "object"],
    ["a plain object", { code: "ECONNREFUSED" }, "object"],
  ])(
    "names %s that is not an Error by its typeof",
    (_label, value, expected) => {
      expect(describeCause(value)).toBe(expected);
    }
  );

  it("names an Error by its string code, never its message", () => {
    expect(describeCause(new DriverError("ECONNREFUSED"))).toBe("ECONNREFUSED");
  });

  it("falls back to the class name when code is an empty string", () => {
    expect(describeCause(new DriverError(""))).toBe("DriverError");
  });

  it.each([
    ["an array with a length", ["ECONNREFUSED"]],
    ["a number", 23_505],
  ])("falls back to the class name when code is %s", (_label, code) => {
    expect(describeCause(new DriverError(code))).toBe("DriverError");
  });

  it("names an Error with no code by its class name", () => {
    expect(describeCause(new TypeError("secret token abc"))).toBe("TypeError");
  });
});
