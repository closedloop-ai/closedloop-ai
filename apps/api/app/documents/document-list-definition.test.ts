import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  ListQueryRefusal,
  ListSortDirection,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import { describe, expect, it } from "vitest";
import { STACK_RANK_ORDER_BY_SQL } from "@/app/artifacts/artifact-tree-shared";
import {
  compileListQuery,
  type ListCompileRequest,
} from "@/lib/list-compiler/compile-list-query";
import {
  documentListDefinition,
  documentListPopulationSql,
} from "./document-list-definition";

const ORDER_BY_PATTERN = /ORDER BY (.*) LIMIT/;
const WHITESPACE_RUN = /\s+/g;
const ORDER_TERM_PATTERN = /^(.+) (ASC|DESC)( NULLS LAST)?$/;
const DOCUMENT_TIE_BREAK_PATTERN = /a\.created_at DESC, a\.id DESC$/;
const DESCENDING_TEXT_TERM_PATTERN = /COLLATE "[^"]+" DESC/;
const TWO_LEVEL_CELL = {
  field: DocumentListField.StatusRoot,
  key: ARTIFACT_STATUS_ROOT.InProgress,
  secondary: { field: DocumentListField.Owner, key: null },
} satisfies NonNullable<ListCompileRequest["group"]>;

function orderBy(
  sorts: ListSortRule[],
  group?: ListCompileRequest["group"]
): string {
  const definition = documentListDefinition(
    { organizationId: "org-1", viewerUserId: "user-1" },
    new Date("2026-10-26T00:00:00.000Z"),
    {}
  );
  const result = compileListQuery(definition, {
    expression: { version: LIST_QUERY_EXPRESSION_VERSION, sorts },
    limit: 10,
    ...(group === undefined ? {} : { group }),
  });
  if (!result.ok) {
    throw new Error(`refused: ${result.refused.code}`);
  }
  const sql = result.compiled.pageSql().text.replaceAll(WHITESPACE_RUN, " ");
  return ORDER_BY_PATTERN.exec(sql)?.[1] ?? "";
}

describe("documentListDefinition order", () => {
  it("serves today's order when no sort is named: newest first, then id", () => {
    expect(orderBy([])).toBe("a.created_at DESC, a.id DESC");
  });

  it("orders stack rank as STACK_RANK_ORDER_BY_SQL, unranked last", () => {
    expect(
      orderBy([
        {
          field: DocumentListField.StackRank,
          direction: ListSortDirection.Asc,
        },
      ])
    ).toBe(
      `${compilerSpelling(STACK_RANK_ORDER_BY_SQL.text)}, a.created_at DESC, a.id DESC`
    );
  });

  it("breaks a user sort's ties by today's order before the id", () => {
    expect(
      orderBy([
        { field: DocumentListField.Updated, direction: ListSortDirection.Asc },
      ])
    ).toBe("a.updated_at ASC, a.created_at DESC, a.id DESC");
  });

  it.each([DocumentListField.Owner, DocumentListField.Slug])(
    "keeps empty %s values last descending and ends in a deterministic tie-break",
    (field) => {
      const ordered = orderBy(
        [{ field, direction: ListSortDirection.Desc }],
        TWO_LEVEL_CELL
      );

      expect(ordered).toContain("IS NULL) ASC");
      expect(ordered).toMatch(DESCENDING_TEXT_TERM_PATTERN);
      expect(ordered).toMatch(DOCUMENT_TIE_BREAK_PATTERN);
    }
  );
});

describe("ISS-13707 documentListDefinition Project and Tags sorts", () => {
  it.each([DocumentListField.Project, DocumentListField.Tags])(
    "orders %s with empty values last descending and ends in the id tie-break",
    (field) => {
      const ordered = orderBy([{ field, direction: ListSortDirection.Desc }]);

      expect(ordered).toContain("IS NULL) ASC");
      expect(ordered).toMatch(DESCENDING_TEXT_TERM_PATTERN);
      expect(ordered).toMatch(DOCUMENT_TIE_BREAK_PATTERN);
    }
  );

  it("joins the Project sort's project inside the caller's organization", () => {
    const definition = documentListDefinition(
      { organizationId: "org-1", viewerUserId: "user-1" },
      new Date("2026-10-26T00:00:00.000Z"),
      {}
    );
    const result = compileListQuery(definition, {
      expression: {
        version: LIST_QUERY_EXPRESSION_VERSION,
        sorts: [
          {
            field: DocumentListField.Project,
            direction: ListSortDirection.Asc,
          },
        ],
      },
      limit: 10,
    });
    if (!result.ok) {
      throw new Error(`refused: ${result.refused.code}`);
    }
    const sql = result.compiled.pageSql().text.replaceAll(WHITESPACE_RUN, " ");
    expect(sql).toContain(
      "LEFT JOIN projects sort_project ON sort_project.id = a.project_id AND sort_project.organization_id = a.organization_id"
    );
  });
});

describe("documentListDefinition timestamp bounds", () => {
  const compileUpdatedSince = (min: string) =>
    compileListQuery(
      documentListDefinition(
        { organizationId: "org-1", viewerUserId: "user-1" },
        new Date("2026-10-26T00:00:00.000Z"),
        {}
      ),
      {
        expression: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          filters: [
            {
              field: DocumentListField.Updated,
              operator: ListFilterOperator.IsBetween,
              min,
            },
          ],
        },
        limit: 10,
      }
    );

  it("refuses as malformed a bound the timestamptz cast would reject", () => {
    expect(compileUpdatedSince("2026-02-30T00:00:00.000Z")).toEqual({
      ok: false,
      refused: {
        code: ListQueryRefusal.Malformed,
        details: {
          field: DocumentListField.Updated,
          operator: ListFilterOperator.IsBetween,
        },
      },
    });
  });

  it("binds a real calendar bound", () => {
    const result = compileUpdatedSince("2026-02-28T00:00:00.000Z");
    if (!result.ok) {
      throw new Error(`refused: ${result.refused.code}`);
    }
    expect(result.compiled.pageSql().values).toContain(
      "2026-02-28T00:00:00.000Z"
    );
  });
});

function compilerSpelling(orderBy: string): string {
  return orderBy
    .split(", ")
    .flatMap((term) => {
      const match = ORDER_TERM_PATTERN.exec(term);
      if (!match) {
        throw new Error(`unrecognised ORDER BY term: ${term}`);
      }
      const [, column, direction, nullsLast] = match;
      const ordered = `${column} ${direction}`;
      return nullsLast ? [`(${column} IS NULL) ASC`, ordered] : [ordered];
    })
    .join(", ");
}

describe("documentListPopulationSql creator scope", () => {
  const NOW = new Date("2026-10-26T00:00:00.000Z");
  const scopeSql = (createdById?: string) =>
    documentListPopulationSql(
      { organizationId: "org-1", viewerUserId: "user-1", createdById },
      NOW
    );

  it("narrows to the creator when one is named", () => {
    const sql = scopeSql("user-2");
    expect(sql.text).toContain("a.created_by_id = ");
    expect(sql.values).toContain("user-2");
  });

  it("adds no creator clause when none is named", () => {
    expect(scopeSql().text).not.toContain("created_by_id");
  });
});

describe("documentListDefinition Project facet (ISS-13931)", () => {
  it("counts projects in the scalar facet statement, adding no statement", () => {
    const result = compileListQuery(
      documentListDefinition(
        { organizationId: "org-1", viewerUserId: "user-1" },
        new Date("2026-10-26T00:00:00.000Z"),
        {}
      ),
      { expression: { version: LIST_QUERY_EXPRESSION_VERSION }, limit: 10 }
    );
    if (!result.ok) {
      throw new Error(`refused: ${result.refused.code}`);
    }
    const scalar = result.compiled.facetStatements.filter((statement) =>
      statement.facets.every((facet) => !facet.multiValued)
    );
    expect(scalar).toHaveLength(1);
    expect(scalar[0]?.facets.map((facet) => facet.field)).toContain(
      DocumentListField.Project
    );
  });
});

describe("documentListDefinition Project grouping (ISS-14310)", () => {
  const compileProject = (
    request: Pick<ListCompileRequest, "group" | "groupHeadersBy">
  ) => {
    const result = compileListQuery(
      documentListDefinition(
        { organizationId: "org-1", viewerUserId: "user-1" },
        new Date("2026-10-26T00:00:00.000Z"),
        {}
      ),
      {
        expression: { version: LIST_QUERY_EXPRESSION_VERSION },
        limit: 10,
        ...request,
      }
    );
    if (!result.ok) {
      throw new Error(`refused: ${result.refused.code}`);
    }
    return result.compiled;
  };

  it("reads Project headers in one aggregate keyed by the project id", () => {
    const sql = compileProject({
      groupHeadersBy: DocumentListField.Project,
    }).groupHeaderSql?.text.replaceAll(WHITESPACE_RUN, " ");
    expect(sql).toContain("a.project_id::text");
    expect(sql).toContain("GROUP BY 1");
  });

  it("names and orders Project headers by the project's name, not its id", () => {
    const sql =
      compileProject({
        groupHeadersBy: DocumentListField.Project,
      }).groupHeaderSql?.text.replaceAll(WHITESPACE_RUN, " ") ?? "";
    expect(sql).toMatch(PROJECT_NAME_LABEL);
    expect(sql).toMatch(PROJECT_NAME_RANK);
  });

  it("pages one project's rows, and the no-project group by IS NULL", () => {
    const one = compileProject({
      group: { field: DocumentListField.Project, key: "project-1" },
    });
    expect(one.whereSql.text).toContain("a.project_id::text =");
    expect(one.whereSql.values).toContain("project-1");
    const empty = compileProject({
      group: { field: DocumentListField.Project, key: null },
    });
    expect(empty.whereSql.text).toContain("a.project_id::text IS NULL");
  });
});

describe("documentListDefinition Owner grouping (ISS-13115, AC-35)", () => {
  const ownerHeaderSql = () => {
    const result = compileListQuery(
      documentListDefinition(
        { organizationId: "org-1", viewerUserId: "user-1" },
        new Date("2026-10-26T00:00:00.000Z"),
        {}
      ),
      {
        expression: { version: LIST_QUERY_EXPRESSION_VERSION },
        limit: 10,
        groupHeadersBy: DocumentListField.Owner,
      }
    );
    if (!result.ok) {
      throw new Error(`refused: ${result.refused.code}`);
    }
    return (
      result.compiled.groupHeaderSql?.text.replaceAll(WHITESPACE_RUN, " ") ?? ""
    );
  };

  it("keys Owner headers by the assignee id", () => {
    expect(ownerHeaderSql()).toContain("a.assignee_id::text");
  });

  it("AC-1 AC-4 names each Owner header with the assignee's display name, keyed by the assignee id", () => {
    const sql = ownerHeaderSql();
    expect(sql).toContain("a.assignee_id::text");
    expect(sql).toMatch(OWNER_NAME_LABEL);
    expect(sql).toContain("users assignee");
  });

  it("AC-1 regression pin: Owner headers stay ordered by the display name (server order unchanged by ISS-13115)", () => {
    expect(ownerHeaderSql()).toMatch(OWNER_NAME_RANK);
  });
});

describe("documentListDefinition Tags sort key", () => {
  it("orders the tag names inside the key by the collated name, then tag id", () => {
    const result = compileListQuery(
      documentListDefinition(
        { organizationId: "org-1", viewerUserId: "user-1" },
        new Date("2026-10-26T00:00:00.000Z"),
        {}
      ),
      {
        expression: {
          version: LIST_QUERY_EXPRESSION_VERSION,
          sorts: [
            { field: DocumentListField.Tags, direction: ListSortDirection.Asc },
          ],
        },
        limit: 10,
      }
    );
    if (!result.ok) {
      throw new Error(`refused: ${result.refused.code}`);
    }
    expect(
      result.compiled.pageSql().text.replaceAll(WHITESPACE_RUN, " ")
    ).toMatch(COLLATED_TAG_NAMES_AGGREGATE);
  });
});

const COLLATED_TAG_NAMES_AGGREGATE =
  /string_agg\( sort_tag\.name, ' ' ORDER BY normalize\(sort_tag\.name, NFC\) COLLATE "und-x-icu", sort_tag\.id \)/;
const OWNER_NAME_LABEL =
  /min\(NULLIF\(CASE WHEN a\.assignee_id IS NULL THEN NULL ELSE COALESCE\( ?NULLIF\(btrim\(concat_ws\(' ', assignee\.first_name, assignee\.last_name\)\), ''\), assignee\.email ?\) END, ''\)\) AS label/;
const OWNER_NAME_RANK =
  /ORDER BY min\(normalize\(CASE WHEN a\.assignee_id IS NULL THEN NULL ELSE COALESCE\( ?NULLIF\(btrim\(concat_ws\(' ', assignee\.first_name, assignee\.last_name\)\), ''\), assignee\.email ?\) END/;
const PROJECT_NAME_LABEL =
  /min\(\(SELECT p\.name FROM projects p WHERE p\.id = a\.project_id\)\) AS label/;
const PROJECT_NAME_RANK =
  /ORDER BY min\([^)]*SELECT p\.name FROM projects p WHERE p\.id = a\.project_id/;
