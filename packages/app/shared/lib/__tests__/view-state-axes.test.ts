import { describe, expect, it } from "vitest";
import {
  advanceViewStateVersions,
  PERSISTED_VIEW_STATE_VERSIONS_SCHEMA,
  VIEW_STATE_MAX_VERSION,
  VIEW_STATE_UNVERSIONED,
  ViewStateAxis,
  viewStateVersionOf,
} from "../view-state-axes";

describe("viewStateVersionOf", () => {
  it("answers UNVERSIONED for an axis the view carries no stamp for", () => {
    expect(viewStateVersionOf({}, ViewStateAxis.HiddenColumns)).toBe(
      VIEW_STATE_UNVERSIONED
    );
  });
});

describe("PERSISTED_VIEW_STATE_VERSIONS_SCHEMA", () => {
  it("drops a corrupt entry without costing the stamps beside it", () => {
    const parsed = PERSISTED_VIEW_STATE_VERSIONS_SCHEMA.parse({
      columnOrder: 1,
      hiddenColumns: "three",
      sort: -1,
    });

    expect(parsed).toEqual({ columnOrder: 1 });
  });

  it("degrades a non-object envelope to no stamps rather than failing", () => {
    expect(PERSISTED_VIEW_STATE_VERSIONS_SCHEMA.parse("nope")).toEqual({});
    expect(PERSISTED_VIEW_STATE_VERSIONS_SCHEMA.parse(undefined)).toEqual({});
  });

  it("drops an over-ceiling entry without costing the stamps beside it", () => {
    const parsed = PERSISTED_VIEW_STATE_VERSIONS_SCHEMA.parse({
      columnOrder: 1,
      hiddenColumns: VIEW_STATE_MAX_VERSION + 1,
      sort: VIEW_STATE_MAX_VERSION,
    });

    expect(parsed).toEqual({ columnOrder: 1, sort: VIEW_STATE_MAX_VERSION });
  });

  it("never lets a stored __proto__ key reach the parsed map", () => {
    const parsed = PERSISTED_VIEW_STATE_VERSIONS_SCHEMA.parse(
      JSON.parse('{"__proto__":{"polluted":7},"sort":1}')
    );

    expect(Object.hasOwn(parsed, "__proto__")).toBe(false);
    expect(viewStateVersionOf(parsed, ViewStateAxis.Sort)).toBe(1);
  });
});

describe("advanceViewStateVersions", () => {
  it("lays this build's stamps over the record's", () => {
    expect(
      advanceViewStateVersions(
        { [ViewStateAxis.Sort]: 1, [ViewStateAxis.ColumnOrder]: 2 },
        { [ViewStateAxis.Sort]: 2 }
      )
    ).toEqual({ [ViewStateAxis.ColumnOrder]: 2, [ViewStateAxis.Sort]: 2 });
  });

  it("carries a stamp for an axis only a NEWER build names", () => {
    expect(
      advanceViewStateVersions(
        { [ViewStateAxis.Sort]: 1, rowDensity: 3 },
        { [ViewStateAxis.Sort]: 2 }
      )
    ).toEqual({ [ViewStateAxis.Sort]: 2, rowDensity: 3 });
  });
});
