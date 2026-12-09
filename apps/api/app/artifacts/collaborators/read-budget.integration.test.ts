import { randomUUID } from "node:crypto";
import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
} from "@repo/api/src/types/artifact-activity";
import {
  ARTIFACT_COLLABORATOR_BATCH_TOO_LARGE,
  CollaboratorArtifactType,
  unavailableArtifactCollaboratorBatchResponse,
} from "@repo/api/src/types/artifact-collaborators";
import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchPersonProvider } from "@repo/api/src/types/branch-identity";
import { BranchPushContributionSource } from "@repo/api/src/types/branch-push-contribution";
import { GitHubActorType } from "@repo/api/src/types/github-actor";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { v7 as uuidv7 } from "uuid";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { COLLABORATOR_READ_MAX_RESPONSE_BYTES } from "./read-budget";
import { artifactCollaboratorsService } from "./service";

const tracker = createCommittedTestOrganizationTracker();

describe.skipIf(!keys().DATABASE_URL)("collaborator read admission", () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await tracker.cleanup();
  });

  it("bounds 100 Branch IDs across author and pusher lanes without losing either smaller cohort", async () => {
    const organizationId = await tracker.create();
    const artifactIds = Array.from({ length: 100 }, () => randomUUID());
    await withDb(async (db) => {
      await db.artifact.createMany({
        data: artifactIds.map((id) => ({
          id,
          organizationId,
          type: ArtifactType.Branch,
          name: `budget-${id}`,
          status: BranchStatus.Open,
        })),
      });
      await db.branchDetail.createMany({
        data: artifactIds.map((artifactId) => ({
          artifactId,
          organizationId,
          branchName: `budget-${artifactId}`,
          repositoryFullName: "acme/app",
        })),
      });
    });
    // One `INSERT … unnest` per table, not chunked `createMany` (ISS-15049):
    // with createMany this seed took 13.5 s at 5-min load 14, and the case
    // passed its 30 s test timeout at 17–19.
    const rows = artifactIds.flatMap((branchArtifactId, branchIndex) =>
      Array.from({ length: 250 }, (_, index) => ({
        branchArtifactId,
        number: branchIndex * 250 + index + 1,
        sourceEventId: `event-${index}`,
      }))
    );
    const branchArtifactIds = rows.map((row) => row.branchArtifactId);
    await withDb(
      (db) => db.$executeRaw`
        INSERT INTO pull_request_detail (
          organization_id, branch_artifact_id, repository_full_name, number,
          author_provider_user_id, author_actor_type, author_login
        )
        SELECT ${organizationId}::uuid, seed.branch_artifact_id, 'acme/app',
          seed.number, '123', ${GitHubActorType.User}, 'reported-author'
        FROM unnest(
          ${branchArtifactIds}::uuid[],
          ${rows.map((row) => row.number)}::int[]
        ) AS seed(branch_artifact_id, number)`
    );
    await withDb(
      (db) => db.$executeRaw`
        INSERT INTO branch_push_contributions (
          id, organization_id, branch_artifact_id, repository_full_name,
          ref_name, source, source_event_id, before_sha, after_sha,
          provider_user_id, actor_type
        )
        SELECT seed.id, ${organizationId}::uuid, seed.branch_artifact_id,
          'acme/app', 'budget-' || seed.branch_artifact_id,
          ${BranchPushContributionSource.GraphqlPush}, seed.source_event_id,
          ${"a".repeat(40)}, ${"b".repeat(40)}, '456', ${GitHubActorType.User}
        FROM unnest(
          ${rows.map(() => uuidv7())}::uuid[],
          ${branchArtifactIds}::uuid[],
          ${rows.map((row) => row.sourceEventId)}::text[]
        ) AS seed(id, branch_artifact_id, source_event_id)`
    );
    const materialize = vi.spyOn(artifactCollaboratorsService, "readBatch");
    await expect(
      artifactCollaboratorsService.readBoundedBatch(organizationId, {
        artifactType: CollaboratorArtifactType.Branch,
        artifactIds,
      })
    ).resolves.toEqual({
      ok: false,
      error: ARTIFACT_COLLABORATOR_BATCH_TOO_LARGE,
    });
    expect(materialize).not.toHaveBeenCalled();
    const returnedIds: string[] = [];
    for (const ids of [artifactIds.slice(0, 50), artifactIds.slice(50)]) {
      const result = await artifactCollaboratorsService.readBoundedBatch(
        organizationId,
        {
          artifactType: CollaboratorArtifactType.Branch,
          artifactIds: ids,
        }
      );
      expect(result.ok).toBe(true);
      if (!result.ok) {
        throw new Error("Smaller Branch cohort did not fit");
      }
      returnedIds.push(
        ...result.value.results.map((entry) => entry.artifactId)
      );
      for (const entry of result.value.results) {
        expect(
          entry.collaborators.people.map((person) => person.id).sort()
        ).toEqual(["123", "456"]);
      }
    }
    expect(returnedIds).toEqual(artifactIds);
  });

  it("rejects an oversized serialized response whole rather than publishing a partial result", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    const artifactId = await createTestSessionDetail({
      organizationId,
      userId: user.id,
      label: "response-budget",
    });
    const response = unavailableArtifactCollaboratorBatchResponse(
      CollaboratorArtifactType.Session,
      [artifactId]
    );
    const entry = response.results[0];
    if (!entry) {
      throw new Error("Session response fixture was not created");
    }
    entry.collaborators.people.push({
      provider: BranchPersonProvider.ClosedLoop,
      id: user.id,
      userId: user.id,
      displayName: "x".repeat(COLLABORATOR_READ_MAX_RESPONSE_BYTES),
    });
    const materialize = vi
      .spyOn(artifactCollaboratorsService, "readBatch")
      .mockResolvedValue(response);
    await expect(
      artifactCollaboratorsService.readBoundedBatch(organizationId, {
        artifactType: CollaboratorArtifactType.Session,
        artifactIds: [artifactId],
      })
    ).resolves.toEqual({
      ok: false,
      error: ARTIFACT_COLLABORATOR_BATCH_TOO_LARGE,
    });
    expect(materialize).toHaveBeenCalledWith(organizationId, {
      artifactType: CollaboratorArtifactType.Session,
      artifactIds: [artifactId],
    });
  });

  it("rejects a saturated cohort before profile reads and admits both smaller halves", async () => {
    const organizationId = await tracker.create();
    const user = await createTestUser(organizationId);
    const artifactIds: string[] = [];
    for (let index = 0; index < 50; index++) {
      const artifactId = await createTestSessionDetail({
        organizationId,
        userId: user.id,
        label: `budget-${index}`,
        metadataActivityCoverageStartedAt: new Date(),
      });
      artifactIds.push(artifactId);
    }
    // One `INSERT … unnest`, not 50 `createMany` (ISS-15049): with createMany
    // this seed took 9.0 s at 5-min load 14, and the case passed its 30 s test
    // timeout at 17–19.
    const events = artifactIds.flatMap((artifactId) =>
      Array.from({ length: 1000 }, () => artifactId)
    );
    await withDb(
      (db) => db.$executeRaw`
        INSERT INTO artifact_activity_events (
          id, organization_id, artifact_id, actor_type, actor_id, action, after
        )
        SELECT seed.id, ${organizationId}::uuid, seed.artifact_id,
          ${ArtifactActivityActorType.User}, ${user.id},
          ${ArtifactActivityAction.StatusChange}, '{}'::jsonb
        FROM unnest(
          ${events.map(() => uuidv7())}::uuid[],
          ${events}::uuid[]
        ) AS seed(id, artifact_id)`
    );
    const materialize = vi.spyOn(artifactCollaboratorsService, "readBatch");
    await expect(
      artifactCollaboratorsService.readBoundedBatch(organizationId, {
        artifactType: CollaboratorArtifactType.Session,
        artifactIds,
      })
    ).resolves.toEqual({
      ok: false,
      error: ARTIFACT_COLLABORATOR_BATCH_TOO_LARGE,
    });
    expect(materialize).not.toHaveBeenCalled();

    const returnedIds: string[] = [];
    for (const ids of [artifactIds.slice(0, 25), artifactIds.slice(25)]) {
      const result = await artifactCollaboratorsService.readBoundedBatch(
        organizationId,
        { artifactType: CollaboratorArtifactType.Session, artifactIds: ids }
      );
      expect(result.ok).toBe(true);
      if (!result.ok) {
        throw new Error("Smaller cohort did not fit the budget");
      }
      returnedIds.push(
        ...result.value.results.map((entry) => entry.artifactId)
      );
      for (const entry of result.value.results) {
        expect(
          entry.collaborators.people.map((person) => person.userId)
        ).toEqual([user.id]);
      }
    }
    expect(returnedIds).toEqual(artifactIds);
  });

  it("serves a soft-deleted Branch and omits missing-detail and foreign ones through the public read", async () => {
    const organizationId = await tracker.create();
    const foreignOrganizationId = await tracker.create();
    const ids = await withDb(async (db) => {
      const live = await db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.Branch,
          name: "budget-live",
          status: BranchStatus.Open,
          branch: {
            create: {
              organizationId,
              repositoryFullName: "acme/app",
              branchName: "live",
            },
          },
        },
      });
      const deleted = await db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.Branch,
          name: "budget-deleted",
          status: BranchStatus.Open,
          branch: {
            create: {
              organizationId,
              repositoryFullName: "acme/app",
              branchName: "deleted",
              deletedAt: new Date(),
            },
          },
        },
      });
      const missing = await db.artifact.create({
        data: {
          organizationId,
          type: ArtifactType.Branch,
          name: "no-detail",
          status: BranchStatus.Open,
        },
      });
      const foreign = await db.artifact.create({
        data: {
          organizationId: foreignOrganizationId,
          type: ArtifactType.Branch,
          name: "foreign",
          status: BranchStatus.Open,
          branch: {
            create: {
              organizationId: foreignOrganizationId,
              repositoryFullName: "acme/app",
              branchName: "foreign",
            },
          },
        },
      });
      return {
        live: live.id,
        deleted: deleted.id,
        missing: missing.id,
        foreign: foreign.id,
      };
    });
    const result = await artifactCollaboratorsService.readBoundedBatch(
      organizationId,
      {
        artifactType: CollaboratorArtifactType.Branch,
        artifactIds: Object.values(ids),
      }
    );
    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("Small Branch cohort did not fit the budget");
    }
    expect(result.value.results.map((entry) => entry.artifactId)).toEqual([
      ids.live,
      ids.deleted,
    ]);
  });
});
