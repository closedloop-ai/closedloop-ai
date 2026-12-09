import { describe, expect, it } from "vitest";
import { matchesPrismaWhere } from "@/__tests__/support/prisma-write-semantics.test-fixtures";

describe("prisma-write-semantics double: JSON path filters", () => {
  it.each([
    ["gateway-1", true],
    ["gateway-2", false],
  ])("evaluates `equals` %s at the path as %s", (operand, expected) => {
    expect(
      matchesPrismaWhere(row, {
        capabilities: { path: ["identity", "gatewayId"], equals: operand },
      })
    ).toBe(expected);
  });

  it.each([
    [["old-1"], true],
    [["old-2"], false],
  ])("evaluates `array_contains` %j at the path as %s", (operand, expected) => {
    expect(
      matchesPrismaWhere(row, {
        capabilities: {
          path: ["identity", "retired"],
          array_contains: operand,
        },
      })
    ).toBe(expected);
  });

  it("throws on an operator it does not model beside `path`", () => {
    expect(() =>
      matchesPrismaWhere(row, {
        capabilities: { path: ["identity", "gatewayId"], string_contains: "g" },
      })
    ).toThrow(UNMODELLED_OPERATOR_ERROR);
  });
});

const UNMODELLED_OPERATOR_ERROR =
  /JSON path filter `string_contains` is not modelled/;

const row = {
  capabilities: { identity: { gatewayId: "gateway-1", retired: ["old-1"] } },
};
