import {
  REFERENCE_SEARCH_DEFAULT_LIMIT,
  REFERENCE_SEARCH_MAX_LIMIT,
} from "@repo/api/src/types/custom-field";
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  user: { id: "user-1", organizationId: "org-1" },
  resolveArtifactIdentifier: vi.fn(),
  searchArtifactTargets: vi.fn(),
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: NextRequest, _context: unknown) =>
      handler({ user: mocks.user }, request),
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/identifier-utils")>()),
  resolveArtifactIdentifier: mocks.resolveArtifactIdentifier,
}));

vi.mock("@/app/custom-fields/reference-search-service", () => ({
  searchArtifactTargets: mocks.searchArtifactTargets,
}));

import { GET } from "../candidates/route";

const PAGE_ARTIFACT_ID = "6f1c0c2e-0000-7000-8000-000000000001";

function request(query: string) {
  return new NextRequest(
    `https://api.example.test/artifact-links/candidates?${query}`
  );
}

function routeContext() {
  return { params: Promise.resolve({}) };
}

describe("GET /artifact-links/candidates", () => {
  beforeEach(() => {
    mocks.resolveArtifactIdentifier.mockResolvedValue(PAGE_ARTIFACT_ID);
    mocks.searchArtifactTargets.mockResolvedValue({
      targets: [],
      hasMore: false,
    });
  });

  it("searches org-wide, excluding the resolved page artifact", async () => {
    const response = await GET(
      request("artifactId=PLN-7&query=auth&limit=5"),
      routeContext()
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      data: { targets: [], hasMore: false },
    });
    expect(mocks.resolveArtifactIdentifier).toHaveBeenCalledWith(
      "PLN-7",
      "org-1"
    );
    expect(mocks.searchArtifactTargets).toHaveBeenCalledWith({
      organizationId: "org-1",
      scopeWhere: null,
      query: "auth",
      limit: 5,
      excludeEntityId: PAGE_ARTIFACT_ID,
    });
  });

  it("defaults the page size when none is named", async () => {
    await GET(request(`artifactId=${PAGE_ARTIFACT_ID}`), routeContext());

    expect(mocks.searchArtifactTargets).toHaveBeenCalledWith(
      expect.objectContaining({ limit: REFERENCE_SEARCH_DEFAULT_LIMIT })
    );
  });

  it.each([
    ["an unknown key", `artifactId=${PAGE_ARTIFACT_ID}&limt=5`],
    ["limit=0", `artifactId=${PAGE_ARTIFACT_ID}&limit=0`],
    [
      `limit=${REFERENCE_SEARCH_MAX_LIMIT + 1}`,
      `artifactId=${PAGE_ARTIFACT_ID}&limit=${REFERENCE_SEARCH_MAX_LIMIT + 1}`,
    ],
  ])("answers 400 on %s", async (_label, query) => {
    const response = await GET(request(query), routeContext());

    expect(response.status).toBe(400);
    expect(mocks.searchArtifactTargets).not.toHaveBeenCalled();
  });

  it("answers 404 when the page artifact does not resolve", async () => {
    mocks.resolveArtifactIdentifier.mockResolvedValue(null);

    const response = await GET(
      request(`artifactId=${PAGE_ARTIFACT_ID}`),
      routeContext()
    );

    expect(response.status).toBe(404);
    expect(mocks.searchArtifactTargets).not.toHaveBeenCalled();
  });
});
