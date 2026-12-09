import type { ApiKeyScope } from "@repo/api/src/types/api-key";
import { Priority } from "@repo/api/src/types/common";
import {
  type Document,
  DocumentType,
  IssueStatus,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { type Mock, vi } from "vitest";
import type { AuthContext } from "@/lib/auth/with-auth";

type RouteMock = Mock<(...args: unknown[]) => unknown>;

export const documentsRouteMocks: {
  captureArtifactCreation: RouteMock;
  create: RouteMock;
  createWithInlineImages: RouteMock;
  findArrayWithContinuation: RouteMock;
  findPageWithCustomFields: RouteMock;
  resolveArtifactIdentifier: RouteMock;
  resolveProjectId: RouteMock;
  sourceLinkedPlanCreateOrReuse: RouteMock;
} = {
  captureArtifactCreation: vi.fn(),
  create: vi.fn(),
  createWithInlineImages: vi.fn(),
  findArrayWithContinuation: vi.fn(),
  findPageWithCustomFields: vi.fn(),
  resolveArtifactIdentifier: vi.fn(),
  resolveProjectId: vi.fn(),
  sourceLinkedPlanCreateOrReuse: vi.fn(),
};

export const documentsRouteWithAnyAuthOptions: unknown[] = [];

let authProvider: (() => AuthContext) | undefined;

export function setDocumentsRouteAuthProvider(
  provider: () => AuthContext
): void {
  authProvider = provider;
}

export function documentsRouteAuth(): AuthContext {
  if (!authProvider) {
    throw new Error(
      "documents route auth is unset; call setDocumentsRouteAuthProvider in beforeEach"
    );
  }
  return authProvider();
}

export const documentsRouteModuleMocks = {
  artifactActivityCapture: () => ({
    captureArtifactCreation: documentsRouteMocks.captureArtifactCreation,
  }),
  documentListService: () => ({
    documentListService: {
      findArrayWithContinuation: documentsRouteMocks.findArrayWithContinuation,
      findPageWithCustomFields: documentsRouteMocks.findPageWithCustomFields,
    },
  }),
  documentService: () => ({
    documentService: {
      create: documentsRouteMocks.create,
      createWithInlineImages: documentsRouteMocks.createWithInlineImages,
    },
  }),
  identifierUtils: async (importOriginal: () => Promise<object>) => ({
    ...(await importOriginal()),
    resolveArtifactIdentifier: documentsRouteMocks.resolveArtifactIdentifier,
    resolveProjectId: documentsRouteMocks.resolveProjectId,
  }),
  sourceLinkedPlanService: () => ({
    sourceLinkedPlanService: {
      createOrReuse: documentsRouteMocks.sourceLinkedPlanCreateOrReuse,
    },
  }),
  withAnyAuth: () => ({
    withAnyAuth: (
      handler: (...args: unknown[]) => Promise<Response>,
      options?: unknown
    ) => {
      documentsRouteWithAnyAuthOptions.push(options);
      return (request: Request) => {
        const auth = documentsRouteAuth();
        const requiredScopes = (
          options as { requiredScopes?: ApiKeyScope[] } | undefined
        )?.requiredScopes ?? [defaultScopeForMethod(request.method)];
        if (
          auth.authMethod === "api_key" &&
          !requiredScopes.every((scope) => auth.apiKeyScopes?.includes(scope))
        ) {
          return Response.json(
            { success: false, error: "Forbidden" },
            { status: 403 }
          );
        }
        return handler(auth, request);
      };
    },
  }),
};

export function defaultScopeForMethod(method: string): ApiKeyScope {
  switch (method) {
    case "DELETE":
      return "delete";
    case "GET":
      return "read";
    case "POST":
    case "PUT":
    case "PATCH":
      return "write";
    default:
      return "read";
  }
}

export function makeDocument(overrides: Partial<Document> = {}): Document {
  return {
    approver: null,
    approverId: null,
    assignee: null,
    assigneeId: null,
    createdAt: new Date("2026-07-20T12:00:00.000Z"),
    createdBy: null,
    createdById: "test-user-id",
    fileName: null,
    id: "doc-1",
    latestVersion: 1,
    organizationId: "test-org-id",
    priority: Priority.Medium,
    projectId: "PRO-44",
    repositorySnapshot: {
      createdAt: "2026-07-20T12:00:00.000Z",
      repositories: [],
      source: SnapshotSource.None,
    },
    slug: "FEA-3539",
    sortOrder: null,
    status: IssueStatus.Backlog,
    templateForType: null,
    title: "Created document",
    type: DocumentType.Feature,
    updatedAt: new Date("2026-07-20T12:00:00.000Z"),
    ...overrides,
  };
}
