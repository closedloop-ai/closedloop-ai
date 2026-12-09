import { describe, expect, it } from "vitest";
import type {
  ListFieldCapability,
  ListQueryCapability,
} from "../list-query-capability.ts";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFieldSpec,
  type ListFilterClause,
  ListFilterOperator,
  ListQueryRefusal,
  type ListQueryRefused,
  ListSortDirection,
  type ListSortRule,
} from "../list-query-expression.ts";
import {
  type ListQueryLoweredValues,
  type ListQueryLoweringList,
  type ListQueryLoweringTarget,
  lowerListQueryExpression,
} from "../list-query-lowering.ts";

const Field = {
  Plain: "plain",
  Token: "token",
  Scalar: "scalar",
  Range: "range",
  KeepRange: "keepRange",
  NoSet: "noSet",
  Unaccepted: "unaccepted",
  Ghost: "ghost",
  Missing: "missing",
} as const;

const EMPTY_TOKEN = "none";
const NON_EMPTY = ["a", "b"] as const;

const ALL_OPERATORS = Object.values(ListFilterOperator);
const SERVE_ALL: ListFieldCapability = {
  operators: ALL_OPERATORS,
  sortable: true,
  includeEmpty: {
    [ListFilterOperator.IsAnyOf]: [true, false],
    [ListFilterOperator.IsBetween]: [true, false],
  },
};

const CAPABILITY: ListQueryCapability = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  fields: Object.fromEntries(
    Object.values(Field).map((field) => [field, SERVE_ALL])
  ),
  maxClauses: 20,
  maxValuesPerClause: 20,
  maxSortRules: 5,
};

function setSpec(
  param: string,
  extra: { emptyToken?: string; nonEmptyValues?: readonly string[] } = {}
): ListFieldSpec<string> {
  return {
    anyOf: { param, aliases: [], includeEmptyByDefault: false, ...extra },
    between: null,
    sortRank: null,
  };
}

function rangeSpec(
  minParam: string,
  maxParam: string,
  includeEmptyByDefault: boolean
): ListFieldSpec<string> {
  return {
    anyOf: null,
    between: { minParam, maxParam, includeEmptyByDefault },
    sortRank: null,
  };
}

const FIELDS: Record<string, ListFieldSpec<string>> = {
  [Field.Plain]: setSpec("plains"),
  [Field.Token]: setSpec("tokens", {
    emptyToken: EMPTY_TOKEN,
    nonEmptyValues: NON_EMPTY,
  }),
  [Field.Scalar]: setSpec("scalar", { emptyToken: EMPTY_TOKEN }),
  [Field.Range]: rangeSpec("rangeMin", "rangeMax", false),
  [Field.KeepRange]: rangeSpec("keepMin", "keepMax", true),
  [Field.NoSet]: { anyOf: null, between: null, sortRank: null },
  [Field.Unaccepted]: {
    anyOf: { param: "nope", aliases: [], includeEmptyByDefault: false },
    between: null,
    sortRank: null,
  },
};
Reflect.set(FIELDS, Field.Ghost, undefined);

const TARGET: ListQueryLoweringTarget = {
  acceptedParams: new Set([
    "plains",
    "tokens",
    "scalar",
    "rangeMin",
    "rangeMax",
    "keepMin",
    "keepMax",
  ]),
  repeatableParams: new Set(["plains", "tokens"]),
};

const SORT_PARAM = "sortedBy";
const SORT_REFUSAL: ListQueryRefused = {
  code: ListQueryRefusal.UnsupportedField,
  details: { field: "refusedSort" },
};

const seenSorts: (readonly ListSortRule[])[] = [];

const LIST: ListQueryLoweringList<string> = {
  fields: FIELDS,
  writeBound: (bound) => `bound:${bound}`,
  writeSorts: (sorts, _target, params) => {
    seenSorts.push(sorts);
    const [lead] = sorts;
    if (lead?.field === Field.Range) {
      return SORT_REFUSAL;
    }
    if (lead) {
      params[SORT_PARAM] = `${lead.field}:${lead.direction}`;
    }
    return null;
  },
};

function lower(filters: ListFilterClause[], sorts?: ListSortRule[]) {
  return lowerListQueryExpression(
    {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters,
      ...(sorts ? { sorts } : {}),
    },
    CAPABILITY,
    TARGET,
    LIST
  );
}

function ok(params: ListQueryLoweredValues) {
  return { ok: true, params };
}

function refused(code: ListQueryRefusal, field: string, operator?: string) {
  return {
    ok: false,
    refused: { code, details: operator ? { field, operator } : { field } },
  };
}

const anyOf = (
  field: string,
  values: (string | number)[],
  includeEmpty?: boolean
): ListFilterClause => ({
  field,
  operator: ListFilterOperator.IsAnyOf,
  values,
  ...(includeEmpty === undefined ? {} : { includeEmpty }),
});

describe("lowerListQueryExpression: expression level", () => {
  it("returns the capability refusal before lowering", () => {
    expect(lower([anyOf("unknownToCapability", ["x"])])).toEqual(
      refused(ListQueryRefusal.UnsupportedField, "unknownToCapability")
    );
  });

  it("lowers an empty expression and hands writeSorts an empty list", () => {
    seenSorts.length = 0;
    expect(
      lowerListQueryExpression(
        { version: LIST_QUERY_EXPRESSION_VERSION },
        CAPABILITY,
        TARGET,
        LIST
      )
    ).toEqual(ok({}));
    expect(seenSorts).toEqual([[]]);
  });

  it("refuses a repeated field as Malformed", () => {
    expect(
      lower([anyOf(Field.Plain, ["x"]), anyOf(Field.Plain, ["y"])])
    ).toEqual(refused(ListQueryRefusal.Malformed, Field.Plain));
  });

  it("stops at the first clause refusal", () => {
    expect(
      lower([anyOf(Field.Missing, ["x"]), anyOf(Field.Plain, ["y"])])
    ).toEqual(refused(ListQueryRefusal.UnsupportedField, Field.Missing));
  });

  it("writes sorts after filters and returns their refusal", () => {
    expect(
      lower(
        [anyOf(Field.Plain, ["x"])],
        [{ field: Field.Plain, direction: ListSortDirection.Asc }]
      )
    ).toEqual(ok({ plains: ["x"], [SORT_PARAM]: `${Field.Plain}:asc` }));
    expect(
      lower([], [{ field: Field.Range, direction: ListSortDirection.Desc }])
    ).toEqual({ ok: false, refused: SORT_REFUSAL });
  });
});

describe("lowerClause: field lookup", () => {
  it("refuses a field whose registry entry is undefined", () => {
    expect(lower([anyOf(Field.Ghost, ["x"])])).toEqual(
      refused(ListQueryRefusal.UnsupportedField, Field.Ghost)
    );
  });
});

describe("isAnyOf", () => {
  it("writes stringified values when includeEmpty is absent", () => {
    expect(lower([anyOf(Field.Plain, ["x", 3])])).toEqual(
      ok({ plains: ["x", "3"] })
    );
  });

  it("refuses includeEmpty=true with no empty token, under isEmpty", () => {
    expect(lower([anyOf(Field.Plain, ["x"], true)])).toEqual(
      refused(
        ListQueryRefusal.UnsupportedOperator,
        Field.Plain,
        ListFilterOperator.IsEmpty
      )
    );
  });

  it("writes the plain set for includeEmpty=false with no empty token", () => {
    expect(lower([anyOf(Field.Plain, ["x"], false)])).toEqual(
      ok({ plains: ["x"] })
    );
  });

  it("appends the empty token for includeEmpty=true", () => {
    expect(lower([anyOf(Field.Token, ["a"], true)])).toEqual(
      ok({ tokens: ["a", EMPTY_TOKEN] })
    );
  });

  it("does not repeat an empty token the values already name", () => {
    expect(lower([anyOf(Field.Token, [EMPTY_TOKEN, "a"], true)])).toEqual(
      ok({ tokens: [EMPTY_TOKEN, "a"] })
    );
  });

  it("refuses naming the empty token with includeEmpty=false", () => {
    expect(lower([anyOf(Field.Token, [EMPTY_TOKEN], false)])).toEqual(
      refused(
        ListQueryRefusal.Malformed,
        Field.Token,
        ListFilterOperator.IsAnyOf
      )
    );
  });

  it("writes the values for includeEmpty=false without the token", () => {
    expect(lower([anyOf(Field.Token, ["a"], false)])).toEqual(
      ok({ tokens: ["a"] })
    );
  });

  it("refuses isAnyOf on a field with no set lowering", () => {
    expect(lower([anyOf(Field.NoSet, ["x"])])).toEqual(
      refused(
        ListQueryRefusal.UnsupportedOperator,
        Field.NoSet,
        ListFilterOperator.IsAnyOf
      )
    );
  });
});

describe("writeSet", () => {
  it("refuses a set param the target does not accept", () => {
    expect(lower([anyOf(Field.Unaccepted, ["x"])])).toEqual(
      refused(ListQueryRefusal.UnsupportedField, Field.Unaccepted)
    );
  });

  it("writes one value to a scalar param as a string", () => {
    expect(lower([anyOf(Field.Scalar, ["x"])])).toEqual(ok({ scalar: "x" }));
  });

  it("refuses two values on a scalar param", () => {
    expect(lower([anyOf(Field.Scalar, ["x", "y"])])).toEqual(
      refused(
        ListQueryRefusal.TooManyValues,
        Field.Scalar,
        ListFilterOperator.IsAnyOf
      )
    );
  });

  it("refuses zero values on a scalar param as TooManyValues", () => {
    expect(lower([anyOf(Field.Scalar, [])])).toEqual(
      refused(
        ListQueryRefusal.TooManyValues,
        Field.Scalar,
        ListFilterOperator.IsAnyOf
      )
    );
  });
});

describe("isEmpty / isNotEmpty", () => {
  const emptiness = (
    field: string,
    operator:
      | typeof ListFilterOperator.IsEmpty
      | typeof ListFilterOperator.IsNotEmpty
  ): ListFilterClause => ({ field, operator });

  it("lowers isEmpty to the empty token", () => {
    expect(lower([emptiness(Field.Token, ListFilterOperator.IsEmpty)])).toEqual(
      ok({ tokens: [EMPTY_TOKEN] })
    );
  });

  it("refuses isEmpty with no empty token", () => {
    expect(lower([emptiness(Field.Plain, ListFilterOperator.IsEmpty)])).toEqual(
      refused(
        ListQueryRefusal.UnsupportedOperator,
        Field.Plain,
        ListFilterOperator.IsEmpty
      )
    );
  });

  it("refuses isEmpty with no set lowering", () => {
    expect(lower([emptiness(Field.NoSet, ListFilterOperator.IsEmpty)])).toEqual(
      refused(
        ListQueryRefusal.UnsupportedOperator,
        Field.NoSet,
        ListFilterOperator.IsEmpty
      )
    );
  });

  it("lowers isNotEmpty to the closed non-empty set, copied", () => {
    const result = lower([
      emptiness(Field.Token, ListFilterOperator.IsNotEmpty),
    ]);
    expect(result).toEqual(ok({ tokens: [...NON_EMPTY] }));
    expect(result.ok && result.params.tokens).not.toBe(NON_EMPTY);
  });

  it("refuses isNotEmpty with no closed non-empty set", () => {
    expect(
      lower([emptiness(Field.Plain, ListFilterOperator.IsNotEmpty)])
    ).toEqual(
      refused(
        ListQueryRefusal.UnsupportedOperator,
        Field.Plain,
        ListFilterOperator.IsNotEmpty
      )
    );
    expect(
      lower([emptiness(Field.NoSet, ListFilterOperator.IsNotEmpty)])
    ).toEqual(
      refused(
        ListQueryRefusal.UnsupportedOperator,
        Field.NoSet,
        ListFilterOperator.IsNotEmpty
      )
    );
  });
});

describe("isBetween", () => {
  const between = (
    field: string,
    bounds: { min?: string | number; max?: string | number },
    includeEmpty?: boolean
  ): ListFilterClause => ({
    field,
    operator: ListFilterOperator.IsBetween,
    ...bounds,
    ...(includeEmpty === undefined ? {} : { includeEmpty }),
  });

  it("refuses isBetween with no range lowering", () => {
    expect(lower([between(Field.Plain, { min: 1 })])).toEqual(
      refused(
        ListQueryRefusal.UnsupportedOperator,
        Field.Plain,
        ListFilterOperator.IsBetween
      )
    );
  });

  it("writes both bounds through writeBound", () => {
    expect(lower([between(Field.Range, { min: 1, max: "z" })])).toEqual(
      ok({ rangeMin: "bound:1", rangeMax: "bound:z" })
    );
    expect(lower([between(Field.Range, { min: 1 })])).toEqual(
      ok({ rangeMin: "bound:1" })
    );
    expect(lower([between(Field.Range, { max: 2 })])).toEqual(
      ok({ rangeMax: "bound:2" })
    );
  });

  it("refuses a boundless window as Malformed", () => {
    expect(lower([between(Field.Range, {})])).toEqual(
      refused(
        ListQueryRefusal.Malformed,
        Field.Range,
        ListFilterOperator.IsBetween
      )
    );
  });

  it("serves an includeEmpty equal to the registry default", () => {
    expect(lower([between(Field.Range, { min: 1 }, false)])).toEqual(
      ok({ rangeMin: "bound:1" })
    );
    expect(lower([between(Field.KeepRange, { min: 1 }, true)])).toEqual(
      ok({ keepMin: "bound:1" })
    );
  });

  it("refuses includeEmpty=true on a dropping range under isEmpty", () => {
    expect(lower([between(Field.Range, { min: 1 }, true)])).toEqual(
      refused(
        ListQueryRefusal.UnsupportedOperator,
        Field.Range,
        ListFilterOperator.IsEmpty
      )
    );
  });

  it("refuses includeEmpty=false on a keeping range under isNotEmpty", () => {
    expect(lower([between(Field.KeepRange, { min: 1 }, false)])).toEqual(
      refused(
        ListQueryRefusal.UnsupportedOperator,
        Field.KeepRange,
        ListFilterOperator.IsNotEmpty
      )
    );
  });

  it("refuses when only one of the two range params is accepted", () => {
    const half: ListQueryLoweringTarget = {
      acceptedParams: new Set(["rangeMin"]),
      repeatableParams: new Set(),
    };
    expect(
      lowerListQueryExpression(
        {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [between(Field.Range, { min: 1 })],
        },
        CAPABILITY,
        half,
        LIST
      )
    ).toEqual(refused(ListQueryRefusal.UnsupportedField, Field.Range));
  });
});

describe("own-property field lookup", () => {
  it("refuses __proto__ as an unsupported field, not an inherited spec", () => {
    const fields: Record<string, ListFieldCapability> = {};
    Object.defineProperty(fields, "__proto__", {
      value: SERVE_ALL,
      enumerable: true,
    });
    const result = lowerListQueryExpression(
      {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [anyOf("__proto__", ["x"])],
      },
      { ...CAPABILITY, fields },
      TARGET,
      LIST
    );
    expect(result).toEqual(
      refused(ListQueryRefusal.UnsupportedField, "__proto__")
    );
  });
});
