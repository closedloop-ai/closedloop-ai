import { ATTRIBUTION_CONTRACT_VERSION } from "@repo/api/src/types/attribution-evidence";
import { DocumentType } from "@repo/api/src/types/document";
import type { DocumentCostScope } from "@repo/api/src/types/document-costs";
import {
  createTestQueryClient,
  createWrapperWithClient,
} from "@repo/app/shared/test-utils";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useDocumentsCosts } from "../use-documents-costs";

const mocks = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("@repo/app/shared/api/use-api-client", () => ({
  useApiClient: () => mocks,
}));

const SCOPE: DocumentCostScope = { types: [DocumentType.Feature] };

function priced() {
  return {
    attributionContractVersion: ATTRIBUTION_CONTRACT_VERSION,
    artifacts: [],
    totalEstimatedCost: 5,
    medianEstimatedCost: 5,
  };
}

function render(
  window: { startDate?: string; endDate?: string } = {},
  options: { enabled?: boolean } = { enabled: true },
  scope: DocumentCostScope | undefined = { ...SCOPE }
) {
  return renderHook(() => useDocumentsCosts(window, options, scope), {
    wrapper: createWrapperWithClient(createTestQueryClient()),
  });
}

beforeEach(() => vi.clearAllMocks());

describe("document cost read", () => {
  it("prices the scope in one POST and never enumerates the population", async () => {
    mocks.post.mockResolvedValue(priced());
    const { result } = render({ startDate: "2026-11-01T00:00:00.000Z" });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    expect(mocks.post).toHaveBeenCalledOnce();
    expect(mocks.post).toHaveBeenCalledWith("/documents/costs", {
      artifactIds: [],
      scope: { ...SCOPE },
      startDate: "2026-11-01T00:00:00.000Z",
    });
    expect(result.current.data?.totalEstimatedCost).toBe(5);
  });

  it("makes no request while disabled", () => {
    render({}, { enabled: false });
    expect(mocks.post).not.toHaveBeenCalled();
  });

  it("stays in error on a rejected read rather than answering from ids", async () => {
    mocks.post.mockRejectedValue(new Error("refused"));
    const { result } = render();
    await waitFor(() => expect(result.current.isError).toBe(true));

    expect(mocks.post).toHaveBeenCalledOnce();
    expect(result.current.data).toBeUndefined();
  });

  it("errors rather than caching a response that fails the schema", async () => {
    mocks.post.mockResolvedValue({ totalEstimatedCost: "free" });
    const { result } = render();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.data).toBeUndefined();
  });
});
