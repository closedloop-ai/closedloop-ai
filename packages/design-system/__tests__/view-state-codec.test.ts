import {
  createViewStateCodec,
  LEGACY_VIEW_STATE_REVISION,
  type ViewStateAxisSpecs,
  type ViewStateRevisionSpec,
} from "@closedloop-ai/design-system/lib/view-state-codec";
import { beforeEach, describe, expect, it } from "vitest";
import type { ZodType } from "zod";

function schemaAccepting<TValue>(
  isValid: (value: unknown) => boolean
): ZodType<TValue> {
  const stub: unknown = {
    safeParse: (value: unknown) =>
      isValid(value)
        ? { success: true, data: value }
        : { success: false, error: new Error("invalid") },
  };
  return stub as ZodType<TValue>;
}

type ExampleViewState = {
  columnIds: ReadonlySet<string>;
  page: number;
  widths: ReadonlyMap<string, number>;
  pinned?: ReadonlySet<string>;
  search?: string;
};

const EXAMPLE_AXES = {
  columnIds: {
    kind: "set",
    required: true,
    schema: schemaAccepting<ReadonlySet<string>>(
      (value) => value instanceof Set
    ),
  },
  page: {
    kind: "json",
    required: true,
    schema: schemaAccepting<number>((value) => typeof value === "number"),
  },
  pinned: {
    kind: "set",
    required: false,
    schema: schemaAccepting<ReadonlySet<string>>(() => true),
  },
  search: {
    kind: "json",
    required: false,
    schema: schemaAccepting<string>((value) => typeof value === "string"),
  },
  widths: {
    kind: "map",
    required: true,
    schema: schemaAccepting<ReadonlyMap<string, number>>(
      (value) => value instanceof Map
    ),
  },
} as const satisfies ViewStateAxisSpecs<ExampleViewState>;

const codec = createViewStateCodec<ExampleViewState>(EXAMPLE_AXES);

function exampleView(): ExampleViewState {
  return {
    columnIds: new Set(["name", "owner"]),
    page: 2,
    widths: new Map([["name", 240]]),
  };
}

describe("createViewStateCodec — the compile-time completeness guard", () => {
  it("refuses an axis table that does not name every field of the state", () => {
    // had to carry across the generalization. The `@ts-expect-error` below IS
    const incomplete = {
      columnIds: {
        kind: "set",
        required: true,
        schema: schemaAccepting<ReadonlySet<string>>(
          (value) => value instanceof Set
        ),
      },
      page: {
        kind: "json",
        required: true,
        schema: schemaAccepting<number>((value) => typeof value === "number"),
      },
      // @ts-expect-error — `widths` and `search` are undeclared.
    } as const satisfies ViewStateAxisSpecs<ExampleViewState>;

    expect(Object.keys(incomplete)).toEqual(["columnIds", "page"]);
  });
});

describe("createViewStateCodec — the round trip", () => {
  it("carries Set and Map axes through JSON, which a raw stringify does not", () => {
    const view = exampleView();

    const restored = codec.deserialize(
      JSON.parse(JSON.stringify(codec.serialize(view)))
    );

    expect(restored?.columnIds).toEqual(new Set(["name", "owner"]));
    expect(restored?.widths).toEqual(new Map([["name", 240]]));
    const raw = JSON.parse(JSON.stringify(view));
    expect(raw.columnIds).toEqual({});
    expect(raw.widths).toEqual({});
  });

  it("omits an axis the state carries as undefined rather than writing it", () => {
    const serialized = codec.serialize({ ...exampleView(), search: undefined });

    expect(Object.hasOwn(serialized, "search")).toBe(false);
  });
});

describe("PRD-721 AC-5 / DT-FS-11 view-state untrusted input", () => {
  it("refuses a Set axis stored as the plain {} a raw stringify wrote, on the declared kind alone", () => {
    const stored = { ...codec.serialize(exampleView()), pinned: {} };

    expect(codec.deserialize(stored)).toBeNull();
  });

  it("refuses a payload missing a required axis, but restores one missing an optional axis", () => {
    const complete = codec.serialize(exampleView());
    const { page, ...missingRequired } = complete;

    expect(codec.deserialize(missingRequired)).toBeNull();
    expect(codec.deserialize(complete)?.page).toBe(page);
  });

  it("refuses a declared axis whose value its schema rejects", () => {
    expect(
      codec.deserialize({ ...codec.serialize(exampleView()), page: "two" })
    ).toBeNull();
  });

  it("carries an axis this build does not name across the round trip", () => {
    const restored = codec.deserialize({
      ...codec.serialize(exampleView()),
      groupBy: { field: "repo" },
    });

    expect(restored).not.toBeNull();
    expect(Reflect.get(restored as object, "groupBy")).toEqual({
      field: "repo",
    });
  });

  it("drops a malformed tag on an axis this build does not name, restoring every declared axis", () => {
    const restored = codec.deserialize({
      ...codec.serialize(exampleView()),
      axisFromANewerBuild: { "@@map": "not-an-array" },
    });

    expect(restored).not.toBeNull();
    expect(restored?.page).toBe(2);
    expect(restored?.columnIds).toEqual(new Set(["name", "owner"]));
    expect(Object.hasOwn(restored as object, "axisFromANewerBuild")).toBe(
      false
    );
  });

  it("still refuses a malformed tag on an axis this build DOES declare", () => {
    expect(
      codec.deserialize({
        ...codec.serialize(exampleView()),
        widths: { "@@map": "not-an-array" },
      })
    ).toBeNull();
  });

  it("never lets a stored __proto__ key reach the restored object", () => {
    const restored = codec.deserialize(
      JSON.parse(
        '{"__proto__":{"polluted":true},"page":1,"columnIds":{"@@set":[]},"widths":{"@@map":[]}}'
      )
    );

    expect(restored).not.toBeNull();
    expect(Reflect.get(restored as object, "polluted")).toBeUndefined();
    expect(Object.getPrototypeOf(restored)).toBe(Object.prototype);
  });
});

type RevisionedViewState = {
  dateRange: string;
  page: number;
  search?: string;
};

const V1_DATE_RANGES = ["last7Days", "last30Days", "all"];

const REVISIONED_AXES = {
  dateRange: {
    kind: "json",
    required: true,
    schema: schemaAccepting<string>(
      (value) => typeof value === "string" && V1_DATE_RANGES.includes(value)
    ),
  },
  page: {
    kind: "json",
    required: true,
    schema: schemaAccepting<number>((value) => typeof value === "number"),
  },
  search: {
    kind: "json",
    required: false,
    schema: schemaAccepting<string>((value) => typeof value === "string"),
  },
} as const satisfies ViewStateAxisSpecs<RevisionedViewState>;

const CURRENT_REVISION = 1;

const LEGACY_DATE_RANGE_SPELLINGS: Record<string, string> = {
  "7d": "last7Days",
  "30d": "last30Days",
};

let migrateCalls: { from: number }[] = [];

function revisionedCodec(migrate?: ViewStateRevisionSpec["migrate"]) {
  return createViewStateCodec<RevisionedViewState>(REVISIONED_AXES, {
    current: CURRENT_REVISION,
    migrate:
      migrate ??
      ((payload, from) => {
        migrateCalls.push({ from });
        const stored = payload.dateRange;
        const respelled =
          typeof stored === "string"
            ? LEGACY_DATE_RANGE_SPELLINGS[stored]
            : undefined;
        return respelled === undefined
          ? payload
          : { ...payload, dateRange: respelled };
      }),
  });
}

const unversionedCodec =
  createViewStateCodec<RevisionedViewState>(REVISIONED_AXES);

const V2_DATE_RANGES = ["past7Days", "past30Days", "all"];

const V2_DATE_RANGE_SPELLINGS: Record<string, string> = {
  last7Days: "past7Days",
  last30Days: "past30Days",
};

const newerBuild = createViewStateCodec<RevisionedViewState>(
  {
    ...REVISIONED_AXES,
    dateRange: {
      kind: "json",
      required: true,
      schema: schemaAccepting<string>(
        (value) => typeof value === "string" && V2_DATE_RANGES.includes(value)
      ),
    },
  },
  {
    current: CURRENT_REVISION + 1,
    migrate: (payload) => {
      const stored = payload.dateRange;
      const respelled =
        typeof stored === "string"
          ? V2_DATE_RANGE_SPELLINGS[stored]
          : undefined;
      return respelled === undefined
        ? payload
        : { ...payload, dateRange: respelled };
    },
  }
);

const LEGACY_PAYLOAD = { dateRange: "7d", page: 3 };

describe("PRD-721 AC-5 / DT-FS-11 model revisions (ISS-9480)", () => {
  beforeEach(() => {
    migrateCalls = [];
  });

  it("restores a view written under an older revision that the unversioned codec loses whole", () => {
    expect(unversionedCodec.deserialize(LEGACY_PAYLOAD)).toBeNull();

    const restored = revisionedCodec().deserialize(LEGACY_PAYLOAD);

    expect(restored).toEqual({ dateRange: "last7Days", page: 3 });
    expect(migrateCalls).toEqual([{ from: 0 }]);
  });

  it("stamps this build's revision when it serializes", () => {
    const serialized = revisionedCodec().serialize({
      dateRange: "last7Days",
      page: 1,
    });

    expect(serialized["@@rev"]).toBe(CURRENT_REVISION);
  });

  it("passes a valid newer revision through without migration", () => {
    const fromNewerBuild = { "@@rev": 5, dateRange: "last7Days", page: 1 };

    expect(revisionedCodec().deserialize(fromNewerBuild)).not.toBeNull();
    expect(migrateCalls).toEqual([]);
  });

  it("stamps its own revision over a newer build's view, so an edit it writes is migrated rather than refused", () => {
    const fromNewerBuild = newerBuild.serialize({ dateRange: "all", page: 1 });

    const restored = revisionedCodec().deserialize(fromNewerBuild);
    const edited = revisionedCodec().serialize({
      ...(restored as RevisionedViewState),
      dateRange: "last7Days",
    });

    expect(newerBuild.deserialize(edited)).toEqual({
      dateRange: "past7Days",
      page: 1,
    });
    expect(edited["@@rev"]).toBe(CURRENT_REVISION);
    expect(restored).toEqual({ dateRange: "all", page: 1 });
  });

  it("refuses a payload whose stamp is not a revision, rather than reading it as legacy", () => {
    for (const stamp of ["banana", -1, 1.5, null, Number.NaN]) {
      expect(
        revisionedCodec().deserialize({ ...LEGACY_PAYLOAD, "@@rev": stamp })
      ).toBeNull();
    }
  });

  it("restores as no-saved-view when a migration throws, rather than into a render", () => {
    const throwing = revisionedCodec(() => {
      throw new Error("bad stored shape");
    });

    expect(throwing.deserialize(LEGACY_PAYLOAD)).toBeNull();
  });

  it("leaves the caller's payload untouched when a migration rewrites it and then throws", () => {
    const payload = { dateRange: "7d", page: 3 };
    const throwing = revisionedCodec((migrating) => {
      migrating.dateRange = "last7Days";
      throw new Error("bad stored shape");
    });

    expect(throwing.deserialize(payload)).toBeNull();
    expect(payload).toEqual({ dateRange: "7d", page: 3 });
  });

  it("writes no stamp at the legacy revision, as the link carrier elides it", () => {
    const atLegacy = createViewStateCodec<RevisionedViewState>(
      REVISIONED_AXES,
      { current: LEGACY_VIEW_STATE_REVISION, migrate: (payload) => payload }
    );

    expect(
      Object.hasOwn(atLegacy.serialize({ dateRange: "all", page: 1 }), "@@rev")
    ).toBe(false);
  });

  it("never hands the stamp back in the restored state, at this build's revision or above it", () => {
    for (const stamp of [CURRENT_REVISION, 5]) {
      const restored = revisionedCodec().deserialize({
        "@@rev": stamp,
        dateRange: "last7Days",
        page: 1,
      });

      expect(Object.hasOwn(restored as object, "@@rev")).toBe(false);
    }
  });

  it("omits an absent optional axis from the versioned envelope rather than writing null", () => {
    const serialized = revisionedCodec().serialize({
      dateRange: "last7Days",
      page: 1,
      search: undefined,
    });

    expect(Object.hasOwn(serialized, "search")).toBe(false);
    expect(serialized["@@rev"]).toBe(CURRENT_REVISION);
  });

  it("writes no stamp from a build that does not version, even over a stamped view", () => {
    const restored = unversionedCodec.deserialize({
      "@@rev": CURRENT_REVISION,
      dateRange: "all",
      page: 1,
    });
    const reserialized = unversionedCodec.serialize(
      restored as RevisionedViewState
    );

    expect(Object.hasOwn(reserialized, "@@rev")).toBe(false);
    expect(revisionedCodec().deserialize(reserialized)).toEqual({
      dateRange: "all",
      page: 1,
    });
    expect(migrateCalls).toEqual([{ from: 0 }]);
  });
});
