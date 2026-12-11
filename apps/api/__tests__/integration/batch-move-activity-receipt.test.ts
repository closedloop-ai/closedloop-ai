import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
} from "@repo/api/src/types/artifact-activity";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ArtifactSubtype, ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as postArtifactLinksBatchMove } from "@/app/artifact-links/batch-move/route";
import { artifactActivityService } from "@/app/documents/artifact-activity-service";
import { POST as postDocumentsBatchMove } from "@/app/documents/batch-move/route";
import { generateSlug } from "@/app/documents/document-utils";
import {
  autoRollbackTransaction,
  autoRollbackTransactionJoining,
  createCommittedTestOrganizationTracker,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const { authState, waitUntilState } = vi.hoisted(() => ({
  authState: {
    user: { id: "", organizationId: "" },
    authMethod: "session" as "session" | "api_key" | "desktop_session",
  },
  waitUntilState: { promises: [] as Promise<unknown>[] },
}));

type RouteHandler = (
  context: typeof authState,
  request: Request,
  params: Promise<Record<string, string>>
) => Promise<Response>;

vi.mock("@/lib/auth/with-auth", () => ({
  withAuth: (handler: RouteHandler) => (request: Request) =>
    handler(authState, request, Promise.resolve({})),
}));
vi.mock("@/lib/auth/with-any-auth", () => ({
  withAnyAuth: (handler: RouteHandler) => (request: Request) =>
    handler(authState, request, Promise.resolve({})),
}));
vi.mock("@vercel/functions", () => ({
  waitUntil: (promise: Promise<unknown>) => {
    waitUntilState.promises.push(Promise.resolve(promise));
  },
}));

const env = keys();
const hasDatabase = !!env.DATABASE_URL;

type Fixture = {
  orgId: string;
  userId: string;
  sourceProjectId: string;
  targetProjectId: string;
  movingId: string;
  settledId: string;
};

async function seedFixture(
  createOrganization: () => Promise<string> = createTestOrganization
): Promise<Fixture> {
  const orgId = await createOrganization();
  const user = await createTestUser(orgId);
  const sourceProjectId = await createTestProject(orgId, user.id, {
    name: "Sprint",
  });
  const targetProjectId = await createTestProject(orgId, user.id, {
    name: "Triage",
  });
  const createDocument = (projectId: string) =>
    withDb((db) =>
      db.artifact.create({
        data: {
          name: "Doc",
          slug: generateSlug(),
          type: ArtifactType.DOCUMENT,
          subtype: ArtifactSubtype.PRD,
          status: DocumentStatus.Draft,
          organizationId: orgId,
          createdById: user.id,
          projectId,
        },
        select: { id: true },
      })
    );
  const moving = await createDocument(sourceProjectId);
  const settled = await createDocument(targetProjectId);
  authState.user = { id: user.id, organizationId: orgId };
  return {
    orgId,
    userId: user.id,
    sourceProjectId,
    targetProjectId,
    movingId: moving.id,
    settledId: settled.id,
  };
}

function postJson(url: string, body: unknown): NextRequest {
  return new NextRequest(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

async function flushCapture(): Promise<void> {
  await Promise.all(waitUntilState.promises.splice(0));
}

function readReceipts(orgId: string, artifactId: string) {
  return withDb((db) =>
    db.artifactActivityEvent.findMany({
      where: { organizationId: orgId, artifactId },
      select: {
        action: true,
        actorType: true,
        actorId: true,
        before: true,
        after: true,
        createdAt: true,
      },
    })
  );
}

function readProjectId(artifactId: string) {
  return withDb((db) =>
    db.artifact.findUniqueOrThrow({
      where: { id: artifactId },
      select: { projectId: true },
    })
  );
}

const joinAmbientTransaction = autoRollbackTransactionJoining(
  "these cases assert the activity receipt rows a batch move writes; the route's own committed transaction is driven by batch-move-scale.integration.test.ts and batch-move-receipts.integration.test.ts, not here"
);

describe.skipIf(!hasDatabase)("ISS-9158 batch-move activity receipt", () => {
  beforeEach(() => {
    waitUntilState.promises.length = 0;
    authState.authMethod = "session";
  });

  it("POST /documents/batch-move persists one projectId receipt per moved document and none for a settled one", async () => {
    await autoRollbackTransaction(async () => {
      const fixture = await seedFixture();

      const response = await postDocumentsBatchMove(
        postJson("http://localhost:3002/documents/batch-move", {
          documentIds: [fixture.movingId, fixture.settledId],
          targetProjectId: fixture.targetProjectId,
        }),
        { params: Promise.resolve({}) }
      );
      expect(response.status).toBe(200);
      expect((await response.json()).data).toEqual([
        fixture.movingId,
        fixture.settledId,
      ]);
      await flushCapture();

      const receipts = await readReceipts(fixture.orgId, fixture.movingId);
      expect(receipts).toHaveLength(1);
      expect(receipts[0]).toMatchObject({
        action: ArtifactActivityAction.FieldChange,
        actorType: ArtifactActivityActorType.User,
        actorId: fixture.userId,
        before: { field: "projectId", value: fixture.sourceProjectId },
        after: { field: "projectId", value: fixture.targetProjectId },
      });
      expect(receipts[0].createdAt).toBeInstanceOf(Date);
      expect((await readProjectId(fixture.movingId)).projectId).toBe(
        fixture.targetProjectId
      );
      expect(await readReceipts(fixture.orgId, fixture.settledId)).toEqual([]);
    });
  });

  it("POST /artifact-links/batch-move persists the projectId receipt and attributes an API-key caller as agent", async () => {
    await joinAmbientTransaction(async () => {
      const fixture = await seedFixture();
      authState.authMethod = "api_key";

      const response = await postArtifactLinksBatchMove(
        postJson("http://localhost:3002/artifact-links/batch-move", {
          artifactId: fixture.movingId,
          targetProjectId: fixture.targetProjectId,
          includeDownstream: false,
        }),
        { params: Promise.resolve({}) }
      );
      expect(response.status).toBe(200);
      expect((await response.json()).data).toEqual({
        movedArtifacts: [{ id: fixture.movingId, type: ArtifactType.DOCUMENT }],
        priorProjectIds: [
          { artifactId: fixture.movingId, projectId: fixture.sourceProjectId },
        ],
      });
      await flushCapture();

      const receipts = await readReceipts(fixture.orgId, fixture.movingId);
      expect(receipts).toHaveLength(1);
      expect(receipts[0]).toMatchObject({
        action: ArtifactActivityAction.FieldChange,
        actorType: ArtifactActivityActorType.Agent,
        actorId: fixture.userId,
        before: { field: "projectId", value: fixture.sourceProjectId },
        after: { field: "projectId", value: fixture.targetProjectId },
      });
      expect((await readProjectId(fixture.movingId)).projectId).toBe(
        fixture.targetProjectId
      );
    });
  });

  it("POST /artifact-links/batch-move leaves no receipt for an artifact already in the target project", async () => {
    await joinAmbientTransaction(async () => {
      const fixture = await seedFixture();

      const response = await postArtifactLinksBatchMove(
        postJson("http://localhost:3002/artifact-links/batch-move", {
          artifactId: fixture.settledId,
          targetProjectId: fixture.targetProjectId,
          includeDownstream: false,
        }),
        { params: Promise.resolve({}) }
      );
      expect(response.status).toBe(200);
      await flushCapture();

      expect(await readReceipts(fixture.orgId, fixture.settledId)).toEqual([]);
    });
  });
});

describe.skipIf(!hasDatabase)("ISS-10993 receipt atomicity", () => {
  const committedOrganizations = createCommittedTestOrganizationTracker();

  beforeEach(() => {
    waitUntilState.promises.length = 0;
    authState.authMethod = "session";
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await committedOrganizations.cleanup();
  });

  it("rolls the move back, leaving no artifact change, when the receipt cannot be written", async () => {
    const fixture = await seedFixture(() => committedOrganizations.create());
    const record = vi
      .spyOn(artifactActivityService, "recordActivityEvents")
      .mockRejectedValue(new Error("activity store down"));

    const response = await postDocumentsBatchMove(
      postJson("http://localhost:3002/documents/batch-move", {
        documentIds: [fixture.movingId],
        targetProjectId: fixture.targetProjectId,
      }),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(500);
    expect(record).toHaveBeenCalledTimes(1);
    expect((await readProjectId(fixture.movingId)).projectId).toBe(
      fixture.sourceProjectId
    );
    expect(await readReceipts(fixture.orgId, fixture.movingId)).toEqual([]);
  });

  it("commits the receipt with the move, so a committed move always has its activity row", async () => {
    const fixture = await seedFixture(() => committedOrganizations.create());

    const response = await postDocumentsBatchMove(
      postJson("http://localhost:3002/documents/batch-move", {
        documentIds: [fixture.movingId],
        targetProjectId: fixture.targetProjectId,
      }),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(200);
    expect((await readProjectId(fixture.movingId)).projectId).toBe(
      fixture.targetProjectId
    );
    const receipts = await readReceipts(fixture.orgId, fixture.movingId);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      action: ArtifactActivityAction.FieldChange,
      actorType: ArtifactActivityActorType.User,
      actorId: fixture.userId,
      before: { field: "projectId", value: fixture.sourceProjectId },
      after: { field: "projectId", value: fixture.targetProjectId },
    });
  });
});
