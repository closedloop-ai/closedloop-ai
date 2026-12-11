import {
  DOCUMENT_ROUTE_PREFIX,
  DocumentType,
} from "@repo/api/src/types/document";
import {
  getNotificationEntityPath,
  isArtifactRoutePrefix,
  NotificationEntityKind,
} from "@repo/api/src/types/notification-routes";
import { describe, expect, it } from "vitest";

describe("getNotificationEntityPath", () => {
  describe("artifact", () => {
    it("routes PRDs to /documents/<slug>", () => {
      expect(
        getNotificationEntityPath({
          kind: NotificationEntityKind.Artifact,
          slug: "PRD-7",
          subtype: DocumentType.Prd,
        })
      ).toBe(`/${DOCUMENT_ROUTE_PREFIX}/PRD-7`);
    });

    it("routes implementation plans to /documents/<slug>", () => {
      expect(
        getNotificationEntityPath({
          kind: NotificationEntityKind.Artifact,
          slug: "PLN-12",
          subtype: DocumentType.ImplementationPlan,
        })
      ).toBe(`/${DOCUMENT_ROUTE_PREFIX}/PLN-12`);
    });

    it("routes features to /documents/<slug>", () => {
      expect(
        getNotificationEntityPath({
          kind: NotificationEntityKind.Artifact,
          slug: "FEA-877",
          subtype: DocumentType.Feature,
        })
      ).toBe(`/${DOCUMENT_ROUTE_PREFIX}/FEA-877`);
    });

    it("falls back to /documents/<slug> for unknown subtypes", () => {
      expect(
        getNotificationEntityPath({
          kind: NotificationEntityKind.Artifact,
          slug: "TPL-3",
          subtype: DocumentType.Template,
        })
      ).toBe("/documents/TPL-3");
    });
  });
});

describe("isArtifactRoutePrefix", () => {
  it("recognizes the canonical and legacy artifact-detail prefixes", () => {
    expect(isArtifactRoutePrefix("documents")).toBe(true);
    expect(isArtifactRoutePrefix("prds")).toBe(true);
    expect(isArtifactRoutePrefix("implementation-plans")).toBe(true);
    expect(isArtifactRoutePrefix("issues")).toBe(true);
  });

  it("still recognizes the legacy /features/ prefix as a compat alias", () => {
    expect(isArtifactRoutePrefix("features")).toBe(true);
  });

  it("rejects non-artifact prefixes", () => {
    expect(isArtifactRoutePrefix("loops")).toBe(false);
    expect(isArtifactRoutePrefix("branches")).toBe(false);
  });
});
