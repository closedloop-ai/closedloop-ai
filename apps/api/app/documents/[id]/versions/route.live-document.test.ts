import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentType } from "@repo/api/src/types/document";
import { ChannelKind } from "@repo/realtime-contract/channels";
import { DocumentVersionSignalType } from "@repo/realtime-contract/signals";
import {
  RealtimeCallFailure,
  type RealtimeCallResult,
} from "@repo/realtime-server/internal-client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  createMockRequest,
  createMockRouteContext,
  createTestAuthContext,
} from "@/__tests__/utils/auth-helpers";
import { DocSyncDrainOutcome } from "@/app/doc-sync/outbox/drain-outcome";
import type { AuthContext } from "@/lib/auth/with-auth";

let mockAuthContext: AuthContext;
const mockCreateNewVersion = vi.hoisted(() => vi.fn());
const mockCreateNewVersionWithInlineImages = vi.hoisted(() => vi.fn());
const mockDrainPublishLatestForArtifact = vi.hoisted(() => vi.fn());
const mockEmitSignal = vi.hoisted(() => vi.fn());
const mockRealtimePublish = vi.hoisted(() =>
  vi.fn<() => Promise<RealtimeCallResult>>()
);

vi.mock("@/app/documents/document-frozen-template-service", () => ({
  documentFrozenTemplateService: {
    isFrozenTemplateTarget: vi.fn(() => Promise.resolve(false)),
  },
}));

vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceEnabledForOrganization: vi.fn(async () => false),
}));
vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), flush: vi.fn(async () => undefined), info: vi.fn() },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: Request, context: { params: Promise<{ id: string }> }) =>
      handler(mockAuthContext, request, context.params),
}));

vi.mock("@/lib/identifier-utils", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, resolveDocumentId: vi.fn(async (id: string) => id) };
});

vi.mock("../../document-version-service", () => ({
  documentVersionService: {
    createNewVersion: mockCreateNewVersion,
    createNewVersionWithInlineImages: mockCreateNewVersionWithInlineImages,
    listVersions: vi.fn(),
  },
}));

vi.mock("@/app/doc-sync/internal/publish-latest-drain", () => ({
  drainPublishLatestForArtifact: mockDrainPublishLatestForArtifact,
}));

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  withDb: (fn: (db: unknown) => unknown) => fn({}),
}));

vi.mock("@repo/realtime-server/emit-signal", () => ({
  emitSignal: mockEmitSignal,
}));

vi.mock("@/app/realtime/internal/server-client", () => ({
  realtimeServerClient: () => ({ publish: mockRealtimePublish }),
}));

const { POST } = await import("./route");

const ORG_ID = "0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b";
const DOCUMENT_ID = "01a140d8-7298-7688-8841-0a3cc7d38719";

function publishedDocument(): DocumentDetail {
  return {
    id: DOCUMENT_ID,
    organizationId: ORG_ID,
    slug: "PLN-7",
    type: DocumentType.ImplementationPlan,
    latestVersion: 5,
    latestVersionContent: "# Stored",
  } as DocumentDetail;
}

function publish(query: string) {
  return POST(
    createMockRequest({
      body: { content: "request body" },
      method: "POST",
      url: `http://localhost:3002/documents/${DOCUMENT_ID}/versions${query}`,
    }),
    createMockRouteContext({ id: DOCUMENT_ID })
  );
}

const PUBLISHED_SIGNAL = [
  expect.anything(),
  `${ChannelKind.DocumentVersions}:${ORG_ID}:${DOCUMENT_ID}`,
  { type: DocumentVersionSignalType.Published, data: { version: 5 } },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockAuthContext = createTestAuthContext();
  mockCreateNewVersion.mockResolvedValue(publishedDocument());
  mockDrainPublishLatestForArtifact.mockResolvedValue(
    DocSyncDrainOutcome.Drained
  );
  mockEmitSignal.mockResolvedValue(undefined);
  mockRealtimePublish.mockResolvedValue(NOT_CONFIGURED);
});

describe("POST /documents/:id/versions, live document", () => {
  it("an API-key publish with no reset-room parameter (agent, MCP) records its publish request, drains it and signals", async () => {
    mockAuthContext = createTestAuthContext({
      apiKeyScopes: ["write"],
      authMethod: "api_key",
    });

    const response = await publish("");

    expect(response.status).toBe(200);
    expect(mockCreateNewVersion).toHaveBeenCalledWith(
      DOCUMENT_ID,
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      "request body",
      undefined,
      { publishLatest: true }
    );
    expect(mockDrainPublishLatestForArtifact).toHaveBeenCalledExactlyOnceWith(
      DOCUMENT_ID
    );
    await vi.waitFor(() =>
      expect(mockEmitSignal).toHaveBeenCalledWith(...PUBLISHED_SIGNAL)
    );
  });

  it("an inline-image publish records its publish request with the version too", async () => {
    mockCreateNewVersionWithInlineImages.mockResolvedValue({
      ok: true,
      value: {
        document: publishedDocument(),
        inlineImages: [],
        versionContent: "expanded body before sanitization",
      },
    });

    const response = await POST(
      createMockRequest({
        body: {
          content: "body [[diagram]]",
          inlineImages: [
            {
              altText: "Diagram",
              dataBase64: "aW1hZ2U=",
              filename: "diagram.png",
              mimeType: "image/png",
              placeholder: "[[diagram]]",
            },
          ],
        },
        method: "POST",
        url: `http://localhost:3002/documents/${DOCUMENT_ID}/versions`,
      }),
      createMockRouteContext({ id: DOCUMENT_ID })
    );

    expect(response.status).toBe(200);
    expect(mockCreateNewVersionWithInlineImages).toHaveBeenCalledWith(
      DOCUMENT_ID,
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      "body [[diagram]]",
      expect.any(Array),
      undefined,
      { publishLatest: true }
    );
    expect(mockDrainPublishLatestForArtifact).toHaveBeenCalledExactlyOnceWith(
      DOCUMENT_ID
    );
  });

  it("answers 2xx when the drain leaves the request for the cron (PLN-2245 D-4)", async () => {
    mockDrainPublishLatestForArtifact.mockResolvedValue(
      DocSyncDrainOutcome.Rescheduled
    );

    const response = await publish("");

    expect(response.status).toBe(200);
    await vi.waitFor(() =>
      expect(mockEmitSignal).toHaveBeenCalledWith(...PUBLISHED_SIGNAL)
    );
  });

  it("answers while the realtime publish is still pending, and signals after the response", async () => {
    let finishPublish: () => void = () => undefined;
    mockRealtimePublish.mockReturnValueOnce(
      new Promise((resolve) => {
        finishPublish = () =>
          resolve({ ok: false, failure: RealtimeCallFailure.Unreachable });
      })
    );

    let answered = false;
    const responded = publish("").then((response) => {
      answered = true;
      return response;
    });
    await vi.waitFor(() => expect(answered).toBe(true));
    expect(mockRealtimePublish).toHaveBeenCalledTimes(1);
    expect(mockEmitSignal).not.toHaveBeenCalled();
    finishPublish();

    expect((await responded).status).toBe(200);
    await vi.waitFor(() =>
      expect(mockEmitSignal).toHaveBeenCalledWith(...PUBLISHED_SIGNAL)
    );
  });

  it("reset-room=false (Save Version) records no publish request, and neither drains nor signals", async () => {
    const response = await publish("?reset-room=false");

    expect(response.status).toBe(200);
    expect(mockCreateNewVersion).toHaveBeenCalledWith(
      DOCUMENT_ID,
      mockAuthContext.user.organizationId,
      mockAuthContext.user.id,
      "request body",
      undefined,
      { publishLatest: false }
    );
    expect(mockDrainPublishLatestForArtifact).not.toHaveBeenCalled();
    expect(mockEmitSignal).not.toHaveBeenCalled();
  });
});

const NOT_CONFIGURED: RealtimeCallResult = {
  ok: false,
  failure: RealtimeCallFailure.NotConfigured,
};
