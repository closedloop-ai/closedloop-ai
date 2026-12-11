import type { SessionLinkedArtifact } from "@repo/api/src/types/agent-session";
import { DocumentType } from "@repo/api/src/types/document";
import { describe, expect, it } from "vitest";
import { buildArtifactWebHref } from "../artifact-web-href";

const WEB_APP_ORIGIN = "https://app.stage.example";

function artifact(
  slug: string,
  documentType: DocumentType | null
): SessionLinkedArtifact {
  return {
    documentType,
    id: `id-${slug}`,
    name: `Name of ${slug}`,
    role: "referenced",
    slug,
  };
}

describe("buildArtifactWebHref (ISS-4898)", () => {
  it.each([
    ["ISS-4544", DocumentType.Feature, "/acme/documents/ISS-4544"],
    ["FEA-4375", DocumentType.Feature, "/acme/documents/FEA-4375"],
    ["PRD-538", DocumentType.Prd, "/acme/documents/PRD-538"],
    ["PLN-988", DocumentType.ImplementationPlan, "/acme/documents/PLN-988"],
    ["DOC-1", DocumentType.Doc, "/acme/documents/DOC-1"],
  ])("builds the org-scoped web URL for %s", (slug, documentType, path) => {
    expect(
      buildArtifactWebHref(WEB_APP_ORIGIN, "acme", artifact(slug, documentType))
    ).toBe(`${WEB_APP_ORIGIN}${path}`);
  });

  it("produces an absolute https URL, which is what makes the pill open externally", () => {
    const href = buildArtifactWebHref(
      WEB_APP_ORIGIN,
      "acme",
      artifact("ISS-4544", DocumentType.Feature)
    );

    expect(href?.startsWith("https://")).toBe(true);
    expect(new URL(href as string).pathname).toBe("/acme/documents/ISS-4544");
  });

  it("returns null for a non-navigable artifact rather than a URL that 404s", () => {
    expect(
      buildArtifactWebHref(WEB_APP_ORIGIN, "acme", artifact("SES-7", null))
    ).toBeNull();
  });

  it("returns null when the artifact carries no slug", () => {
    expect(
      buildArtifactWebHref(WEB_APP_ORIGIN, "acme", {
        documentType: DocumentType.Feature,
        id: "no-slug",
        name: "Unslugged",
        role: "referenced",
        slug: null,
      })
    ).toBeNull();
  });

  it("honors the configured origin rather than a hardcoded production host", () => {
    expect(
      buildArtifactWebHref(
        "http://localhost:3000",
        "acme",
        artifact("ISS-4544", DocumentType.Feature)
      )
    ).toBe("http://localhost:3000/acme/documents/ISS-4544");
  });
});
