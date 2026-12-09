import { describe, expect, it } from "vitest";
import { capitalize } from "../capitalize";

describe("capitalize", () => {
  it("AC-4 uppercases the initial character and keeps empty input empty", () => {
    expect(capitalize("issue")).toBe("Issue");
    expect(capitalize("")).toBe("");
  });
});
