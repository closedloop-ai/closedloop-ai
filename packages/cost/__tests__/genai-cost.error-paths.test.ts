import { beforeEach, describe, expect, it, vi } from "vitest";

import { computeTokenCost, TokenCostNotPricedReason } from "../src/genai-cost";

const { calcPriceMock, findProviderMock } = vi.hoisted(() => ({
  calcPriceMock: vi.fn(),
  findProviderMock: vi.fn(),
}));

vi.mock("@pydantic/genai-prices", () => ({
  calcPrice: calcPriceMock,
  findProvider: findProviderMock,
}));

const PRICED_RESULT = {
  input_price: 0.01,
  output_price: 0.002,
  total_price: 0.012,
  provider: { id: "anthropic" },
};

beforeEach(() => {
  calcPriceMock.mockReset();
  findProviderMock.mockReset();
  findProviderMock.mockReturnValue({ id: "anthropic" });
});

describe("computeTokenCost — defensive error branches", () => {
  it("returns a typed compute_error (never throws) when the library throws", () => {
    calcPriceMock.mockImplementation(() => {
      throw new Error("simulated genai-prices failure");
    });

    const result = computeTokenCost({
      model: "claude-opus-4-5",
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });

    expect(result).toEqual({
      priced: false,
      provider: "anthropic",
      costUsd: null,
      inputCostUsd: null,
      outputCostUsd: null,
      cacheReadCostUsd: null,
      cacheWriteCostUsd: null,
      reason: TokenCostNotPricedReason.ComputeError,
    });
  });

  it("falls cache split back to null (keeping the priced total) when cache isolation throws", () => {
    calcPriceMock.mockReturnValueOnce(PRICED_RESULT).mockImplementation(() => {
      throw new Error("simulated cache-isolation failure");
    });

    const result = computeTokenCost({
      model: "claude-opus-4-5",
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 500,
      cacheWriteTokens: 300,
    });

    expect(result.priced).toBe(true);
    expect(result.provider).toBe("anthropic");
    expect(result.costUsd).toBe(PRICED_RESULT.total_price);
    expect(result.outputCostUsd).toBe(PRICED_RESULT.output_price);
    expect(result.inputCostUsd).toBe(PRICED_RESULT.input_price);
    expect(result.cacheReadCostUsd).toBeNull();
    expect(result.cacheWriteCostUsd).toBeNull();
    expect(result.reason).toBeNull();
  });

  it("falls back to the resolved provider id when the library result carries none", () => {
    calcPriceMock.mockReturnValue({ ...PRICED_RESULT, provider: undefined });
    findProviderMock.mockReturnValue({ id: "resolved-provider" });

    const result = computeTokenCost({
      model: "claude-opus-4-5",
      inputTokens: 1000,
      outputTokens: 200,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    });

    expect(findProviderMock).toHaveBeenCalledWith({
      modelId: "claude-opus-4-5",
    });
    expect(result.priced).toBe(true);
    expect(result.provider).toBe("resolved-provider");
    expect(result.costUsd).toBe(PRICED_RESULT.total_price);
  });
});
