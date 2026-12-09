import { describe, expect, it } from "vitest";

import { countPredicateBindParameters } from "./postgres-bind-parameters";

describe("countPredicateBindParameters (ISS-7271)", () => {
  it("counts one bind per leaf value", () => {
    expect(countPredicateBindParameters({})).toBe(0);
    expect(countPredicateBindParameters({ componentKind: "skill" })).toBe(1);
    expect(
      countPredicateBindParameters({ session: { artifact: { orgId: "o" } } })
    ).toBe(1);
  });

  it("counts every element of an `in` list, and nothing for an empty one", () => {
    expect(
      countPredicateBindParameters({ componentKind: { in: ["a", "b", "c"] } })
    ).toBe(3);
    expect(countPredicateBindParameters({ agentComponentId: { in: [] } })).toBe(
      0
    );
  });

  it("counts each arm of an OR, including a per-identity readmission arm", () => {
    expect(
      countPredicateBindParameters({
        OR: [
          { componentKey: { contains: "x", mode: "insensitive" } },
          { componentKind: "skill", componentKeyNormalized: "a" },
          { componentKind: "skill", componentKeyNormalized: "b" },
        ],
      })
    ).toBe(6);
  });

  it("counts both window bounds, treating a Date as the scalar it is", () => {
    expect(
      countPredicateBindParameters({
        lastInvokedAt: { gte: new Date(0), lte: new Date(1) },
      })
    ).toBe(2);
  });

  it("counts a query mode rather than guessing it apart from a `mode` column", () => {
    expect(
      countPredicateBindParameters({ name: { contains: "x", mode: "default" } })
    ).toBe(2);
    expect(countPredicateBindParameters({ mode: "insensitive" })).toBe(1);
    expect(countPredicateBindParameters({ mode: { in: ["a", "b"] } })).toBe(2);
  });

  it("over-counts rather than under-counts what it cannot be exact about", () => {
    expect(countPredicateBindParameters(undefined)).toBe(0);
    expect(countPredicateBindParameters({ agentComponentId: null })).toBe(1);
  });
});
