// @vitest-environment node
import {
  buildArtifactRouteHref,
  readArtifactRouteState,
} from "@repo/app/shell/v2/components/web-master-preview/components/artifact-route-state";
import { afterEach, describe, expect, it, vi } from "vitest";

const BASE = "/issues";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("readArtifactRouteState", () => {
  it("falls back to empty strings when location is missing", () => {
    vi.stubGlobal("location", undefined);
    expect(
      readArtifactRouteState(undefined, { basePath: BASE }).artifactId
    ).toBeNull();
  });
});

describe("buildArtifactRouteHref", () => {
  it("falls back to the base path when no href is available", () => {
    vi.stubGlobal("location", undefined);
    expect(
      buildArtifactRouteHref({
        artifactId: "a",
        basePath: BASE,
        routeKey: "r",
        tab: "artifact",
      })
    ).toBe("/issues/r?tab=artifact");
  });
});
