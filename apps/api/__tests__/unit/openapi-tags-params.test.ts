import { readFileSync } from "node:fs";
import path from "node:path";
import {
  TAG_LIST_MAX_LIMIT,
  TAG_LIST_MAX_OFFSET,
} from "@repo/api/src/types/tag";
import { describe, expect, it } from "vitest";
import { TAG_LIST_QUERY_PARAM_NAMES } from "@/app/tags/validators";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const openApiPath = path.join(
  repoRoot,
  "apps/web/content/docs/api-reference/openapi.json"
);

type DocumentedParameter = {
  name: string;
  in: string;
  deprecated?: boolean;
  description?: string;
  schema?: { type?: string; minimum?: number; maximum?: number };
};

const IGNORED_PATTERN = /IGNORED/;
const OFFSET_REQUIRES_LIMIT_PATTERN = /without a limit is rejected/i;
const SEARCH_REQUIRES_LIMIT_PATTERN = /search without a limit is rejected/i;
const INCLUDE_TOTAL_REQUIRES_LIMIT_PATTERN = /requires `limit` OR `name`/;
const NAME_EXCLUSIVE_PATTERN = /[Cc]annot be combined/;

function readTagsGetOperation() {
  const spec = JSON.parse(readFileSync(openApiPath, "utf8")) as {
    paths: Record<
      string,
      Record<
        string,
        {
          parameters?: DocumentedParameter[];
          responses?: Record<string, unknown>;
        }
      >
    >;
    components: { schemas: Record<string, unknown> };
  };
  return { spec, operation: spec.paths["/tags"].get };
}

function documentedParameter(name: string): DocumentedParameter {
  const { operation } = readTagsGetOperation();
  const parameter = operation.parameters?.find((p) => p.name === name);
  if (!parameter) {
    throw new Error(`GET /tags does not document a "${name}" query parameter`);
  }
  return parameter;
}

describe("openapi GET /tags parameters", () => {
  it("documents exactly the query params the validator accepts", () => {
    const { operation } = readTagsGetOperation();
    const documented = (operation.parameters ?? [])
      .filter((parameter) => parameter.in === "query")
      .map((parameter) => parameter.name);

    expect([...documented].sort()).toEqual(
      [...TAG_LIST_QUERY_PARAM_NAMES].sort()
    );
  });

  it("pins the documented limit and offset bounds to the shared constants", () => {
    expect(documentedParameter("limit").schema?.maximum).toBe(
      TAG_LIST_MAX_LIMIT
    );
    expect(documentedParameter("limit").schema?.minimum).toBe(1);
    expect(documentedParameter("offset").schema?.maximum).toBe(
      TAG_LIST_MAX_OFFSET
    );
    expect(documentedParameter("offset").schema?.minimum).toBe(0);
  });

  it("marks projectId deprecated and says it is ignored", () => {
    const projectId = documentedParameter("projectId");
    expect(projectId.deprecated).toBe(true);
    expect(projectId.description).toMatch(IGNORED_PATTERN);
  });

  it("documents the pairing rules the validator enforces", () => {
    expect(documentedParameter("offset").description).toMatch(
      OFFSET_REQUIRES_LIMIT_PATTERN
    );
    expect(documentedParameter("search").description).toMatch(
      SEARCH_REQUIRES_LIMIT_PATTERN
    );
    expect(documentedParameter("includeTotal").description).toMatch(
      INCLUDE_TOTAL_REQUIRES_LIMIT_PATTERN
    );
    expect(documentedParameter("name").description).toMatch(
      NAME_EXCLUSIVE_PATTERN
    );
  });

  it("documents both response shapes and the 400", () => {
    const { spec, operation } = readTagsGetOperation();
    const okResponse = operation.responses?.["200"];
    expect(okResponse).toBeDefined();
    const data = (
      okResponse as {
        content: {
          "application/json": {
            schema: { properties: { data: { oneOf?: unknown[] } } };
          };
        };
      }
    ).content["application/json"].schema.properties.data;

    expect(data.oneOf).toHaveLength(2);
    expect(spec.components.schemas.TagListPage).toBeDefined();
    expect(operation.responses?.["400"]).toBeDefined();
  });
});
