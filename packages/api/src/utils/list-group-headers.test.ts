import { describe, expect, it } from "vitest";
import { listGroupHeaders } from "./list-group-headers.ts";

describe("listGroupHeaders (ISS-13111)", () => {
  it("nests each cell under its primary key and sums the parent's count", () => {
    expect(
      listGroupHeaders(
        [
          { key: "t1", subkey: "red", count: 2 },
          { key: "t1", subkey: null, count: 1 },
          { key: null, subkey: null, count: 4 },
        ],
        true
      )
    ).toEqual([
      {
        key: "t1",
        count: 3,
        subgroups: [
          { key: "red", count: 2 },
          { key: null, count: 1 },
        ],
      },
      { key: null, count: 4, subgroups: [{ key: null, count: 4 }] },
    ]);
  });

  it("keeps single-level headers flat, with no subgroups key", () => {
    expect(listGroupHeaders([{ key: "red", count: 2 }], false)).toEqual([
      { key: "red", count: 2 },
    ]);
  });

  it("carries each level's label only where the statement selected one (ISS-13034)", () => {
    expect(
      listGroupHeaders(
        [
          { key: "m1", subkey: "p1", count: 2, label: "Acme", sublabel: "Ann" },
          { key: "m1", subkey: null, count: 1, label: "Acme", sublabel: null },
        ],
        true
      )
    ).toStrictEqual([
      {
        key: "m1",
        count: 3,
        label: "Acme",
        subgroups: [
          { key: "p1", count: 2, label: "Ann" },
          { key: null, count: 1 },
        ],
      },
    ]);
    expect(
      listGroupHeaders([{ key: "red", count: 2, label: null }], false)
    ).toStrictEqual([{ key: "red", count: 2 }]);
  });
});
