import { readFileSync } from "node:fs";
import path from "node:path";
import {
  SESSION_QUALITY_VALUES,
  SESSION_STATUS_FILTER_VALUES,
} from "@repo/api/src/agent-session-filters";
import { AGENT_SESSION_VIEWER_SCOPE_OPTIONS } from "@repo/api/src/types/agent-session";
import { AGENT_SESSION_COMPARISON_MODES } from "@repo/api/src/types/agent-session-usage-comparison";
import { TranscriptAvailability } from "@repo/api/src/types/desktop-transcripts";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const openApiPath = path.join(
  repoRoot,
  "apps/web/content/docs/api-reference/openapi.json"
);

type EnumSurface = { enum?: string[]; type?: string; items?: EnumSurface };
type ParameterEntry = { $ref?: string; name?: string; schema?: EnumSurface };
type OpenApiDoc = {
  paths: Record<string, Record<string, { parameters?: ParameterEntry[] }>>;
  components: {
    parameters: Record<
      string,
      { name?: string; description?: string; schema?: EnumSurface }
    >;
    schemas: Record<
      string,
      { properties?: Record<string, EnumSurface & { items?: EnumSurface }> }
    >;
  };
};

const openApi = JSON.parse(readFileSync(openApiPath, "utf8")) as OpenApiDoc;

function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}

function viewerScopeSurfaces(): (EnumSurface | undefined)[] {
  return [
    openApi.components.parameters.AgentSessionViewerScope.schema,
    openApi.components.schemas.AgentSessionListResponse.properties?.viewerScope,
    openApi.components.schemas.AgentSessionUsageSummary.properties?.viewerScope,
    openApi.components.schemas.AgentSessionAnalytics.properties?.viewerScope,
  ];
}

describe("openapi.json agent-session vocabulary contract (ISS-6042)", () => {
  it("documents the exact viewer-scope vocabulary from the SSOT everywhere it appears", () => {
    const expected = sorted(AGENT_SESSION_VIEWER_SCOPE_OPTIONS);
    const surfaces = viewerScopeSurfaces();

    expect(surfaces.filter((surface) => surface?.enum)).toHaveLength(
      surfaces.length
    );
    for (const surface of surfaces) {
      expect(sorted(surface?.enum ?? [])).toEqual(expected);
    }
  });

  it("documents the exact session-quality vocabulary from the SSOT", () => {
    expect(
      sorted(
        openApi.components.parameters.AgentSessionQuality.schema?.enum ?? []
      )
    ).toEqual(sorted(SESSION_QUALITY_VALUES));
  });

  it("documents the exact transcript-availability vocabulary from the SSOT", () => {
    expect(
      sorted(
        openApi.components.schemas.AgentSessionTranscriptAvailability.properties
          ?.availability.enum ?? []
      )
    ).toEqual(sorted(Object.values(TranscriptAvailability)));
  });

  it("advertises the exact session-status filter vocabulary from the SSOT", () => {
    const advertised = advertisedStatusVocabulary();

    expect(advertised).not.toHaveLength(0);
    expect(sorted(advertised)).toEqual(sorted(SESSION_STATUS_FILTER_VALUES));
  });

  it("keeps both status filter schemas open strings rather than closed enums", () => {
    const single = openApi.components.parameters.AgentSessionStatus.schema;
    const multi = openApi.components.parameters.AgentSessionStatuses.schema;

    expect({ type: single?.type, enum: single?.enum }).toEqual({
      type: "string",
      enum: undefined,
    });
    expect({
      type: multi?.type,
      itemType: multi?.items?.type,
      itemEnum: multi?.items?.enum,
    }).toEqual({ type: "array", itemType: "string", itemEnum: undefined });
  });

  it("documents the exact usage-comparison opt-in from the SSOT", () => {
    const comparison = queryParameterSchema(
      "/agent-sessions/usage",
      "comparison"
    );

    expect(comparison?.enum).toBeDefined();
    expect(sorted(comparison?.enum ?? [])).toEqual(
      sorted(AGENT_SESSION_COMPARISON_MODES)
    );
  });
});

function queryParameterSchema(
  path: string,
  name: string
): EnumSurface | undefined {
  for (const parameter of openApi.paths[path].get.parameters ?? []) {
    if (parameter.name === name) {
      return parameter.schema;
    }
    const refName = parameter.$ref?.split("/").at(-1);
    const referenced = refName
      ? openApi.components.parameters[refName]
      : undefined;
    if (referenced?.name === name) {
      return referenced.schema;
    }
  }
  return undefined;
}

const ADVERTISED_STATUS_VOCABULARY_SENTENCE =
  /canonical filter vocabulary this parameter advertises is ([^—]+)/;

const BACKTICKED_VALUE = /`([^`]+)`/g;

function advertisedStatusVocabulary(): string[] {
  const description =
    openApi.components.parameters.AgentSessionStatus.description ?? "";
  const sentence = ADVERTISED_STATUS_VOCABULARY_SENTENCE.exec(description)?.[1];
  return [...(sentence ?? "").matchAll(BACKTICKED_VALUE)].map(
    (match) => match[1]
  );
}
