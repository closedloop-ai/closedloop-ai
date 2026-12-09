import { describe, expect, it } from "vitest";
import type { ListQueryCapability } from "../list-query-capability.ts";
import {
  LIST_QUERY_EXPRESSION_MAX_LENGTH,
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  type ListFieldSpec,
  ListFilterOperator,
  ListNonFieldParamReason,
  ListSortDirection,
  type ListSortRule,
  serializeListQueryExpression,
} from "../list-query-expression.ts";
import {
  buildListQueryFromLegacyParams,
  buildListQueryStructuredRequest,
  buildListQueryUrlParams,
  isListQueryAxisParam,
  type ListQueryLegacyVocabulary,
  listQueryCompanionParams,
  listQueryFieldByLegacyParam,
} from "../list-query-legacy-params.ts";

const Field = { Tag: "tag", Size: "size", Stamp: "stamp" } as const;
type Field = (typeof Field)[keyof typeof Field];
const FIELD_IDS: Field[] = Object.values(Field);

const FIELDS: Record<Field, ListFieldSpec<string>> = {
  [Field.Tag]: {
    anyOf: {
      param: "tags",
      aliases: ["tag"],
      includeEmptyByDefault: false,
    },
    between: null,
    sortRank: null,
  },
  [Field.Size]: {
    anyOf: null,
    between: {
      minParam: "sizeMin",
      maxParam: "sizeMax",
      includeEmptyByDefault: false,
    },
    sortRank: null,
  },
  [Field.Stamp]: {
    anyOf: {
      param: "stamps",
      aliases: ["stampAlias"],
      includeEmptyByDefault: false,
    },
    between: { minParam: "from", maxParam: "to", includeEmptyByDefault: false },
    sortRank: null,
  },
};

const NON_FIELD = {
  limit: ListNonFieldParamReason.Paging,
  teamId: ListNonFieldParamReason.Scope,
  q: ListNonFieldParamReason.Search,
  sortBy: ListNonFieldParamReason.LegacySort,
  floor: ListNonFieldParamReason.Unmodeled,
};

const VOCAB: ListQueryLegacyVocabulary<Field> = {
  fields: FIELDS,
  fieldByLegacyParam: listQueryFieldByLegacyParam(FIELD_IDS, FIELDS, {
    legacyTag: Field.Tag,
  }),
  nonFieldParams: NON_FIELD,
  companionParams: listQueryCompanionParams(NON_FIELD),
};

const CAPABILITY: ListQueryCapability = {
  version: LIST_QUERY_EXPRESSION_VERSION,
  fields: {
    [Field.Tag]: {
      operators: [ListFilterOperator.IsAnyOf],
      sortable: true,
      maxValues: 3,
    },
    [Field.Size]: {
      operators: [ListFilterOperator.IsBetween],
      sortable: false,
    },
    [Field.Stamp]: {
      operators: [ListFilterOperator.IsAnyOf, ListFilterOperator.IsBetween],
      sortable: false,
    },
  },
  maxClauses: 5,
  maxValuesPerClause: 5000,
  maxSortRules: 2,
};

const TAG_SORT: ListSortRule[] = [
  { field: Field.Tag, direction: ListSortDirection.Desc },
];

function build(
  params: Record<string, unknown>,
  sorts: ListSortRule[] | null = []
) {
  return buildListQueryFromLegacyParams(VOCAB, CAPABILITY, { params, sorts });
}

describe("listQueryFieldByLegacyParam", () => {
  it("maps every lowering param and alias, plus extra aliases", () => {
    expect([...VOCAB.fieldByLegacyParam]).toEqual([
      ["tags", Field.Tag],
      ["tag", Field.Tag],
      ["sizeMin", Field.Size],
      ["sizeMax", Field.Size],
      ["stamps", Field.Stamp],
      ["stampAlias", Field.Stamp],
      ["from", Field.Stamp],
      ["to", Field.Stamp],
      ["legacyTag", Field.Tag],
    ]);
  });

  it("defaults extraAliases to none", () => {
    expect(listQueryFieldByLegacyParam([Field.Size], FIELDS).size).toBe(2);
  });
});

describe("listQueryCompanionParams", () => {
  it("keeps only paging, scope and search params", () => {
    expect([...VOCAB.companionParams]).toEqual(["limit", "teamId", "q"]);
  });
});

describe("isListQueryAxisParam", () => {
  it("is true for a field param and a non-companion non-field param", () => {
    expect(isListQueryAxisParam("tag", VOCAB)).toBe(true);
    expect(isListQueryAxisParam("sortBy", VOCAB)).toBe(true);
    expect(isListQueryAxisParam("floor", VOCAB)).toBe(true);
  });

  it("is false for a companion, an unknown param and __proto__", () => {
    expect(isListQueryAxisParam("limit", VOCAB)).toBe(false);
    expect(isListQueryAxisParam("countOnly", VOCAB)).toBe(false);
    expect(isListQueryAxisParam("__proto__", VOCAB)).toBe(false);
  });
});

describe("buildListQueryFromLegacyParams", () => {
  it("returns null when the legacy sort cannot be stated", () => {
    expect(build({ tags: ["a"] }, null)).toBeNull();
  });

  it("returns null with nothing to say", () => {
    expect(build({ limit: 5, tags: [], sortBy: "x" })).toBeNull();
  });

  it("builds a sort-only expression and keeps companions and hints", () => {
    expect(
      build({ limit: 5, countOnly: "", sortBy: "tag", floor: null }, TAG_SORT)
    ).toEqual({
      expression: { version: LIST_QUERY_EXPRESSION_VERSION, sorts: TAG_SORT },
      companions: { limit: 5, countOnly: "" },
    });
  });

  it("returns null when an unmodeled axis param is present", () => {
    expect(build({ tags: ["a"], floor: 3 })).toBeNull();
  });

  it("builds an isAnyOf clause, skipping null entries", () => {
    expect(
      build({ tags: ["a", null, 2, undefined], stamps: undefined })
    ).toEqual({
      expression: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: Field.Tag,
            operator: ListFilterOperator.IsAnyOf,
            values: ["a", 2],
          },
        ],
      },
      companions: {},
    });
  });

  it("reads a scalar set param as one value", () => {
    expect(build({ tags: "a" })?.expression.filters).toEqual([
      { field: Field.Tag, operator: ListFilterOperator.IsAnyOf, values: ["a"] },
    ]);
  });

  it("returns null for a set param holding only null entries", () => {
    expect(build({ tags: [null] })).toBeNull();
  });

  it("returns null for a set value that is not one operand", () => {
    expect(build({ tags: [""] })).toBeNull();
    expect(build({ tags: [Number.NaN] })).toBeNull();
    expect(build({ tags: [{ a: 1 }] })).toBeNull();
  });

  it("returns null for a set param beside its alias", () => {
    expect(build({ tags: ["a"], tag: "b" })).toBeNull();
  });

  it("returns null for an alias alone on a field with no range", () => {
    expect(build({ tag: "b" })).toBeNull();
    expect(build({ legacyTag: "b" })).toBeNull();
  });

  it("returns null for a set and a range of one field at once", () => {
    expect(build({ stamps: ["a"], from: 1 })).toBeNull();
  });

  it("returns null for a set alias beside a range bound", () => {
    expect(build({ stampAlias: "a", from: 1 })).toBeNull();
  });

  it("builds a range clause from either or both bounds", () => {
    expect(build({ sizeMin: 1, sizeMax: 4 })?.expression.filters).toEqual([
      {
        field: Field.Size,
        operator: ListFilterOperator.IsBetween,
        min: 1,
        max: 4,
      },
    ]);
    expect(build({ sizeMax: 4 })?.expression.filters).toEqual([
      { field: Field.Size, operator: ListFilterOperator.IsBetween, max: 4 },
    ]);
    expect(build({ sizeMin: 3, sizeMax: 3 })?.expression.filters).toEqual([
      {
        field: Field.Size,
        operator: ListFilterOperator.IsBetween,
        min: 3,
        max: 3,
      },
    ]);
  });

  it("keeps a zoned timestamp bound and refuses a zone-less one", () => {
    expect(
      build({ from: "2026-01-01T00:00:00.000Z" })?.expression.filters
    ).toEqual([
      {
        field: Field.Stamp,
        operator: ListFilterOperator.IsBetween,
        min: "2026-01-01T00:00:00.000Z",
      },
    ]);
    expect(build({ from: "2026-01-01T00:00:00" })).toBeNull();
  });

  it("returns null for an inverted numeric window", () => {
    expect(build({ sizeMin: 5, sizeMax: 4 })).toBeNull();
  });

  it("returns null for bounds of mixed types", () => {
    expect(build({ sizeMin: 1, sizeMax: "4" })).toBeNull();
  });

  it("returns null for a bound that is not one operand", () => {
    expect(build({ sizeMin: "" })).toBeNull();
    expect(build({ sizeMin: true })).toBeNull();
  });

  it("returns null when the capability refuses the expression", () => {
    expect(build({ tags: ["a", "b", "c", "d"] })).toBeNull();
    expect(
      build({}, [{ field: Field.Size, direction: ListSortDirection.Asc }])
    ).toBeNull();
  });
});

describe("buildListQueryUrlParams", () => {
  it("returns null when there is no expression", () => {
    expect(
      buildListQueryUrlParams(VOCAB, CAPABILITY, { params: {}, sorts: [] })
    ).toBeNull();
  });

  it("returns companions plus the serialized expression", () => {
    const result = buildListQueryUrlParams(VOCAB, CAPABILITY, {
      params: { limit: 5, tags: ["a"] },
      sorts: [],
    });
    expect(result).toEqual({
      limit: 5,
      [LIST_QUERY_EXPRESSION_PARAM]: serializeListQueryExpression({
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: Field.Tag,
            operator: ListFilterOperator.IsAnyOf,
            values: ["a"],
          },
        ],
      }),
    });
  });

  it("returns null when the serialization is longer than a parser reads", () => {
    const longValue = "v".repeat(LIST_QUERY_EXPRESSION_MAX_LENGTH);
    expect(
      buildListQueryUrlParams(VOCAB, CAPABILITY, {
        params: { stamps: [longValue] },
        sorts: [],
      })
    ).toBeNull();
  });
});

describe("buildListQueryStructuredRequest", () => {
  it("returns null when there is no expression", () => {
    expect(
      buildListQueryStructuredRequest(VOCAB, CAPABILITY, { limit: 5 }, [])
    ).toBeNull();
    expect(
      buildListQueryStructuredRequest(VOCAB, CAPABILITY, { tags: ["a"] }, null)
    ).toBeNull();
  });

  it("replaces field and sort params with listQuery, keeping companions", () => {
    expect(
      buildListQueryStructuredRequest(
        VOCAB,
        CAPABILITY,
        { limit: 5, tags: ["a"], sortBy: "tag", hint: true },
        TAG_SORT
      )
    ).toEqual({
      limit: 5,
      hint: true,
      listQuery: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: Field.Tag,
            operator: ListFilterOperator.IsAnyOf,
            values: ["a"],
          },
        ],
        sorts: TAG_SORT,
      },
    });
  });
});

describe("buildListQueryFromLegacyParams: boundary cases", () => {
  it("skips empty-list axis and field params beside a real clause", () => {
    expect(build({ tags: ["a"], floor: [], stamps: [] })).toEqual({
      expression: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: Field.Tag,
            operator: ListFilterOperator.IsAnyOf,
            values: ["a"],
          },
        ],
      },
      companions: {},
    });
  });

  it("refuses an infinite set value", () => {
    expect(build({ tags: [Number.POSITIVE_INFINITY] })).toBeNull();
  });

  it("refuses a window whose second bound is not an operand", () => {
    expect(build({ sizeMin: "a", sizeMax: "" })).toBeNull();
  });

  it("does not order-check string bounds", () => {
    expect(build({ sizeMin: "b", sizeMax: "a" })?.expression.filters).toEqual([
      {
        field: Field.Size,
        operator: ListFilterOperator.IsBetween,
        min: "b",
        max: "a",
      },
    ]);
  });

  it("accepts a serialization exactly at the parser's ceiling", () => {
    const sized = (value: string) =>
      serializeListQueryExpression({
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          {
            field: Field.Stamp,
            operator: ListFilterOperator.IsAnyOf,
            values: [value],
          },
        ],
      }).length;
    const fill = "v".repeat(LIST_QUERY_EXPRESSION_MAX_LENGTH - sized(""));
    expect(sized(fill)).toBe(LIST_QUERY_EXPRESSION_MAX_LENGTH);
    const request = (value: string) =>
      buildListQueryUrlParams(VOCAB, CAPABILITY, {
        params: { stamps: [value] },
        sorts: [],
      });
    expect(request(fill)).not.toBeNull();
    expect(request(`${fill}v`)).toBeNull();
  });
});
