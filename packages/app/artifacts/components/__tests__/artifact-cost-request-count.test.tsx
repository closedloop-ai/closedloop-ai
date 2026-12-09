import { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import { DocumentType } from "@repo/api/src/types/document";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ArtifactSummaryScope } from "../artifact-summary-scope";
import { useArtifactSummaryReads } from "../use-artifact-summary-reads";

const mocks = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => mocks,
}));

const ONE_REQUEST = 1;

const SERVER_SCOPE: ArtifactSummaryScope = {
  canSummarize: true,
  params: {
    types: [DocumentType.Feature],
    tagIds: Array.from(
      { length: 200 },
      (_unused, index) =>
        `00000000-0000-4000-9000-${String(index + 1).padStart(12, "0")}`
    ),
  },
};

function costsResponse() {
  return {
    attributionContractVersion: ATTRIBUTION_CONTRACT_VERSION,
    artifacts: [],
    totalEstimatedCost: 1,
    medianEstimatedCost: 1,
  };
}

function render(overrides?: {
  summaryEnabled?: boolean;
  costsEnabled?: boolean;
}) {
  return renderHook(
    () =>
      useArtifactSummaryReads({
        scope: SERVER_SCOPE,
        window: {},
        summaryEnabled: overrides?.summaryEnabled ?? false,
        costsEnabled: overrides?.costsEnabled ?? true,
      }),
    { wrapper: createWrapperWithClient(createTestQueryClient()) }
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.post.mockResolvedValue(costsResponse());
  mocks.get.mockResolvedValue({
    total: 0,
    producedByAgentSessions: 0,
    updatedInWindow: 0,
  });
});

describe("the cards' requests per render", () => {
  it("prices a server scope in one POST, sending the predicate and no ids", async () => {
    const { result } = render();
    await waitFor(() => expect(result.current.costs.isSuccess).toBe(true));

    expect(mocks.post).toHaveBeenCalledTimes(ONE_REQUEST);
    expect(mocks.post).toHaveBeenCalledWith("/documents/costs", {
      artifactIds: [],
      scope: expect.objectContaining({ tagIds: SERVER_SCOPE.params.tagIds }),
    });
  });

  it("issues exactly one POST for a refused scope, and surfaces the error", async () => {
    mocks.post.mockRejectedValue(new Error("refused"));
    const { result } = render();
    await waitFor(() => expect(result.current.costs.isError).toBe(true));

    expect(mocks.post).toHaveBeenCalledTimes(ONE_REQUEST);
  });

  it("issues nothing while the card is disabled", async () => {
    render({ costsEnabled: false });
    await vi.waitFor(() => expect(mocks.post).not.toHaveBeenCalled());
  });
});
