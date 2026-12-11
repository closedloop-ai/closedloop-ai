import { readFileSync } from "node:fs";
import path from "node:path";
import {
  MAX_UNIFIED_SEARCH_LIMIT,
  SearchMode,
  searchHitSchema,
  UNIFIED_SEARCH_OPT_IN_PARAMS,
  unifiedSearchResponseSchema,
} from "@repo/api/src/types/search";
import {
  PHASE_1_SEARCH_ENTITY_TYPES,
  SEARCH_ENTITY_TYPE_VALUES,
} from "@repo/api/src/types/search-entity-kind";
import { SearchFilterKey } from "@repo/api/src/types/search-query";
import { describe, expect, it } from "vitest";
import { clampSearchLimit } from "@/app/search/search-fts-service";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const openApiPath = path.join(
  repoRoot,
  "apps/web/content/docs/api-reference/openapi.json"
);

type Schema = {
  $ref?: string;
  type?: string | string[];
  enum?: string[];
  maximum?: number;
  items?: Schema;
  oneOf?: Schema[];
  required?: string[];
  properties?: Record<string, Schema>;
};
type Parameter = {
  name: string;
  in: string;
  description?: string;
  explode?: boolean;
  schema?: Schema & { minimum?: number; default?: number };
};
type OpenApiDoc = {
  components: { schemas: Record<string, Schema> };
  paths: Record<
    string,
    Record<
      string,
      {
        parameters?: Parameter[];
        responses: Record<
          string,
          { content?: { "application/json": { schema: Schema } } }
        >;
      }
    >
  >;
};

const openApi = JSON.parse(readFileSync(openApiPath, "utf8")) as OpenApiDoc;
const searchGet = openApi.paths["/search"].get;
const parameters = searchGet.parameters ?? [];

function parameterNamed(name: string): Parameter | undefined {
  return parameters.find((parameter) => parameter.name === name);
}

describe("openapi.json GET /search contract (ISS-6044)", () => {
  it("documents every param the route reads, including the unified opt-ins", () => {
    const expected = [
      "q",
      "tagId",
      ...UNIFIED_SEARCH_OPT_IN_PARAMS,
      "limit",
    ].sort();

    expect(parameters.map((parameter) => parameter.name).sort()).toEqual(
      expected
    );
    expect(parameters.every((parameter) => parameter.in === "query")).toBe(
      true
    );
  });

  it("documents `types` as a repeated param over the queryable corpus", () => {
    const types = parameterNamed("types");

    expect(types?.explode).toBe(true);
    expect(types?.schema?.type).toBe("array");
    expect(types?.schema?.items?.$ref).toBe(
      "#/components/schemas/SearchEntityType"
    );
    const documented = openApi.components.schemas.SearchEntityType.enum
      ?.slice()
      .sort();
    expect(documented).toEqual([...PHASE_1_SEARCH_ENTITY_TYPES].sort());
    expect(documented).toEqual([...SEARCH_ENTITY_TYPE_VALUES].sort());
  });

  it("documents the exact `mode` vocabulary the route enforces", () => {
    expect(parameterNamed("mode")?.schema?.$ref).toBe(
      "#/components/schemas/SearchMode"
    );
    expect(openApi.components.schemas.SearchMode.enum).toEqual(
      Object.values(SearchMode)
    );
  });

  it("documents the `limit` bounds and default the route actually applies", () => {
    const limit = parameterNamed("limit")?.schema;

    expect(limit?.maximum).toBe(MAX_UNIFIED_SEARCH_LIMIT);
    expect(limit?.default).toBe(clampSearchLimit(null));
    expect(limit?.minimum).toBe(clampSearchLimit(0));
    expect(limit?.maximum).toBe(clampSearchLimit(Number.MAX_SAFE_INTEGER));
  });

  it("names every inline filter key that can divert `q` to the unified shape", () => {
    const description = parameterNamed("q")?.description ?? "";

    for (const key of Object.values(SearchFilterKey)) {
      expect(description).toContain(`\`${key}\``);
    }
  });

  it("models the 200 as a oneOf of both response shapes the route can return", () => {
    const data =
      searchGet.responses["200"].content?.["application/json"].schema.properties
        ?.data;

    expect(data?.$ref).toBeUndefined();
    expect(data?.oneOf?.map((entry) => entry.$ref)).toEqual([
      "#/components/schemas/GlobalSearchResponse",
      "#/components/schemas/UnifiedSearchResponse",
    ]);
  });

  it("pins `SearchHit` to the runtime hit schema's properties and required set", () => {
    const documented = openApi.components.schemas.SearchHit;
    const runtime = zodObjectKeys(searchHitSchema.shape);

    expect(Object.keys(documented.properties ?? {}).sort()).toEqual(
      runtime.all
    );
    expect([...(documented.required ?? [])].sort()).toEqual(runtime.required);
    expect(documentedNullability(documented, searchHitSchema.shape)).toEqual(
      runtimeNullability(searchHitSchema.shape)
    );
  });

  it("pins `UnifiedSearchResponse` to the runtime response schema, `nextCursor` nullability included", () => {
    const documented = openApi.components.schemas.UnifiedSearchResponse;
    const runtime = zodObjectKeys(unifiedSearchResponseSchema.shape);

    expect(Object.keys(documented.properties ?? {}).sort()).toEqual(
      runtime.all
    );
    expect([...(documented.required ?? [])].sort()).toEqual(runtime.required);
    expect(
      documentedNullability(documented, unifiedSearchResponseSchema.shape)
    ).toEqual(runtimeNullability(unifiedSearchResponseSchema.shape));
    expect(isDocumentedNullable(documented.properties?.nextCursor)).toBe(true);
  });
});

type ZodIntrospectable = {
  isOptional(): boolean;
  isNullable(): boolean;
};

function zodObjectKeys(shape: Record<string, ZodIntrospectable>): {
  all: string[];
  required: string[];
} {
  const all = Object.keys(shape).sort();
  return {
    all,
    required: all.filter((key) => !shape[key].isOptional()),
  };
}

function isDocumentedNullable(schema: Schema | undefined): boolean {
  const type = schema?.type;
  return Array.isArray(type) && type.includes("null");
}

function documentedNullability(
  documented: Schema,
  shape: Record<string, ZodIntrospectable>
): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  for (const key of Object.keys(shape)) {
    map[key] = isDocumentedNullable(documented.properties?.[key]);
  }
  return map;
}

function runtimeNullability(
  shape: Record<string, ZodIntrospectable>
): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  for (const [key, member] of Object.entries(shape)) {
    map[key] = member.isNullable();
  }
  return map;
}
