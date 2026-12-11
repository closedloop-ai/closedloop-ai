import { randomUUID } from "node:crypto";
import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
} from "@repo/api/src/types/artifact-activity";
import {
  ArtifactFieldEditField,
  ArtifactFieldEditReceiptResult,
  ArtifactFieldEditValueClassification,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import { DocumentStatus } from "@repo/api/src/types/document";
import { Status } from "@repo/api/src/types/result";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { ArtifactType, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildSessionChunk,
  createComputeTarget,
  ingestChunk,
} from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "@/__tests__/utils/db-helpers";
import {
  agentSessionProjection,
  searchIndexService,
} from "@/app/search/search-index-service";
import { agentSessionsService } from "./service";
import { sessionRenameService } from "./session-rename-service";

const scheduled = vi.hoisted((): Promise<unknown>[] => []);
vi.mock("@vercel/functions", () => ({
  waitUntil: (work: Promise<unknown>) => {
    scheduled.push(work);
  },
}));

const midSliceInterleave = vi.hoisted(
  (): { run: (() => Promise<void>) | null } => ({ run: null })
);
vi.mock("./service/degraded-metadata-merge", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("./service/degraded-metadata-merge")>();
  return {
    ...actual,
    resolveDegradedMetadataPersist: async (
      ...args: Parameters<typeof actual.resolveDegradedMetadataPersist>
    ) => {
      const resolved = await actual.resolveDegradedMetadataPersist(...args);
      const hook = midSliceInterleave.run;
      midSliceInterleave.run = null;
      await hook?.();
      return resolved;
    },
  };
});

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const COLLECTED_NAME = "fix/collector-derived-title";
const TRANSCRIPT_BODY = "assistant: rewrote the ledger writer";
const IMPOSTOR_TIMESTAMP = new Date("2026-09-01T00:00:00.000Z");
const REDERIVED_NAME = "fix/collector-rederived-title";
const OWNER_CHOSEN_NAME = "Ledger rewrite, take two";
const ADMIN_CHOSEN_NAME = "Renamed by an org admin";
const INDEX_FAILURE_MESSAGE = "search_document is unreachable";
const STALE_DESKTOP_OVERRIDE = "Ledger rewrite, take one";

type Fixture = {
  organizationId: string;
  ownerId: string;
  computeTargetId: string;
  externalSessionId: string;
  artifactId: string;
};

async function importSession(externalSessionId: string): Promise<Fixture> {
  const organizationId = await createTestOrganization();
  const owner = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    owner.id,
    "lane-8717"
  );
  const context = { organizationId, userId: owner.id, computeTargetId };
  await ingestChunk(
    context,
    randomUUID(),
    buildSessionChunk({
      externalSessionId,
      name: COLLECTED_NAME,
      eventIds: ["evt-0"],
    })
  );
  const detail = await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId,
          externalSessionId,
        },
      },
      select: { artifactId: true },
    })
  );
  return {
    organizationId,
    ownerId: owner.id,
    computeTargetId,
    externalSessionId,
    artifactId: detail.artifactId,
  };
}

function reimport(
  fixture: Fixture,
  session: Record<string, unknown>
): Promise<string[]> {
  return ingestChunk(
    {
      organizationId: fixture.organizationId,
      userId: fixture.ownerId,
      computeTargetId: fixture.computeTargetId,
    },
    randomUUID(),
    session
  );
}

async function readServedName(
  fixture: Fixture
): Promise<string | null | undefined> {
  const detail = await agentSessionsService.findSessionDetail({
    id: fixture.artifactId,
    organizationId: fixture.organizationId,
  });
  return detail?.name;
}

function readStoredArtifactName(artifactId: string): Promise<string> {
  return withDb(async (db) => {
    const artifact = await db.artifact.findUniqueOrThrow({
      where: { id: artifactId },
      select: { name: true },
    });
    return artifact.name;
  });
}

async function settleScheduledWork(): Promise<void> {
  await Promise.all(scheduled.splice(0, scheduled.length));
}

async function projectSessionIntoSearch(
  fixture: Fixture,
  title: string
): Promise<void> {
  await searchIndexService.upsert(
    agentSessionProjection({
      artifactId: fixture.artifactId,
      organizationId: fixture.organizationId,
      title,
      body: TRANSCRIPT_BODY,
      userId: fixture.ownerId,
      priority: null,
      updatedAt: new Date("2026-09-01T00:00:00.000Z"),
    })
  );
}

function readSearchProjection(
  fixture: Fixture
): Promise<{ title: string; body: string | null }[]> {
  return withDb(
    (db) =>
      db.$queryRaw`
      SELECT "title", "body"
      FROM "search_document"
      WHERE "organization_id" = ${fixture.organizationId}::uuid
        AND "entity_type" = ${SearchEntityType.AgentSession}
        AND "entity_id" = ${fixture.artifactId}::uuid
    `
  );
}

describeIfDb("ISS-8717 session rename write path", () => {
  beforeEach(() => {
    scheduled.length = 0;
    midSliceInterleave.run = null;
    vi.restoreAllMocks();
  });

  it("records only the committed name transition with its real actor", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-name-activity");
      const first = await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });
      const retry = await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });

      expect(first.ok).toBe(true);
      expect(retry.ok).toBe(true);
      const rows = await withDb((db) =>
        db.artifactActivityEvent.findMany({
          where: {
            organizationId: fixture.organizationId,
            artifactId: fixture.artifactId,
            action: ArtifactActivityAction.FieldChange,
          },
          select: { actorType: true, actorId: true, before: true, after: true },
        })
      );
      expect(rows).toEqual([
        {
          actorType: ArtifactActivityActorType.User,
          actorId: fixture.ownerId,
          before: {
            field: ArtifactFieldEditField.Name,
            value: COLLECTED_NAME,
            valueClassification: ArtifactFieldEditValueClassification.Content,
          },
          after: {
            field: ArtifactFieldEditField.Name,
            value: OWNER_CHOSEN_NAME,
            valueClassification: ArtifactFieldEditValueClassification.Content,
            result: ArtifactFieldEditReceiptResult.Committed,
          },
        },
      ]);
    });
  });

  it("still serves the rename after the collector re-imports the session", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-survives-reimport");

      const renamed = await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });
      expect(renamed.ok).toBe(true);

      await reimport(
        fixture,
        buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: REDERIVED_NAME,
          eventIds: ["evt-0", "evt-1"],
        })
      );

      expect(await readServedName(fixture)).toBe(OWNER_CHOSEN_NAME);
    });
  });

  it("keeps the collector's placeholder recoverable behind the rename", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-placeholder-recoverable");
      await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });
      await reimport(
        fixture,
        buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: REDERIVED_NAME,
          eventIds: ["evt-0", "evt-1"],
        })
      );

      expect(await readStoredArtifactName(fixture.artifactId)).toBe(
        REDERIVED_NAME
      );
      expect(await readServedName(fixture)).toBe(OWNER_CHOSEN_NAME);
    });
  });

  it("refuses a non-owner in the same organization who can read the session", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-non-owner-refused");
      const colleague = await createTestUser(fixture.organizationId);

      const readable = await agentSessionsService.findSessionDetail({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
      });
      expect(readable?.id).toBe(fixture.artifactId);

      const result = await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: colleague.id,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: "Not mine to rename",
      });

      expect(result).toEqual({ ok: false, error: Status.Forbidden });
      expect(await readServedName(fixture)).toBe(COLLECTED_NAME);
    });
  });

  it("admits an org admin who is NOT the owner, and refuses that same caller without the role", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-admin-not-owner");
      const admin = await createTestUser(fixture.organizationId);
      expect(admin.id).not.toBe(fixture.ownerId);

      const withoutRole = await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: admin.id,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: ADMIN_CHOSEN_NAME,
      });
      expect(withoutRole).toEqual({ ok: false, error: Status.Forbidden });
      expect(await readServedName(fixture)).toBe(COLLECTED_NAME);

      const withRole = await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: admin.id,
        authMethod: "session",
        actorIsOrgAdmin: true,
        name: ADMIN_CHOSEN_NAME,
      });
      expect(withRole.ok).toBe(true);
      expect(await readServedName(fixture)).toBe(ADMIN_CHOSEN_NAME);
    });
  });

  it("does not let an org admin reach a session in another organization", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-admin-cross-org");
      const otherOrganizationId = await createTestOrganization();
      const foreignAdmin = await createTestUser(otherOrganizationId);

      const result = await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: otherOrganizationId,
        actorUserId: foreignAdmin.id,
        authMethod: "session",
        actorIsOrgAdmin: true,
        name: "Not my org",
      });

      expect(result).toEqual({ ok: false, error: Status.NotFound });
      expect(await readServedName(fixture)).toBe(COLLECTED_NAME);
    });
  });

  it("does not let an org admin rename a non-session artifact through this endpoint", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-admin-type-scoped");
      const admin = await createTestUser(fixture.organizationId);
      const impostorId = await createNonSessionArtifactWithDetail(fixture);

      const result = await sessionRenameService.rename({
        id: impostorId,
        organizationId: fixture.organizationId,
        actorUserId: admin.id,
        authMethod: "session",
        actorIsOrgAdmin: true,
        name: "Renamed through the Sessions endpoint",
      });

      expect(result).toEqual({ ok: false, error: Status.NotFound });
      const stored = await withDb((db) =>
        db.sessionDetail.findUniqueOrThrow({
          where: { artifactId: impostorId },
          select: { nameOverride: true },
        })
      );
      expect(stored.nameOverride).toBeNull();
    });
  });

  it("refuses a malformed session id as NotFound instead of raising", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-malformed-id");

      const result = await sessionRenameService.rename({
        id: "not-a-uuid",
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });

      expect(result).toEqual({ ok: false, error: Status.NotFound });
    });
  });

  it("refuses a session id from another organization", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-cross-org-refused");
      const otherOrganizationId = await createTestOrganization();
      const outsider = await createTestUser(otherOrganizationId);

      const result = await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: otherOrganizationId,
        actorUserId: outsider.id,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: "Not my org",
      });

      expect(result).toEqual({ ok: false, error: Status.NotFound });
      expect(await readServedName(fixture)).toBe(COLLECTED_NAME);
    });
  });

  it("accepts an older desktop payload that omits nameOverride and changes nothing", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-old-desktop-payload");
      await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });

      const payload = buildSessionChunk({
        externalSessionId: fixture.externalSessionId,
        name: REDERIVED_NAME,
        eventIds: ["evt-0", "evt-1"],
      });
      expect(Object.hasOwn(payload, "nameOverride")).toBe(false);

      const persistedIds = await reimport(fixture, payload);

      expect(persistedIds).toContain(fixture.externalSessionId);
      expect(await readServedName(fixture)).toBe(OWNER_CHOSEN_NAME);
    });
  });

  it("does NOT let an explicit null override clear a rename", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-explicit-null-override");
      await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });

      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: REDERIVED_NAME,
          eventIds: ["evt-0", "evt-1"],
        }),
        nameOverride: null,
      });

      expect(await readServedName(fixture)).toBe(OWNER_CHOSEN_NAME);
    });
  });

  it("does not let a stale desktop payload carrying its own override beat the cloud rename", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-stale-override-conflict");
      await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });

      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: REDERIVED_NAME,
          eventIds: ["evt-0", "evt-1"],
        }),
        nameOverride: STALE_DESKTOP_OVERRIDE,
      });

      expect(await readServedName(fixture)).toBe(OWNER_CHOSEN_NAME);
      const stored = await withDb((db) =>
        db.sessionDetail.findUniqueOrThrow({
          where: { artifactId: fixture.artifactId },
          select: { nameOverride: true },
        })
      );
      expect(stored.nameOverride).toBe(OWNER_CHOSEN_NAME);
    });
  });

  it("does not let a sync seed undo a rename that commits inside its read-write window", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-rename-inside-slice-window");

      midSliceInterleave.run = async () => {
        const renamed = await sessionRenameService.rename({
          id: fixture.artifactId,
          organizationId: fixture.organizationId,
          actorUserId: fixture.ownerId,
          authMethod: "session",
          actorIsOrgAdmin: false,
          name: OWNER_CHOSEN_NAME,
        });
        expect(renamed.ok).toBe(true);
      };

      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: REDERIVED_NAME,
          eventIds: ["evt-0", "evt-1"],
        }),
        nameOverride: STALE_DESKTOP_OVERRIDE,
      });

      expect(midSliceInterleave.run).toBeNull();
      expect(await readServedName(fixture)).toBe(OWNER_CHOSEN_NAME);
      const stored = await withDb((db) =>
        db.sessionDetail.findUniqueOrThrow({
          where: { artifactId: fixture.artifactId },
          select: { nameOverride: true },
        })
      );
      expect(stored.nameOverride).toBe(OWNER_CHOSEN_NAME);
    });
  });

  it("carries a desktop-authored override onto a session that has none", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-desktop-authored-override");
      expect(await readServedName(fixture)).toBe(COLLECTED_NAME);

      await reimport(fixture, {
        ...buildSessionChunk({
          externalSessionId: fixture.externalSessionId,
          name: REDERIVED_NAME,
          eventIds: ["evt-0", "evt-1"],
        }),
        nameOverride: OWNER_CHOSEN_NAME,
      });

      expect(await readServedName(fixture)).toBe(OWNER_CHOSEN_NAME);
    });
  });

  it("retitles the already-indexed search projection so search cannot keep serving the placeholder", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-search-retitled");
      await projectSessionIntoSearch(fixture, COLLECTED_NAME);

      await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });
      await settleScheduledWork();

      expect(await readSearchProjection(fixture)).toEqual([
        { title: OWNER_CHOSEN_NAME, body: TRANSCRIPT_BODY },
      ]);
    });
  });

  it("does not project a never-indexed session into search on rename", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-search-not-projected");
      expect(await readSearchProjection(fixture)).toEqual([]);

      await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });
      await settleScheduledWork();

      expect(await readSearchProjection(fixture)).toEqual([]);
    });
  });

  it("commits the rename when the search retitle fails, leaving the stale title for a later transcript finalize", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-search-retitle-fails");
      await projectSessionIntoSearch(fixture, COLLECTED_NAME);

      const retitle = vi
        .spyOn(searchIndexService, "updateTitle")
        .mockRejectedValue(new Error(INDEX_FAILURE_MESSAGE));

      const renamed = await sessionRenameService.rename({
        id: fixture.artifactId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: OWNER_CHOSEN_NAME,
      });
      await expect(settleScheduledWork()).resolves.toBeUndefined();

      expect(retitle).toHaveBeenCalledTimes(1);
      expect(retitle).toHaveBeenCalledWith(
        {
          organizationId: fixture.organizationId,
          entityType: SearchEntityType.AgentSession,
          entityId: fixture.artifactId,
        },
        OWNER_CHOSEN_NAME
      );

      expect(renamed.ok).toBe(true);
      expect(await readServedName(fixture)).toBe(OWNER_CHOSEN_NAME);

      expect(await readSearchProjection(fixture)).toEqual([
        { title: COLLECTED_NAME, body: TRANSCRIPT_BODY },
      ]);
    });
  });

  it("refuses a non-session artifact that carries a detail row", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const fixture = await importSession("sess-type-scoped");
      const impostorId = await createNonSessionArtifactWithDetail(fixture);

      const result = await sessionRenameService.rename({
        id: impostorId,
        organizationId: fixture.organizationId,
        actorUserId: fixture.ownerId,
        authMethod: "session",
        actorIsOrgAdmin: false,
        name: "Renamed through the Sessions endpoint",
      });

      expect(result).toEqual({ ok: false, error: Status.NotFound });
      const stored = await withDb((db) =>
        db.sessionDetail.findUniqueOrThrow({
          where: { artifactId: impostorId },
          select: { nameOverride: true },
        })
      );
      expect(stored.nameOverride).toBeNull();
    });
  });
});

function createNonSessionArtifactWithDetail(fixture: Fixture): Promise<string> {
  return withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId: fixture.organizationId,
        type: ArtifactType.DOCUMENT,
        name: "Not a session",
        status: DocumentStatus.Draft,
      },
      select: { id: true },
    });
    await db.sessionDetail.create({
      data: {
        organizationId: fixture.organizationId,
        artifactId: artifact.id,
        computeTargetId: fixture.computeTargetId,
        externalSessionId: `impostor-${randomUUID()}`,
        sessionStartedAt: IMPOSTOR_TIMESTAMP,
        sessionUpdatedAt: IMPOSTOR_TIMESTAMP,
        lastActivityAt: IMPOSTOR_TIMESTAMP,
      },
      select: { artifactId: true },
    });
    return artifact.id;
  });
}
