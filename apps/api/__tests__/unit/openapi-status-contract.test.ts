import { readFileSync } from "node:fs";
import path from "node:path";
import {
  DOCUMENT_STATUS_OPTIONS,
  ISSUE_STATUS_OPTIONS,
} from "@closedloop-ai/loops-api/document";
import { DocumentStatusMutationOperation } from "@repo/api/src/types/document-status-mutation";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(import.meta.dirname, "../../../..");
const openApiPath = path.join(
  repoRoot,
  "apps/web/content/docs/api-reference/openapi.json"
);

type RefEntry = { $ref?: string };
type StatusSurface = { enum?: string[]; anyOf?: RefEntry[] };
type OpenApiDoc = {
  components: {
    schemas: Record<
      string,
      {
        enum?: string[];
        required?: string[];
        properties?: Record<string, StatusSurface>;
      }
    >;
  };
  paths: Record<
    string,
    Record<
      string,
      {
        requestBody?: {
          content: {
            "application/json": {
              schema: { properties?: Record<string, StatusSurface> };
            };
          };
        };
      }
    >
  >;
};

const openApi = JSON.parse(readFileSync(openApiPath, "utf8")) as OpenApiDoc;

const DOCUMENT_STATUS_REF = "#/components/schemas/DocumentStatus";
const ISSUE_STATUS_REF = "#/components/schemas/IssueStatus";

function anyOfRefs(surface: StatusSurface | undefined): string[] {
  return (surface?.anyOf ?? [])
    .map((entry) => entry.$ref)
    .filter((ref): ref is string => typeof ref === "string")
    .sort();
}

describe("openapi.json status vocabulary contract (ISS-4616)", () => {
  it("documents the exact DocumentStatus vocabulary from the SSOT", () => {
    expect(openApi.components.schemas.DocumentStatus.enum).toEqual([
      ...DOCUMENT_STATUS_OPTIONS,
    ]);
  });

  it("documents the exact IssueStatus vocabulary from the SSOT", () => {
    expect(openApi.components.schemas.IssueStatus.enum).toEqual([
      ...ISSUE_STATUS_OPTIONS,
    ]);
  });

  it("keeps the update request and Document response status surfaces pinned to both status schemas", () => {
    const updateStatus =
      openApi.paths["/documents/{id}"].put.requestBody?.content[
        "application/json"
      ].schema.properties?.status;
    const responseStatus =
      openApi.components.schemas.Document.properties?.status;

    const expectedRefs = [DOCUMENT_STATUS_REF, ISSUE_STATUS_REF].sort();
    for (const surface of [updateStatus, responseStatus]) {
      expect(surface?.enum).toBeUndefined();
      expect(anyOfRefs(surface)).toEqual(expectedRefs);
    }
  });
});

describe("openapi.json status-mutation permissions contract (ISS-9559)", () => {
  it("documents every status-mutation operation the SSOT defines", () => {
    const permissions =
      openApi.components.schemas.DocumentStatusMutationPermissions;
    const operations = [
      ...Object.values(DocumentStatusMutationOperation),
    ].sort();

    expect(Object.keys(permissions.properties ?? {}).sort()).toEqual(
      operations
    );
    expect([...(permissions.required ?? [])].sort()).toEqual(operations);
  });

  it("publishes permissions on the capability, and publishes it as optional", () => {
    const capability =
      openApi.components.schemas.DocumentStatusMutationCapability;

    expect(capability.properties?.permissions).toBeDefined();
    expect(capability.required ?? []).not.toContain("permissions");
  });
});
