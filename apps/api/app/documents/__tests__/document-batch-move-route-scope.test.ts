import { describe, expect, it, vi } from "vitest";

const capturedRequiredScopes = vi.hoisted(() => [] as unknown[]);

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (_handler: unknown, options?: { requiredScopes?: unknown }) => {
    capturedRequiredScopes.push(options?.requiredScopes);
    return vi.fn();
  },
}));

vi.mock("@/app/documents/document-batch-move-service", () => ({
  documentBatchMoveService: { batchMove: vi.fn() },
}));
vi.mock("@/lib/batch-move-side-effects", () => ({
  emitBatchMoveSideEffects: vi.fn(),
}));

import "../batch-move/route";

describe("POST /documents/batch-move authorization", () => {
  it("is registered demanding the write scope", () => {
    expect(capturedRequiredScopes).toHaveLength(1);
    expect(capturedRequiredScopes).toEqual([["write"]]);
  });
});
