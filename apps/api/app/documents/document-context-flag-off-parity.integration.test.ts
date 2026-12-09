import { AuditAction, AuditActorType } from "@repo/api/src/types/audit";
import type { ApiResult } from "@repo/api/src/types/common";
import type { ImportGDriveContextResponse } from "@repo/api/src/types/context-attachment";
import { Status } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apiKeyRouteRequest,
  createReceiptRouteHarness,
  receiptRouteParams,
  turnAttributionFlagOff,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";

const external = vi.hoisted(() => ({
  deletedRooms: [] as string[],
  order: [] as string[],
}));

vi.mock("@/lib/attribution-evidence-policy-feature", async (importOriginal) =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteFlagMock(await importOriginal())
);
vi.mock("@/lib/auth/with-any-auth", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteAuthMock()
);
vi.mock("@vercel/functions", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteWaitUntilMock()
);
vi.mock("@/app/doc-sync/internal/delete-document-drain", () => ({
  drainDeleteDocumentRequest: (_organizationId: string, slug: string) => {
    external.deletedRooms.push(slug);
    return Promise.resolve(null);
  },
}));
vi.mock("@repo/google", () => ({
  getDocName: (docId: string) => Promise.resolve(`Doc ${docId}`),
  exportDocAsMarkdown: (docId: string) => Promise.resolve(`# ${docId}`),
}));
vi.mock("@/app/integrations/google/service", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/app/integrations/google/service")
  >()),
  googleService: {
    getIntegration: () => Promise.resolve({ id: "integration-1" }),
  },
  ensureValidAccessToken: () =>
    Promise.resolve({ success: true, accessToken: "test-access-token" }),
}));

import { artifactLinksService } from "@/app/artifact-links/service";
import { POST as importGDriveContext } from "@/app/documents/[id]/context-attachments/gdrive/route";
import { searchIndexService } from "@/app/search/search-index-service";

const harness = createReceiptRouteHarness();

type World = Awaited<ReturnType<typeof harness.seedWorld>>;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-12552 context PRDs match main with attribution evidence off",
  () => {
    beforeEach(() => {
      external.deletedRooms = [];
      external.order = [];
    });
    afterEach(async () => {
      vi.restoreAllMocks();
      await harness.cleanup();
    });

    it("creates, publishes and indexes a Google Doc's PRD before linking it", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "Context");
      turnAttributionFlagOff();
      observeIndexAndLink();

      const response = await postGDriveImport(world, documentId);

      expect(response.status).toBe(200);
      expect(external.order).toEqual(["index", "link"]);
      expect(await contextDocumentCount(world, documentId)).toBe(1);
    });

    it("a rejected Google Doc link deletes that doc's committed PRD like main", async () => {
      const world = await harness.seedWorld();
      const documentId = await harness.seedDocument(world, "Context");
      turnAttributionFlagOff();
      rejectLinks();

      const response = await postGDriveImport(world, documentId);

      expect(response.status).toBe(200);
      const body =
        (await response.json()) as ApiResult<ImportGDriveContextResponse>;
      expect(body.success && body.data.results).toEqual([
        { docId: "doc-a", error: expect.any(String) },
      ]);
      expect(await contextDocumentCount(world, documentId)).toBe(0);
      expect(await systemDocumentDeletes(world)).toBe(1);
      expect(external.deletedRooms).toHaveLength(1);
    });
  }
);

function postGDriveImport(world: World, documentId: string) {
  return importGDriveContext(
    apiKeyRouteRequest(
      "POST",
      `/documents/${documentId}/context-attachments/gdrive`,
      { projectId: world.projectId, docIds: ["doc-a"] }
    ),
    receiptRouteParams({ id: documentId })
  );
}

function observeIndexAndLink(): void {
  vi.spyOn(searchIndexService, "indexAfterCommit").mockImplementation(() => {
    external.order.push("index");
  });
  const createLink = artifactLinksService.createLink.bind(artifactLinksService);
  vi.spyOn(artifactLinksService, "createLink").mockImplementation((...args) => {
    external.order.push("link");
    return createLink(...args);
  });
}

function rejectLinks(): void {
  vi.spyOn(artifactLinksService, "createLink").mockResolvedValue({
    ok: false,
    error: Status.BadRequest,
  });
}

function contextDocumentCount(
  world: World,
  sourceDocumentId: string
): Promise<number> {
  return withDb((db) =>
    db.artifact.count({
      where: {
        organizationId: world.organizationId,
        id: { not: sourceDocumentId },
      },
    })
  );
}

function systemDocumentDeletes(world: World): Promise<number> {
  return withDb((db) =>
    db.auditOutbox.count({
      where: {
        organizationId: world.organizationId,
        action: AuditAction.DocumentDeleted,
        actorType: AuditActorType.System,
      },
    })
  );
}
