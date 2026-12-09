import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  DOCUMENT_LIST_REPEATED_PARAMS,
  readDocumentListQueryParams,
} from "../document-list-repeated-params";
import { documentListFilterShape } from "../document-list-validators";

function repeatedFacetKeys(): string[] {
  return Object.entries(documentListFilterShape.shape)
    .filter(([, schema]) => {
      const inner = schema instanceof z.ZodOptional ? schema.unwrap() : schema;
      return inner instanceof z.ZodArray;
    })
    .map(([key]) => key);
}

describe("DOCUMENT_LIST_REPEATED_PARAMS", () => {
  it("names every array-typed facet on the shared list shape, and nothing else", () => {
    expect([...DOCUMENT_LIST_REPEATED_PARAMS].sort()).toEqual(
      repeatedFacetKeys().sort()
    );
  });

  it("is not vacuous: the shape really does declare array facets", () => {
    expect(repeatedFacetKeys().length).toBeGreaterThan(1);
  });
});

describe("readDocumentListQueryParams", () => {
  it("keeps EVERY occurrence of a repeated facet, not the last", () => {
    const params = readDocumentListQueryParams(
      new URLSearchParams(
        "status=TODO&status=DONE&priority=HIGH&priority=NONE&types=PRD&types=FEATURE&tagIds=t1&tagIds=t2"
      )
    );

    expect(params).toEqual({
      priority: ["HIGH", "NONE"],
      status: ["TODO", "DONE"],
      tagIds: ["t1", "t2"],
      types: ["PRD", "FEATURE"],
    });
  });

  it("leaves an absent repeated facet off entirely rather than setting []", () => {
    const params = readDocumentListQueryParams(new URLSearchParams("limit=10"));

    expect(params).toEqual({ limit: "10" });
    for (const key of DOCUMENT_LIST_REPEATED_PARAMS) {
      expect(key in params).toBe(false);
    }
  });

  it("reads a scalar param as a scalar, so a single value is not arrayed", () => {
    const params = readDocumentListQueryParams(
      new URLSearchParams("type=PRD&favoritesOnly=true&search=road")
    );

    expect(params).toEqual({
      favoritesOnly: "true",
      search: "road",
      type: "PRD",
    });
  });

  it("accepts the tree's spellings: repeated `type` folds into `types`, `tagId` into `tagIds` (ISS-12756)", () => {
    const params = readDocumentListQueryParams(
      new URLSearchParams(
        "type=PRD&type=FEATURE&types=DOC&tagId=t1&tagId=t2&tagIds=t3"
      )
    );

    expect(params).toEqual({
      tagIds: ["t3", "t1", "t2"],
      types: ["DOC", "PRD", "FEATURE"],
    });
  });

  it("reads a route's own extra repeated keys beside the shared ones", () => {
    const params = readDocumentListQueryParams(
      new URLSearchParams("assigneeIds=u1&assigneeIds=u2&status=TODO"),
      ["assigneeIds"]
    );

    expect(params).toEqual({
      assigneeIds: ["u1", "u2"],
      status: ["TODO"],
    });
  });

  it("does NOT array an extra key the caller did not declare", () => {
    const params = readDocumentListQueryParams(
      new URLSearchParams("assigneeIds=u1&assigneeIds=u2")
    );

    expect(params).toEqual({ assigneeIds: "u2" });
  });
});
