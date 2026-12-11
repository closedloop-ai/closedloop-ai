import { describe, expect, it, vi } from "vitest";

const registeredScopes = vi.hoisted(() => new Map<unknown, unknown>());

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (_handler: unknown, options?: { requiredScopes?: unknown }) => {
    const route = vi.fn();
    registeredScopes.set(route, options?.requiredScopes);
    return route;
  },
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    resolveDocumentId: vi.fn(),
    resolveProjectId: vi.fn(),
  };
});

vi.mock("@/app/documents/document-service", () => ({
  documentService: { delete: vi.fn(), findById: vi.fn() },
}));

vi.mock("@/app/documents/document-version-service", () => ({
  documentVersionService: { getByVersion: vi.fn(), getLatest: vi.fn() },
}));

vi.mock("../../custom-fields/route-helpers", () => ({
  customFieldsPreflightResponse: vi.fn(),
  mergeCustomFieldsIntoResponse: vi.fn(),
}));

import { PUT } from "../[id]/route";

describe("PUT /documents/[id] authorization", () => {
  it("is registered demanding the write scope", () => {
    expect(registeredScopes.has(PUT)).toBe(true);
    expect(registeredScopes.get(PUT)).toEqual(["write"]);
  });
});
