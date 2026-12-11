import {
  AgentSessionFieldMutationErrorCode,
  staleSessionFieldsConflict,
} from "@repo/api/src/types/agent-session-field-mutation";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { BATCH_MUTATION_ENTITY_LIMIT } from "@repo/api/src/types/batch-mutation-limits";
import { Status } from "@repo/api/src/types/result";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/database", () => ({
  withDb: Object.assign(<T>(fn: (client: unknown) => T) => fn(MOCK_TX), {
    tx: MOCK_WITH_DB_TX,
  }),
  Prisma: { JsonNull: "DbNull" },
}));

vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth:
    (handler: (...args: unknown[]) => Promise<Response>) =>
    (request: unknown, context: { params: Promise<unknown> }) =>
      handler(
        {
          user: { id: "user-1", organizationId: "org-1" },
          authMethod: "session",
        },
        request,
        context.params
      ),
}));

const MOCK_TX = vi.hoisted(() => ({ __brand: "mock-tx" }));
const MOCK_WITH_DB_TX = vi.hoisted(() =>
  vi.fn(
    <T>(
      fn: (client: unknown) => T,
      _options?: { timeout?: number; maxWait?: number }
    ) => fn(MOCK_TX)
  )
);

const mockCaptureBatchProjectChange = vi.hoisted(() => vi.fn());
vi.mock("@/lib/artifact-activity-capture", () => ({
  captureBatchProjectChange: (...args: unknown[]) =>
    mockCaptureBatchProjectChange(...args),
}));

const mockDispatchAuditEvents = vi.hoisted(() => vi.fn());
vi.mock("@/app/audit/audit-emit-service", () => ({
  dispatchAuditEvents: (...args: unknown[]) => mockDispatchAuditEvents(...args),
  userAuditActor: (userId: string) => ({
    actorType: "user",
    actorId: userId,
  }),
}));

vi.mock("@/app/artifact-links/service", () => ({
  artifactLinksService: {
    batchMoveArtifacts: vi.fn(),
  },
}));

import { POST } from "@/app/artifact-links/batch-move/route";
import { artifactLinksService } from "@/app/artifact-links/service";
import {
  createMockRequest,
  createMockRouteContext,
} from "../utils/auth-helpers";

const ARTIFACT_ID = "11111111-1111-4111-8111-111111111111";
const TARGET_PROJECT_ID = "22222222-2222-4222-8222-222222222222";

function makeRequest(body: unknown) {
  return createMockRequest({
    url: "http://localhost:3002/artifact-links/batch-move",
    method: "POST",
    body,
  });
}

const VALID_BODY = {
  artifactId: ARTIFACT_ID,
  targetProjectId: TARGET_PROJECT_ID,
  includeDownstream: false,
};

describe("POST /artifact-links/batch-move — status code mapping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns 200 with ONLY the declared wire shape on ok result", async () => {
    const movedArtifacts = [{ id: ARTIFACT_ID, type: "DOCUMENT" as const }];
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: true,
      value: {
        movedArtifacts,
        projectChanges: [
          { artifactId: ARTIFACT_ID, before: null, after: TARGET_PROJECT_ID },
        ],
      },
    });

    const response = await POST(
      makeRequest(VALID_BODY),
      createMockRouteContext({})
    );

    expect(response.status).toBe(200);
    const json = await response.json();
    expect(json.success).toBe(true);
    expect(json.data).toEqual({ movedArtifacts });
  });

  it("returns 404 when the service reports Status.NotFound (source artifact missing)", async () => {
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: false,
      error: Status.NotFound,
    });

    const response = await POST(
      makeRequest(VALID_BODY),
      createMockRouteContext({})
    );

    expect(response.status).toBe(404);
    const json = await response.json();
    expect(json.success).toBe(false);
  });

  it("returns 400 when the service reports Status.BadRequest (target project missing)", async () => {
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: false,
      error: Status.BadRequest,
    });

    const response = await POST(
      makeRequest(VALID_BODY),
      createMockRouteContext({})
    );

    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.success).toBe(false);
  });

  it("returns 400 on any other failure status (generic fallback)", async () => {
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: false,
      error: Status.Error,
    });

    const response = await POST(
      makeRequest(VALID_BODY),
      createMockRouteContext({})
    );

    expect(response.status).toBe(400);
  });

  it("returns 409 with the stale-project envelope when the guard is refused", async () => {
    const staleProjectId = {
      documentId: ARTIFACT_ID,
      currentProjectId: "33333333-3333-4333-8333-333333333333",
      expectedProjectId: null,
    };
    const conflict = staleSessionFieldsConflict({ projectId: staleProjectId });
    if (!conflict) {
      throw new Error("staleSessionFieldsConflict reported no conflict");
    }
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: false,
      error: conflict,
    });

    const response = await POST(
      makeRequest({ ...VALID_BODY, expectedProjectId: null }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(409);
    const json = await response.json();
    expect(json.success).toBe(false);
    expect(json.code).toBe(AgentSessionFieldMutationErrorCode.StaleProjectId);
    expect(json.details).toEqual({ staleProjectIds: [staleProjectId] });
  });

  it("carries an expected project through to the service, and omits an absent one", async () => {
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: true,
      value: { movedArtifacts: [], projectChanges: [] },
    });

    await POST(
      makeRequest({ ...VALID_BODY, expectedProjectId: null }),
      createMockRouteContext({})
    );
    await POST(makeRequest(VALID_BODY), createMockRouteContext({}));

    const calls = vi.mocked(artifactLinksService.batchMoveArtifacts).mock.calls;
    expect(calls[0]?.[1]).toMatchObject({ expectedProjectId: null });
    expect(calls[1]?.[1]).not.toHaveProperty("expectedProjectId");
  });

  it("returns 400 when the request body fails validation", async () => {
    const response = await POST(
      makeRequest({ artifactId: "not-a-uuid" }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(400);
    expect(artifactLinksService.batchMoveArtifacts).not.toHaveBeenCalled();
  });

  it("forwards a null targetProjectId to the service as a clear", async () => {
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: true,
      value: { movedArtifacts: [], projectChanges: [] },
    });

    const response = await POST(
      makeRequest({ ...VALID_BODY, targetProjectId: null }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(200);
    expect(
      vi.mocked(artifactLinksService.batchMoveArtifacts).mock.calls[0]?.[1]
    ).toMatchObject({ artifactId: ARTIFACT_ID, targetProjectId: null });
  });

  it("rejects a body without targetProjectId with 400 and never calls the service", async () => {
    const response = await POST(
      makeRequest({ artifactId: ARTIFACT_ID, includeDownstream: false }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(400);
    expect(artifactLinksService.batchMoveArtifacts).not.toHaveBeenCalled();
  });
});

describe("POST /artifact-links/batch-move — activity capture", () => {
  const SOURCE_PROJECT_ID = "33333333-3333-4333-8333-333333333333";
  const DOWNSTREAM_ID = "44444444-4444-4444-8444-444444444444";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("captures one project change per moved row with the actor from auth", async () => {
    const projectChanges = [
      {
        artifactId: ARTIFACT_ID,
        before: SOURCE_PROJECT_ID,
        after: TARGET_PROJECT_ID,
      },
      {
        artifactId: DOWNSTREAM_ID,
        before: TARGET_PROJECT_ID,
        after: TARGET_PROJECT_ID,
      },
    ];
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: true,
      value: {
        movedArtifacts: [
          { id: ARTIFACT_ID, type: "DOCUMENT" as const },
          { id: DOWNSTREAM_ID, type: "BRANCH" as const },
        ],
        projectChanges,
      },
    });

    const response = await POST(
      makeRequest({ ...VALID_BODY, includeDownstream: true }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(200);
    expect(mockCaptureBatchProjectChange).toHaveBeenCalledTimes(1);
    const transactionId =
      mockCaptureBatchProjectChange.mock.calls[0][0].transactionId;
    expect(transactionId).toEqual(expect.any(String));
    expect(mockCaptureBatchProjectChange).toHaveBeenCalledWith({
      tx: MOCK_TX,
      organizationId: "org-1",
      actor: { userId: "user-1", authMethod: "session" },
      changes: [projectChanges[0]],
      transactionId,
      provenance: {
        surface: ArtifactStatusEditSurface.Bulk,
        commitGroupId: transactionId,
      },
    });

    const [auditEvents] = mockDispatchAuditEvents.mock.calls[0];
    expect(auditEvents).toEqual([
      expect.objectContaining({
        action: "artifact.project_changed",
        objectType: "artifact",
        objectId: projectChanges[0].artifactId,
      }),
    ]);
    expect(auditEvents[0].detail.transactionId).toBe(
      mockCaptureBatchProjectChange.mock.calls[0][0].transactionId
    );
  });

  it("does not capture when the move failed", async () => {
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: false,
      error: Status.NotFound,
    });

    const response = await POST(
      makeRequest(VALID_BODY),
      createMockRouteContext({})
    );

    expect(response.status).toBe(404);
    expect(mockCaptureBatchProjectChange).not.toHaveBeenCalled();
  });

  it("refuses the move when the capture cannot record its receipt", async () => {
    mockCaptureBatchProjectChange.mockRejectedValue(
      new Error("activity store down")
    );
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: true,
      value: {
        movedArtifacts: [{ id: ARTIFACT_ID, type: "DOCUMENT" as const }],
        projectChanges: [
          {
            artifactId: ARTIFACT_ID,
            before: SOURCE_PROJECT_ID,
            after: TARGET_PROJECT_ID,
          },
        ],
      },
    });

    const response = await POST(
      makeRequest(VALID_BODY),
      createMockRouteContext({})
    );

    expect(response.status).toBe(500);
    expect(mockDispatchAuditEvents).not.toHaveBeenCalled();
  });
});

describe("POST /artifact-links/batch-move: selection (ISS-14191)", () => {
  const CHILD_ID = "55555555-5555-4555-8555-555555555555";
  const MISSING_ID = "66666666-6666-4666-8666-666666666666";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("AC-1 passes the selection to the service and answers with its roots", async () => {
    const movedArtifacts = [
      { id: ARTIFACT_ID, type: ArtifactType.Document },
      { id: CHILD_ID, type: ArtifactType.Document },
    ];
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: true,
      value: {
        movedArtifacts,
        movedRootIds: [ARTIFACT_ID],
        notFoundArtifactIds: [MISSING_ID],
        projectChanges: [],
      },
    });

    const response = await POST(
      makeRequest({
        ...VALID_BODY,
        includeDownstream: true,
        additionalArtifactIds: [CHILD_ID, MISSING_ID],
      }),
      createMockRouteContext({})
    );

    expect(response.status).toBe(200);
    expect(
      vi.mocked(artifactLinksService.batchMoveArtifacts).mock.calls[0]?.[1]
    ).toMatchObject({ additionalArtifactIds: [CHILD_ID, MISSING_ID] });
    const json = await response.json();
    expect(json.data).toEqual({
      movedArtifacts,
      movedRootIds: [ARTIFACT_ID],
      notFoundArtifactIds: [MISSING_ID],
    });
  });

  it("AC-2 sends no additionalArtifactIds to the service when the body names none", async () => {
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: true,
      value: { movedArtifacts: [], projectChanges: [] },
    });

    await POST(makeRequest(VALID_BODY), createMockRouteContext({}));

    expect(
      vi.mocked(artifactLinksService.batchMoveArtifacts).mock.calls[0]?.[1]
    ).not.toHaveProperty("additionalArtifactIds");
  });

  it("accepts a selection of exactly the shared limit, and an empty additional list", async () => {
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: true,
      value: { movedArtifacts: [], projectChanges: [] },
    });
    const atCap = Array.from(
      { length: BATCH_MUTATION_ENTITY_LIMIT - 1 },
      () => CHILD_ID
    );

    const responses = [
      await POST(
        makeRequest({ ...VALID_BODY, additionalArtifactIds: atCap }),
        createMockRouteContext({})
      ),
      await POST(
        makeRequest({ ...VALID_BODY, additionalArtifactIds: [] }),
        createMockRouteContext({})
      ),
    ];

    expect(responses.map((response) => response.status)).toEqual([200, 200]);
    const calls = vi.mocked(artifactLinksService.batchMoveArtifacts).mock.calls;
    expect(calls[0]?.[1].additionalArtifactIds).toHaveLength(
      BATCH_MUTATION_ENTITY_LIMIT - 1
    );
    expect(calls[1]?.[1]).toMatchObject({ additionalArtifactIds: [] });
  });

  it("rejects a selection one over the shared limit, or a non-uuid entry, with 400", async () => {
    const overCap = Array.from(
      { length: BATCH_MUTATION_ENTITY_LIMIT },
      () => CHILD_ID
    );

    const responses = [
      await POST(
        makeRequest({ ...VALID_BODY, additionalArtifactIds: overCap }),
        createMockRouteContext({})
      ),
      await POST(
        makeRequest({ ...VALID_BODY, additionalArtifactIds: ["not-a-uuid"] }),
        createMockRouteContext({})
      ),
    ];

    expect(responses.map((response) => response.status)).toEqual([400, 400]);
    expect(artifactLinksService.batchMoveArtifacts).not.toHaveBeenCalled();
  });
  it("opens the move's transaction with a 30s timeout and a 5s connection wait", async () => {
    vi.mocked(artifactLinksService.batchMoveArtifacts).mockResolvedValue({
      ok: true,
      value: { movedArtifacts: [], projectChanges: [] },
    });

    await POST(makeRequest(VALID_BODY), createMockRouteContext({}));

    expect(MOCK_WITH_DB_TX).toHaveBeenCalledWith(expect.any(Function), {
      timeout: 30_000,
      maxWait: 5000,
    });
  });
});
