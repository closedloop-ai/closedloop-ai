import { describe, expect, it } from "vitest";
import {
  facetListField,
  rosterCoverage,
  rosterMember,
} from "../facet-list-field";

type Filters = { owners: string[]; states: string[]; min?: number };

const DEFAULT: Filters = { owners: [], states: [] };
const FIELD = facetListField<Filters>({
  closed: { states: new Set(["open", "done"]) },
  default: DEFAULT,
  facets: ["owners", "states"],
  rosters: ["owners"],
  scalars: (read, into) => {
    const min = read("min");
    if (typeof min === "number") {
      into.min = min;
    }
  },
});

describe("facetListField (FEA-720)", () => {
  it("dedupes each facet, drops what a closed facet no longer offers, and keeps the rest", () => {
    expect(
      FIELD.parse({
        owners: ["b", 1, "", "a", "b"],
        retired: ["x"],
        states: ["open", "gone", "open"],
      })
    ).toEqual({ owners: ["b", "a"], states: ["open"] });
  });

  it("restores the default when nothing narrows, and rejects a value that is not a record", () => {
    expect(FIELD.parse({ owners: "a", states: ["gone"] })).toBe(DEFAULT);
    expect(FIELD.parse(["a"])).toBeUndefined();
  });

  it("reads the record's other keys through `scalars`", () => {
    expect(FIELD.parse({ min: 3, owners: ["a"] })).toEqual({
      ...DEFAULT,
      min: 3,
      owners: ["a"],
    });
  });

  it("drops ids a complete roster no longer has, and leaves an uncovered facet as stored", () => {
    const stored: Filters = { owners: ["kept", "gone"], states: ["open"] };
    const covered = new Set([
      rosterCoverage<Filters>("owners"),
      rosterMember<Filters>("owners", "kept"),
    ]);

    expect(FIELD.fitUniverse?.(stored, covered)).toEqual({
      owners: ["kept"],
      states: ["open"],
    });
    expect(FIELD.fitUniverse?.(stored, new Set())).toBe(stored);
    expect(
      FIELD.fitUniverse?.(
        { owners: ["gone"], states: [] },
        new Set([rosterCoverage<Filters>("owners")])
      )
    ).toBe(DEFAULT);
  });
});
