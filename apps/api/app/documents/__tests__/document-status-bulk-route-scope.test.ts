import { describe, expect, it, vi } from "vitest";

const capturedRequiredScopes = vi.hoisted(() => [] as unknown[]);

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (_handler: unknown, options?: { requiredScopes?: unknown }) => {
    capturedRequiredScopes.push(options?.requiredScopes);
    return vi.fn();
  },
}));

vi.mock("@/app/documents/document-status-mutation-service", () => ({
  documentStatusMutationService: { batchUpdateStatus: vi.fn() },
}));
vi.mock("@/app/documents/blocked-dependent-unblock-service", () => ({
  blockedDependentUnblockService: {
    resolveBlocksForChangedArtifacts: vi.fn(),
  },
}));
vi.mock("@/app/audit/audit-emit-service", () => ({
  dispatchAuditEvents: vi.fn(),
  userAuditActor: vi.fn(),
}));
vi.mock("@/lib/artifact-activity-capture", () => ({
  captureBatchStatusChange: vi.fn(),
}));

import "../batch-update-status/route";

describe("POST /documents/batch-update-status authorization", () => {
  it("is registered demanding the write scope", () => {
    expect(capturedRequiredScopes).toHaveLength(1);
    expect(capturedRequiredScopes).toEqual([["write"]]);
  });
});
