import { readFileSync } from "node:fs";
import path from "node:path";
import { EVENTS_TRUNCATED_UNREPORTED_CAP_FIELDS } from "@repo/api/src/types/agent-session";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const openApiPath = path.join(
  repoRoot,
  "apps/web/content/docs/api-reference/openapi.json"
);

type PropertySchema = { type?: string; enum?: unknown[]; description?: string };
type OpenApiDoc = {
  components: {
    schemas: Record<
      string,
      {
        allOf?: {
          required?: string[];
          properties?: Record<string, PropertySchema>;
        }[];
      }
    >;
  };
};

const openApi = JSON.parse(readFileSync(openApiPath, "utf8")) as OpenApiDoc;

function detailExtensions() {
  const branches = openApi.components.schemas.AgentSessionDetail.allOf ?? [];
  const branch = branches.find((entry) => entry.properties?.eventsTruncated);
  if (!branch) {
    throw new Error(
      "openapi.json no longer documents AgentSessionDetail.eventsTruncated"
    );
  }
  return branch;
}

const specDescription =
  detailExtensions().properties?.eventsTruncated?.description ?? "";

const BACKTICKED_VALUE = /`([^`]+)`/g;

const WIRE_FIELD_NAME = /^[a-z][A-Za-z0-9]*$/;

const ENCODING_LITERALS: ReadonlySet<string> = new Set(["true", "false"]);

function backtickedFieldNames(text: string): string[] {
  const names = [...text.matchAll(BACKTICKED_VALUE)]
    .map((match) => match[1])
    .filter(
      (name) => WIRE_FIELD_NAME.test(name) && !ENCODING_LITERALS.has(name)
    );
  return [...new Set(names)].sort();
}

function ssotNarrowedFieldNames(): string[] {
  return [...new Set<string>(EVENTS_TRUNCATED_UNREPORTED_CAP_FIELDS)].sort();
}

const SPEC_NARROWING_SENTENCE = /neither observes nor reports — ([^—]+) —/;

const RETRACTED_WHOLE_RUN_CLAIM = /only encoding of/i;

const ONE_WAY_IMPLICATION = /not thereby whole-run/;

function specNarrowedFieldNames(): string[] {
  return backtickedFieldNames(
    SPEC_NARROWING_SENTENCE.exec(specDescription)?.[1] ?? ""
  );
}

describe("openapi.json eventsTruncated completeness contract (ISS-6851)", () => {
  it("publishes the same narrowed field set the SSOT exports", () => {
    const ssot = ssotNarrowedFieldNames();

    expect(ssot).not.toHaveLength(0);
    expect(specNarrowedFieldNames()).toEqual(ssot);
  });

  it("states the one-way implication rather than asserting absence means whole-run", () => {
    expect(specDescription).not.toMatch(RETRACTED_WHOLE_RUN_CLAIM);
    expect(specDescription).toMatch(ONE_WAY_IMPLICATION);
  });

  it("keeps the true-or-absent wire encoding the SSOT relies on", () => {
    const branch = detailExtensions();
    const schema = branch.properties?.eventsTruncated;

    expect({ type: schema?.type, enum: schema?.enum }).toEqual({
      type: "boolean",
      enum: [true],
    });
    expect(branch.required ?? []).not.toContain("eventsTruncated");
  });
});
