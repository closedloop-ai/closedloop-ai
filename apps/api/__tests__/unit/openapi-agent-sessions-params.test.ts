import { readFileSync } from "node:fs";
import path from "node:path";
import {
  SESSION_LIST_MAX_FILTER_VALUES,
  SESSION_LIST_MAX_OFFSET,
} from "@repo/api/src/types/agent-session-list-limits";
import { LIST_PAGE_GROUP_KEY_MAX_LENGTH } from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_MAX_LENGTH,
  LIST_QUERY_EXPRESSION_PARAM,
} from "@repo/api/src/types/list-query-expression";
import { describe, expect, it } from "vitest";
import { AGENT_SESSION_KEYSET_PAGE_PARAM_NAMES } from "@/app/agent-sessions/session-list-keyset-validators";
import {
  AGENT_SESSION_LIST_QUERY_PARAM_NAMES,
  AGENT_SESSION_REPEATABLE_QUERY_PARAM_NAMES,
  AGENT_SESSION_SORT_COLUMNS,
} from "@/app/agent-sessions/validators";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const openApiPath = path.join(
  repoRoot,
  "apps/web/content/docs/api-reference/openapi.json"
);

const ACCEPTED_BUT_UNIMPLEMENTED_PARAMS = ["search"];

const IGNORED_DISCLAIMER_PATTERN = /IGNORED/;

type OpenApiParameter = {
  $ref?: string;
  name?: string;
  in?: string;
  style?: string;
  explode?: boolean;
  deprecated?: boolean;
  description?: string;
  schema?: {
    type?: string;
    enum?: string[];
    items?: { pattern?: string };
    minimum?: number;
    maximum?: number;
    maxItems?: number;
    maxLength?: number;
  };
};

type OpenApiDoc = {
  paths: Record<string, Record<string, { parameters?: OpenApiParameter[] }>>;
  components?: { parameters?: Record<string, OpenApiParameter> };
};

const openApi = JSON.parse(readFileSync(openApiPath, "utf8")) as OpenApiDoc;

const componentParameters = openApi.components?.parameters ?? {};

function resolveParameter(parameter: OpenApiParameter): OpenApiParameter {
  if (!parameter.$ref) {
    return parameter;
  }
  const key = parameter.$ref.split("/").at(-1) ?? "";
  const resolved = componentParameters[key];
  if (!resolved) {
    throw new Error(
      `openapi.json: unresolvable parameter $ref ${parameter.$ref}`
    );
  }
  return resolved;
}

const documentedParameters = (
  openApi.paths["/agent-sessions"].get.parameters ?? []
).map(resolveParameter);
const documentedQueryParams = documentedParameters
  .filter((parameter) => parameter.in === "query")
  .map((parameter) => parameter.name);

describe("openapi.json GET /agent-sessions parameter contract (ISS-6039)", () => {
  it("documents every query param the route accepts", () => {
    expect([...documentedQueryParams].sort()).toEqual(
      [
        ...new Set([
          ...AGENT_SESSION_LIST_QUERY_PARAM_NAMES,
          ...AGENT_SESSION_KEYSET_PAGE_PARAM_NAMES,
        ]),
      ].sort()
    );
  });

  it("publishes each accepted-but-unimplemented param as deprecated and non-filtering", () => {
    const documentedByName = new Map(
      documentedParameters.map((parameter) => [parameter.name, parameter])
    );

    for (const name of ACCEPTED_BUT_UNIMPLEMENTED_PARAMS) {
      expect(AGENT_SESSION_LIST_QUERY_PARAM_NAMES).toContain(name);
      const parameter = documentedByName.get(name);
      expect({
        name,
        deprecated: parameter?.deprecated,
        disclaimsFiltering: IGNORED_DISCLAIMER_PATTERN.test(
          parameter?.description ?? ""
        ),
      }).toEqual({ name, deprecated: true, disclaimsFiltering: true });
    }
  });

  it("documents the exact sortBy vocabulary from the SSOT", () => {
    const sortBy = documentedParameters.find(
      (parameter) => parameter.name === "sortBy"
    );

    expect(sortBy?.schema?.enum).toEqual([...AGENT_SESSION_SORT_COLUMNS]);
  });

  it("allows every canonical column in the repeatable sorts pattern", () => {
    const sorts = documentedParameters.find(
      (parameter) => parameter.name === "sorts"
    );
    const pattern = sorts?.schema?.items?.pattern;

    expect(pattern).toBeDefined();
    const acceptedSort = new RegExp(pattern ?? "a^");
    for (const column of AGENT_SESSION_SORT_COLUMNS) {
      expect(acceptedSort.test(`${column}:asc`)).toBe(true);
      expect(acceptedSort.test(`${column}:desc`)).toBe(true);
    }
  });

  it("declares each repeatable facet as a repeatable (exploded form) array", () => {
    const documentedByName = new Map(
      documentedParameters.map((parameter) => [parameter.name, parameter])
    );

    for (const name of AGENT_SESSION_REPEATABLE_QUERY_PARAM_NAMES) {
      const parameter = documentedByName.get(name);
      expect({
        name,
        type: parameter?.schema?.type,
        style: parameter?.style,
        explode: parameter?.explode,
      }).toEqual({ name, type: "array", style: "form", explode: true });
    }
  });

  it("pins the documented offset bounds to the shared constant (ISS-8528)", () => {
    const offset = documentedParameters.find(
      (parameter) => parameter.name === "offset"
    );

    expect({
      minimum: offset?.schema?.minimum,
      maximum: offset?.schema?.maximum,
    }).toEqual({ minimum: 0, maximum: SESSION_LIST_MAX_OFFSET });
  });

  it("pins the documented listQuery length cap to the parser's (ISS-9477)", () => {
    const listQuery = documentedParameters.find(
      (parameter) => parameter.name === LIST_QUERY_EXPRESSION_PARAM
    );

    expect(listQuery?.schema?.maxLength).toBe(LIST_QUERY_EXPRESSION_MAX_LENGTH);
  });

  it("pins the documented group key length cap to the parser's (ISS-13034)", () => {
    const groupKeyCaps = documentedParameters
      .filter((parameter) =>
        ["groupKey", "secondaryGroupKey"].includes(parameter.name ?? "")
      )
      .map((parameter) => parameter.schema?.maxLength);

    expect(groupKeyCaps).toEqual([
      LIST_PAGE_GROUP_KEY_MAX_LENGTH,
      LIST_PAGE_GROUP_KEY_MAX_LENGTH,
    ]);
  });

  it("declares no param the route reads as a scalar as an array", () => {
    const documentedArrays = documentedParameters
      .filter((parameter) => parameter.schema?.type === "array")
      .map((parameter) => parameter.name);

    expect([...documentedArrays].sort()).toEqual(
      [...AGENT_SESSION_REPEATABLE_QUERY_PARAM_NAMES].sort()
    );
  });
});

describe("GET /agent-sessions repeatable facet bounds (ISS-9073)", () => {
  it("pins every repeatable facet's documented maxItems to the shared constant", () => {
    const documentedByName = new Map(
      documentedParameters.map((parameter) => [parameter.name, parameter])
    );

    for (const name of AGENT_SESSION_REPEATABLE_QUERY_PARAM_NAMES) {
      expect({
        name,
        maxItems: documentedByName.get(name)?.schema?.maxItems,
      }).toEqual({ name, maxItems: SESSION_LIST_MAX_FILTER_VALUES });
    }
  });
});
