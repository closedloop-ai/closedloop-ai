import { ArtifactType } from "@repo/api/src/types/artifact";
import { DocumentType } from "@repo/api/src/types/document";
import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getDocumentRoute } from "../../../documents/lib/document-navigation";
import { useInboxArtifactRoute } from "../use-inbox-artifact-route";

const PRD = { slug: "PRD-7", type: DocumentType.Prd };

vi.mock("../../../documents/hooks/use-documents", () => ({
  useDocument: (id: string | null) => ({
    data: id === "doc-1" ? PRD : undefined,
  }),
}));

describe("useInboxArtifactRoute (ISS-15115)", () => {
  it.each([
    [ArtifactType.Branch, "b-1", "/branches/b-1"],
    [ArtifactType.Session, "s-1", "/sessions/s-1"],
    [ArtifactType.Document, "doc-1", getDocumentRoute(PRD)],
  ])("routes a %s to its own detail page", (type, id, route) => {
    const { result } = renderHook(() => useInboxArtifactRoute(id, type));

    expect(route).not.toBeNull();
    expect(result.current).toBe(route);
  });

  it("has no route for a document that has not loaded", () => {
    const { result } = renderHook(() =>
      useInboxArtifactRoute("doc-2", ArtifactType.Document)
    );

    expect(result.current).toBeNull();
  });
});
