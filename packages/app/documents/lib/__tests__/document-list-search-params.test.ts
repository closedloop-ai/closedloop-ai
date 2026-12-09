import { ArtifactDateField } from "@repo/api/src/types/artifact-date-filter";
import {
  AssignedTreeSortDirection,
  AssignedTreeSortKey,
} from "@repo/api/src/types/assigned-tree-sort";
import { CustomFieldFilterOperator } from "@repo/api/src/types/custom-field-list-query";
import { DocumentType } from "@repo/api/src/types/document";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  LIST_QUERY_EXPRESSION_VERSION,
  ListFilterOperator,
  type ListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { parseListQueryExpression } from "@repo/api/src/types/list-query-expression-schema";
import { describe, expect, it } from "vitest";
import { buildDocumentListSearchParams } from "../document-list-search-params";

const OWNER_A = "00000000-0000-4000-8000-0000000000a1";
const OWNER_B = "00000000-0000-4000-8000-0000000000a2";
const FIELD = "00000000-0000-4000-8000-0000000000f1";
const UTC_SUFFIX = /Z$/;

describe("buildDocumentListSearchParams (ISS-12600 card scope)", () => {
  it("ISS-13669 sends the paged metric expression under its exact wire key", () => {
    const expression: ListQueryExpression = {
      version: LIST_QUERY_EXPRESSION_VERSION,
      filters: [
        {
          field: `customField:${FIELD}`,
          operator: ListFilterOperator.IsBetween,
          min: 1,
          max: 4,
        },
      ],
    };
    const params = new URLSearchParams(
      buildDocumentListSearchParams({
        types: [DocumentType.Prd],
        listQuery: expression,
      })
    );
    const parsed = parseListQueryExpression(
      params.get(LIST_QUERY_EXPRESSION_PARAM) ?? ""
    );
    expect(parsed).toEqual({ ok: true, expression });
    expect(params.getAll("types")).toEqual([DocumentType.Prd]);
  });

  it("repeats id facets, spells booleans, and JSON-encodes custom-field facets", () => {
    const facets = [
      {
        fieldId: FIELD,
        operator: CustomFieldFilterOperator.IsAnyOf,
        values: ["opt"],
      },
    ];
    const query = new URLSearchParams(
      buildDocumentListSearchParams({
        types: [DocumentType.Prd],
        assigneeIds: [OWNER_A, OWNER_B],
        includeUnassigned: true,
        tagIds: [OWNER_B],
        favoritesOnly: true,
        customFieldFilters: facets,
      })
    );
    expect(query.getAll("assigneeIds")).toEqual([OWNER_A, OWNER_B]);
    expect(query.getAll("tagIds")).toEqual([OWNER_B]);
    expect(query.get("includeUnassigned")).toBe("true");
    expect(query.get("favoritesOnly")).toBe("true");
    expect(JSON.parse(query.get("customFieldFilters") ?? "null")).toEqual(
      facets
    );
  });
});

describe("the two object-valued fields expand to their wire params (ISS-12756)", () => {
  const FROM = new Date("2026-03-10T00:00:00.000Z");
  const TO = new Date("2026-03-20T00:00:00.000Z");

  it("sends a resolved window as dateField/dateFrom/dateTo, not as an object", () => {
    const query = buildDocumentListSearchParams({
      dateWindow: { field: ArtifactDateField.UpdatedAt, from: FROM, to: TO },
    });
    const params = new URLSearchParams(query);

    expect(params.get("dateField")).toBe(ArtifactDateField.UpdatedAt);
    expect(params.get("dateFrom")).toBe(FROM.toISOString());
    expect(params.get("dateTo")).toBe(TO.toISOString());
    expect(params.has("dateWindow")).toBe(false);
    expect(query).not.toContain("object");
  });

  it("sends the bounds offset-qualified, because the window is an instant", () => {
    const params = new URLSearchParams(
      buildDocumentListSearchParams({
        dateWindow: { field: ArtifactDateField.CreatedAt, from: FROM, to: TO },
      })
    );

    expect(params.get("dateFrom")).toMatch(UTC_SUFFIX);
    expect(params.get("dateTo")).toMatch(UTC_SUFFIX);
  });

  it("sends a resolved ordering as sortBy/sortDir, not as an object", () => {
    const query = buildDocumentListSearchParams({
      sort: {
        direction: AssignedTreeSortDirection.Desc,
        key: AssignedTreeSortKey.Title,
      },
    });
    const params = new URLSearchParams(query);

    expect(params.get("sortBy")).toBe(AssignedTreeSortKey.Title);
    expect(params.get("sortDir")).toBe(AssignedTreeSortDirection.Desc);
    expect(params.has("sort")).toBe(false);
    expect(query).not.toContain("object");
  });

  it("sends NOTHING for a malformed window rather than some of its parts", () => {
    expect(
      buildDocumentListSearchParams({
        dateWindow: { field: ArtifactDateField.CreatedAt } as never,
      })
    ).toBe("");
  });

  it("sends NOTHING for a direction with no column", () => {
    expect(
      buildDocumentListSearchParams({
        sort: { direction: AssignedTreeSortDirection.Asc } as never,
      })
    ).toBe("");
  });
});
