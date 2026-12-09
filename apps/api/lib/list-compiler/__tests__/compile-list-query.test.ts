import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  ListQueryRefusal,
  ListSortDirection,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import { Prisma } from "@repo/database";
import { describe, expect, it } from "vitest";
import {
  anyOf,
  FIXTURE_DEFINITION,
  FixtureField,
  flat,
} from "@/__tests__/support/lib/list-compiler/list-compiler.test-fixtures";
import {
  type CompiledListQuery,
  compileListQuery,
  type ListCompileRequest,
} from "../compile-list-query";

const { Asc, Desc } = ListSortDirection;
const LIMIT = 3;

const AFTER_ID = "0190a000-0000-7000-8000-000000000001";
const AFTER_CREATED = "2026-10-01T00:00:00.000Z";
const FLAG_PATTERN_F0 = /i\.color AS f0, (.*?) AS in0/;
const FLAG_PATTERN_F1 = /i\.size AS f1, (.*?) AS in1/;
const ORDER_BY_PATTERN = /ORDER BY (.*) LIMIT/;

function compile(request: Partial<ListCompileRequest>): CompiledListQuery {
  const result = compileListQuery(FIXTURE_DEFINITION, {
    expression: { version: LIST_QUERY_EXPRESSION_VERSION },
    limit: LIMIT,
    ...request,
  });
  if (!result.ok) {
    throw new Error(`refused: ${result.refused.code}`);
  }
  return result.compiled;
}

function sorted(...sorts: ListSortRule[]): Partial<ListCompileRequest> {
  return { expression: { version: LIST_QUERY_EXPRESSION_VERSION, sorts } };
}

function orderBy(compiled: CompiledListQuery): string {
  return ORDER_BY_PATTERN.exec(flat(compiled.pageSql()))?.[1] ?? "";
}

describe("compileListQuery ORDER BY", () => {
  it("parks a nullable key's empty values last whichever way it runs", () => {
    const slug = 'normalize(i.slug, NFC) COLLATE "en-u-kn"';
    expect(
      orderBy(compile(sorted({ field: FixtureField.Slug, direction: Asc })))
    ).toBe(`(${slug} IS NULL) ASC, ${slug} ASC, i.id DESC`);
    expect(
      orderBy(compile(sorted({ field: FixtureField.Slug, direction: Desc })))
    ).toBe(`(${slug} IS NULL) ASC, ${slug} DESC, i.id DESC`);
  });

  it("keeps each rule's own direction and always ends in the tiebreak", () => {
    expect(
      orderBy(
        compile(
          sorted(
            { field: FixtureField.Rank, direction: Asc },
            { field: FixtureField.Created, direction: Desc }
          )
        )
      )
    ).toBe("i.rank ASC, i.created_at DESC, i.id DESC");
  });

  it("orders by the list default when the request names no sort", () => {
    expect(orderBy(compile({}))).toBe("i.created_at DESC, i.id DESC");
  });

  it("collates each text key under its own ordering class", () => {
    expect(
      orderBy(compile(sorted({ field: FixtureField.Name, direction: Asc })))
    ).toBe('normalize(i.name, NFC) COLLATE "und-x-icu" ASC, i.id DESC');
    expect(
      orderBy(compile(sorted({ field: FixtureField.Code, direction: Asc })))
    ).toBe('normalize(i.code, NFC) COLLATE "C" ASC, i.id DESC');
  });

  it("fetches one row past the limit to learn whether more exist", () => {
    expect(compile({}).pageSql().values.at(-1)).toBe(LIMIT + 1);
  });
});

describe("compileListQuery keyset predicate", () => {
  it("uses a row-value comparison when every key runs one way and none is nullable", () => {
    const sql = flat(compile({}).pageSql([AFTER_CREATED, AFTER_ID]));
    expect(sql).toContain(
      "AND (i.created_at,i.id) < ($2::timestamp(3),$3::uuid)"
    );
  });

  it("expands to an OR-chain when directions are mixed", () => {
    const sql = flat(
      compile(sorted({ field: FixtureField.Rank, direction: Asc })).pageSql([
        4,
        AFTER_ID,
      ])
    );
    expect(sql).toContain(
      "AND ((i.rank > $2::int) OR (i.rank = $3::int AND i.id < $4::uuid))"
    );
  });

  it("follows a non-empty cursor with the empty rows, and an empty cursor with later empty rows only", () => {
    const slug = 'normalize(i.slug, NFC) COLLATE "en-u-kn"';
    const request = sorted({ field: FixtureField.Slug, direction: Asc });
    expect(flat(compile(request).pageSql(["ISS-9", AFTER_ID]))).toContain(
      `AND ((${slug} IS NULL) OR (${slug} IS NOT NULL AND ${slug} > $2::text) OR (${slug} IS NOT NULL AND ${slug} = $3::text AND i.id < $4::uuid))`
    );
    expect(flat(compile(request).pageSql([null, AFTER_ID]))).toContain(
      `AND ((${slug} IS NULL AND i.id < $2::uuid))`
    );
  });

  it("compares a text key under the ORDER BY's collation", () => {
    const sql = flat(
      compile(sorted({ field: FixtureField.Name, direction: Desc })).pageSql([
        "m",
        AFTER_ID,
      ])
    );
    expect(sql).toContain(
      'AND (normalize(i.name, NFC) COLLATE "und-x-icu",i.id) < ($2::text,$3::uuid)'
    );
  });
});

describe("compileListQuery facets", () => {
  it("puts tags and multiple wide value fields in separate unnest statements", () => {
    const result = compileListQuery(
      {
        ...FIXTURE_DEFINITION,
        fields: {
          ...FIXTURE_DEFINITION.fields,
          tags: { facet: { valueSql: Prisma.sql`i.tags`, multiValued: true } },
          multiA: {
            facet: { valueSql: Prisma.sql`i.multi_a`, multiValued: true },
          },
          multiB: {
            facet: { valueSql: Prisma.sql`i.multi_b`, multiValued: true },
          },
        },
      },
      { expression: { version: LIST_QUERY_EXPRESSION_VERSION }, limit: LIMIT }
    );
    if (!result.ok) {
      throw new Error(`refused: ${result.refused.code}`);
    }
    const statements = result.compiled.facetStatements;
    expect(statements).toHaveLength(4);
    expect(flat(statements[0]?.sql ?? Prisma.empty)).not.toContain("unnest(");
    for (const statement of statements.slice(1)) {
      expect(
        flat(statement.sql).match(/LEFT JOIN LATERAL unnest\(/g)
      ).toHaveLength(1);
    }
  });
  it("counts unnested arrays by distinct row, and scalar or paired values by row", () => {
    const result = compileListQuery(
      {
        ...FIXTURE_DEFINITION,
        fields: {
          ...FIXTURE_DEFINITION.fields,
          tags: { facet: { valueSql: Prisma.sql`i.tags`, multiValued: true } },
          projects: {
            facet: {
              pairsSql: Prisma.sql`SELECT ip.item_id AS row_id, ip.project AS v FROM item_projects ip`,
              multiValued: true,
            },
          },
        },
      },
      { expression: { version: LIST_QUERY_EXPRESSION_VERSION }, limit: LIMIT }
    );
    if (!result.ok) {
      throw new Error(`refused: ${result.refused.code}`);
    }
    const [scalar, tags, projects] = result.compiled.facetStatements.map(
      (statement) => flat(statement.sql)
    );

    expect(scalar).toContain("WITH s AS MATERIALIZED (");
    expect(scalar).toContain("(count(*) FILTER (WHERE s.in0))");
    expect(tags).toContain("(count(DISTINCT s.row_id) FILTER (WHERE s.in0))");
    expect(projects).toContain(
      "LEFT JOIN (SELECT DISTINCT p.row_id, p.v FROM (SELECT ip.item_id AS row_id, ip.project AS v FROM item_projects ip) p) AS fx0 ON fx0.row_id = i.id"
    );
    expect(projects).toContain("(count(*) FILTER (WHERE s.in0))");
  });

  it("counts each facet under every clause but its own", () => {
    const compiled = compile({
      expression: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [
          anyOf(FixtureField.Color, ["red", "blue"]),
          anyOf(FixtureField.Size, ["s", "m"]),
        ],
      },
    });
    const facetSql = compiled.facetSql;
    if (facetSql === null) {
      throw new Error("the fixture counts facets");
    }
    const sql = flat(facetSql);
    const colorFlag = FLAG_PATTERN_F0.exec(sql)?.[1] ?? "";
    const sizeFlag = FLAG_PATTERN_F1.exec(sql)?.[1] ?? "";
    expect(compiled.facets.map((facet) => facet.field)).toEqual([
      FixtureField.Color,
      FixtureField.Size,
    ]);
    expect(colorFlag).toContain("i.size IN");
    expect(colorFlag).not.toContain("i.color");
    expect(sizeFlag).toContain("i.color IN");
    expect(sizeFlag).not.toContain("i.size");
    expect(sql).toContain("GROUP BY GROUPING SETS ((s.f0), (s.f1))");
  });

  it("counts facets over the matching population beside two-level headers", () => {
    const compiled = compile({
      expression: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [anyOf(FixtureField.Color, ["red"])],
      },
      groupHeadersBy: {
        field: FixtureField.Tier,
        secondary: FixtureField.Color,
      },
    });
    const facetSql = compiled.facetSql;
    if (facetSql === null) {
      throw new Error("the fixture counts facets");
    }
    const groupHeaderSql = compiled.groupHeaderSql;
    if (groupHeaderSql === null) {
      throw new Error("the fixture compiles two-level headers");
    }

    expect(flat(groupHeaderSql)).toContain("AS subkey");
    expect(flat(compiled.pageSql())).toContain("LIMIT");
    expect(flat(facetSql)).not.toContain("LIMIT");
  });

  it("narrows the page and the total by every clause", () => {
    const compiled = compile({
      expression: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        filters: [anyOf(FixtureField.Color, ["red"])],
      },
      search: "lamp",
    });
    const where =
      "WHERE (i.org_id = $1) AND (i.name ILIKE $2) AND (i.color IN ($3))";
    expect(flat(compiled.countSql)).toBe(
      `SELECT count(*)::int AS total FROM items i ${where}`
    );
    expect(flat(compiled.pageSql())).toContain(where);
  });
});

describe("compileListQuery refusals", () => {
  function refusal(request: Partial<ListCompileRequest>) {
    const result = compileListQuery(FIXTURE_DEFINITION, {
      expression: { version: LIST_QUERY_EXPRESSION_VERSION },
      limit: LIMIT,
      ...request,
    });
    return result.ok ? undefined : result.refused;
  }

  it("refuses a filter on a field the list does not have", () => {
    expect(
      refusal({
        expression: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [anyOf("__proto__", ["x"])],
        },
      })
    ).toEqual({
      code: ListQueryRefusal.UnsupportedField,
      details: { field: "__proto__" },
    });
  });

  it("refuses a filter on a field that cannot be filtered", () => {
    expect(
      refusal({
        expression: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [anyOf(FixtureField.Name, ["lamp"])],
        },
      })
    ).toEqual({
      code: ListQueryRefusal.UnsupportedField,
      details: { field: FixtureField.Name },
    });
  });

  it("refuses a sort on a field that cannot be sorted", () => {
    expect(
      refusal(sorted({ field: FixtureField.Color, direction: Asc }))
    ).toEqual({
      code: ListQueryRefusal.UnsupportedField,
      details: { field: FixtureField.Color },
    });
  });

  it("refuses an operator the field does not serve", () => {
    expect(
      refusal({
        expression: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [
            { field: FixtureField.Color, operator: ListFilterOperator.IsEmpty },
          ],
        },
      })
    ).toEqual({
      code: ListQueryRefusal.UnsupportedOperator,
      details: {
        field: FixtureField.Color,
        operator: ListFilterOperator.IsEmpty,
      },
    });
  });

  it("refuses grouping by a field that cannot group", () => {
    expect(refusal({ groupHeadersBy: FixtureField.Size })).toEqual({
      code: ListQueryRefusal.UnsupportedField,
      details: { field: FixtureField.Size },
    });
  });
});

describe("compileListQuery groups", () => {
  it("counts headers with no row projection and pages one group by its key", () => {
    const headers = compile({
      groupHeadersBy: FixtureField.Color,
    }).groupHeaderSql;
    expect(headers && flat(headers)).toBe(
      'SELECT (i.color) COLLATE "C" AS key, count(*)::int AS count FROM items i WHERE (i.org_id = $1) GROUP BY 1 ORDER BY key ASC NULLS LAST'
    );
    expect(
      flat(
        compile({ group: { field: FixtureField.Color, key: null } }).pageSql()
      )
    ).toContain("AND (i.color IS NULL)");
  });

  it("selects a level's label after the count, leaving the grouped columns first (ISS-13034)", () => {
    const labelled = "labelled";
    const result = compileListQuery(
      {
        ...FIXTURE_DEFINITION,
        fields: {
          ...FIXTURE_DEFINITION.fields,
          [labelled]: {
            group: {
              valueSql: Prisma.sql`i.maker_id::text`,
              labelSql: Prisma.sql`i.maker_name`,
            },
          },
        },
      },
      {
        expression: { version: LIST_QUERY_EXPRESSION_VERSION },
        limit: LIMIT,
        groupHeadersBy: { field: labelled, secondary: FixtureField.Color },
      }
    );
    const headers = result.ok ? result.compiled.groupHeaderSql : null;

    expect(headers && flat(headers)).toBe(
      'SELECT (i.maker_id::text) COLLATE "C" AS key, (i.color) COLLATE "C" AS subkey, count(*)::int AS count, min(i.maker_name) AS label FROM items i WHERE (i.org_id = $1) GROUP BY 1, 2 ORDER BY key ASC NULLS LAST, subkey ASC NULLS LAST'
    );
  });
});

describe("compileListQuery two-level groups (ISS-13111)", () => {
  it("counts each (key, subkey) cell in one aggregate, primary rank first", () => {
    const headers = compile({
      groupHeadersBy: {
        field: FixtureField.Tier,
        secondary: FixtureField.Color,
      },
    }).groupHeaderSql;
    expect(headers && flat(headers)).toBe(
      'SELECT (i.tier) COLLATE "C" AS key, (i.color) COLLATE "C" AS subkey, count(*)::int AS count FROM items i WHERE (i.org_id = $1) GROUP BY 1, 2 ORDER BY min(i.tier_rank) ASC NULLS LAST, key ASC NULLS LAST, subkey ASC NULLS LAST'
    );
  });

  it("orders the secondary level by its own rank after the primary key", () => {
    const headers = compile({
      groupHeadersBy: {
        field: FixtureField.Color,
        secondary: FixtureField.Tier,
      },
    }).groupHeaderSql;
    expect(headers && flat(headers)).toContain(
      "ORDER BY key ASC NULLS LAST, min(i.tier_rank) ASC NULLS LAST, subkey ASC NULLS LAST"
    );
  });

  it("keeps the single-level header statement byte-identical", () => {
    const single = compile({ groupHeadersBy: FixtureField.Color });
    const object = compile({ groupHeadersBy: { field: FixtureField.Color } });
    expect(single.groupHeaderSql && flat(single.groupHeaderSql)).toBe(
      object.groupHeaderSql && flat(object.groupHeaderSql)
    );
  });

  it.each([
    ["two keys", "t1", "red", ["(i.tier = $2)", "(i.color = $3)"]],
    ["an empty primary", null, "red", ["(i.tier IS NULL)", "(i.color = $2)"]],
    ["an empty secondary", "t1", null, ["(i.tier = $2)", "(i.color IS NULL)"]],
    ["both empty", null, null, ["(i.tier IS NULL)", "(i.color IS NULL)"]],
  ] as const)("pages one cell's rows by %s", (_name, key, subkey, parts) => {
    const page = flat(
      compile({
        group: {
          field: FixtureField.Tier,
          key,
          secondary: { field: FixtureField.Color, key: subkey },
        },
      }).pageSql()
    );
    for (const part of parts) {
      expect(page).toContain(`AND ${part}`);
    }
  });

  it.each([["a secondary field that cannot group", FixtureField.Size]])(
    "refuses %s",
    (_name, secondary) => {
      const result = compileListQuery(FIXTURE_DEFINITION, {
        expression: { version: LIST_QUERY_EXPRESSION_VERSION },
        limit: LIMIT,
        groupHeadersBy: { field: FixtureField.Color, secondary },
      });
      expect(result).toEqual({
        ok: false,
        refused: {
          code: ListQueryRefusal.UnsupportedField,
          details: { field: secondary },
        },
      });
    }
  );

  it("refuses a secondary cell on a field that cannot group", () => {
    const result = compileListQuery(FIXTURE_DEFINITION, {
      expression: { version: LIST_QUERY_EXPRESSION_VERSION },
      limit: LIMIT,
      group: {
        field: FixtureField.Color,
        key: "red",
        secondary: { field: FixtureField.Size, key: "s" },
      },
    });
    expect(result).toEqual({
      ok: false,
      refused: {
        code: ListQueryRefusal.UnsupportedField,
        details: { field: FixtureField.Size },
      },
    });
  });

  it("refuses two levels that read the same join, which would alias it twice", () => {
    const result = compileListQuery(FIXTURE_DEFINITION, {
      expression: { version: LIST_QUERY_EXPRESSION_VERSION },
      limit: LIMIT,
      groupHeadersBy: {
        field: FixtureField.Maker,
        secondary: FixtureField.Brand,
      },
    });
    expect(result).toEqual({
      ok: false,
      refused: {
        code: ListQueryRefusal.UnsupportedField,
        details: { field: FixtureField.Brand },
      },
    });
  });
});
