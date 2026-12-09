import { randomUUID } from "node:crypto";
import { LinkType } from "@repo/api/src/types/artifact";
import { ArtifactPriorityMutationErrorCode } from "@repo/api/src/types/artifact-priority-mutation";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { DocumentStatusMutationErrorCode } from "@repo/api/src/types/document-status-mutation";
import { BulkRankMutationSource } from "@repo/api/src/types/project-artifact-bulk-rank";
import { MovePosition } from "@repo/api/src/types/project-artifact-move";
import {
  ProjectArtifactPlacementKind,
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import { Status } from "@repo/api/src/types/result";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import { artifactLinksService } from "@/app/artifact-links/service";
import { systemAuditActor } from "@/app/audit/audit-emit-service";
import { artifactBulkPriorityService } from "@/app/documents/artifact-bulk-priority-service";
import { artifactBulkRankService } from "@/app/documents/artifact-bulk-rank-service";
import {
  BatchSelectionArm,
  withLockedBatchSelection,
} from "@/app/documents/batch-selection-resolver";
import { documentBatchMoveService } from "@/app/documents/document-batch-move-service";
import { documentService } from "@/app/documents/document-service";
import { documentStatusMutationService } from "@/app/documents/document-status-mutation-service";
import { documentVersionService } from "@/app/documents/document-version-service";
import {
  applyPlacementPlan,
  type PlacementPlan,
} from "@/app/documents/project-artifact-placement-persistence";
import { projectArtifactPlacementService } from "@/app/documents/project-artifact-placement-service";
import { emptyReceiptSnapshot } from "@/app/documents/project-artifact-placement-service-support";
import { readProjectPlacementVersion } from "@/app/documents/project-artifact-placement-state";
import { seedTemplateRow } from "../support/documents/template-row.test-fixtures";
import {
  autoRollbackTransaction,
  createCommittedTestOrganizationTracker,
  createTestOrganization,
  createTestProject,
  createTestUser,
} from "../utils/db-helpers";

const MISSING_ID = "99999999-9999-4999-8999-999999999999";

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-13114 batch writers leave a template row alone",
  () => {
    async function world() {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const template = await seedTemplateRow(organizationId, user.id);
      await documentVersionService.createVersion(
        template.id,
        organizationId,
        null,
        "seeded template body"
      );
      return { organizationId, projectId, template };
    }

    function readTemplateState(artifactId: string) {
      return withDb(async (db) => ({
        artifact: await db.artifact.findUnique({ where: { id: artifactId } }),
        versions: await documentVersionService.listVersions(artifactId),
      }));
    }

    it("batch delete reports a template as failed, as it does a missing id", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, template } = await world();
        const before = await readTemplateState(template.id);

        const deleted = await documentService.batchDelete(
          [template.id, MISSING_ID],
          organizationId,
          systemAuditActor(),
          "tx-iss-13114"
        );

        expect(deleted.deletedIds).toEqual([]);
        expect(deleted.failedIds).toEqual([template.id, MISSING_ID]);
        expect(await readTemplateState(template.id)).toEqual(before);
      });
    });

    it("batch move answers a template with the NotFound a missing id gets", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, projectId, template } = await world();
        const before = await readTemplateState(template.id);

        const moved = await documentBatchMoveService.batchMove(
          [template.id],
          projectId,
          organizationId
        );
        const missing = await documentBatchMoveService.batchMove(
          [MISSING_ID],
          projectId,
          organizationId
        );

        expect(moved).toEqual({ ok: false, error: Status.NotFound });
        expect(moved).toEqual(missing);
        expect(await readTemplateState(template.id)).toEqual(before);
      });
    });

    it("bulk priority answers a template with ArtifactsNotFound, as it does a missing id", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, template } = await world();
        const before = await readTemplateState(template.id);

        const result = await artifactBulkPriorityService.batchUpdatePriority(
          [template.id],
          Priority.High,
          organizationId
        );

        expect(result.ok).toBe(false);
        expect(!result.ok && result.error.code).toBe(
          ArtifactPriorityMutationErrorCode.ArtifactsNotFound
        );
        expect(await readTemplateState(template.id)).toEqual(before);
      });
    });

    it("batch status answers a template with ArtifactsNotFound, as it does a missing id", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, template } = await world();
        const before = await readTemplateState(template.id);

        const result = await documentStatusMutationService.batchUpdateStatus(
          [template.id],
          DocumentStatus.Approved,
          organizationId
        );
        const missing = await documentStatusMutationService.batchUpdateStatus(
          [MISSING_ID],
          DocumentStatus.Approved,
          organizationId
        );

        expect(result.ok).toBe(false);
        expect(!result.ok && result.error.code).toBe(
          DocumentStatusMutationErrorCode.ArtifactsNotFound
        );
        expect(!result.ok && result.error.status).toBe(
          !missing.ok && missing.error.status
        );
        expect(await readTemplateState(template.id)).toEqual(before);
      });
    });

    it("a held filter selection drops a template, leaving the empty-selection answer", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, template } = await world();
        const before = await readTemplateState(template.id);
        let ran = false;

        const held = await withLockedBatchSelection(
          { arm: BatchSelectionArm.Query, documentIds: [template.id] },
          organizationId,
          () => {
            ran = true;
            return Promise.resolve();
          }
        );

        expect(held.ok).toBe(false);
        expect(ran).toBe(false);
        expect(await readTemplateState(template.id)).toEqual(before);
      });
    });

    it("artifact batch move answers a template source with a missing target project exactly as a missing source", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, template } = await world();
        const missingProject = "88888888-8888-4888-8888-888888888888";

        const fromTemplate = await artifactLinksService.batchMoveArtifacts(
          organizationId,
          {
            artifactId: template.id,
            targetProjectId: missingProject,
            includeDownstream: false,
          }
        );
        const fromMissing = await artifactLinksService.batchMoveArtifacts(
          organizationId,
          {
            artifactId: MISSING_ID,
            targetProjectId: missingProject,
            includeDownstream: false,
          }
        );

        expect(fromMissing).toEqual({ ok: false, error: Status.NotFound });
        expect(fromTemplate).toEqual(fromMissing);
      });
    });

    it("artifact batch move answers a template source with NotFound and leaves its projectId", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, projectId, template } = await world();
        const before = await readTemplateState(template.id);

        const moved = await artifactLinksService.batchMoveArtifacts(
          organizationId,
          {
            artifactId: template.id,
            targetProjectId: projectId,
            includeDownstream: false,
          }
        );
        const missing = await artifactLinksService.batchMoveArtifacts(
          organizationId,
          {
            artifactId: MISSING_ID,
            targetProjectId: projectId,
            includeDownstream: false,
          }
        );

        expect(moved).toEqual({ ok: false, error: Status.NotFound });
        expect(moved).toEqual(missing);
        expect(await readTemplateState(template.id)).toEqual(before);
      });
    });

    const TEMPLATE_RANK = 7777;

    async function rankWorld() {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const projectId = await createTestProject(organizationId, user.id);
      const template = await seedTemplateRow(organizationId, user.id);
      await withDb((db) =>
        db.artifact.update({
          where: { id: template.id },
          data: { projectId, sortOrder: TEMPLATE_RANK },
        })
      );
      const peers: string[] = [];
      for (const title of ["Peer A", "Peer B"]) {
        const created = await documentService.create(organizationId, user.id, {
          projectId,
          type: DocumentType.Prd,
          title,
          content: title,
        });
        peers.push(created?.id ?? "");
      }
      return { organizationId, userId: user.id, projectId, template, peers };
    }

    it("moveArtifact on a peer leaves a template already in the project at its rank", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, projectId, template, peers } =
          await rankWorld();
        const before = await readTemplateState(template.id);

        const moved = await documentService.moveArtifact(
          projectId,
          organizationId,
          { artifactId: peers[1], position: MovePosition.Top }
        );

        expect(moved.ok).toBe(true);
        expect(before.artifact?.sortOrder).toBe(TEMPLATE_RANK);
        expect(await readTemplateState(template.id)).toEqual(before);
      });
    });

    it("moveArtifact with a template as the target answers the NotFound a missing id gets", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, projectId, template } = await rankWorld();
        const before = await readTemplateState(template.id);

        const moved = await documentService.moveArtifact(
          projectId,
          organizationId,
          { artifactId: template.id, position: MovePosition.Top }
        );
        const missing = await documentService.moveArtifact(
          projectId,
          organizationId,
          { artifactId: MISSING_ID, position: MovePosition.Top }
        );

        expect(moved.ok).toBe(false);
        expect(missing.ok).toBe(false);
        expect(JSON.stringify(moved).replaceAll(template.id, "ID")).toEqual(
          JSON.stringify(missing).replaceAll(MISSING_ID, "ID")
        );
        expect(await readTemplateState(template.id)).toEqual(before);
      });
    });

    it("bulkRankArtifacts leaves a template already in the project unchanged", async () => {
      const organizations = createCommittedTestOrganizationTracker();
      try {
        const { organizationId, userId, projectId, template, peers } =
          await rankWorld();
        organizations.track(organizationId);
        const before = await readTemplateState(template.id);
        const state = await artifactBulkRankService.getRankState(
          projectId,
          organizationId
        );

        const ranked = await artifactBulkRankService.bulkRankArtifacts(
          projectId,
          organizationId,
          {
            orderedArtifactIds: [peers[1], peers[0]],
            expectedRankEpoch: state.rankEpoch,
            source: BulkRankMutationSource.Api,
            idempotencyKey: randomUUID(),
          },
          userId
        );

        expect(ranked.ok).toBe(true);
        expect(await readTemplateState(template.id)).toEqual(before);
      } finally {
        await organizations.cleanup();
      }
    });

    it("placement answers a template source ArtifactNotFound and a peer placement leaves the template unchanged", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, userId, projectId, template, peers } =
          await rankWorld();
        const before = await readTemplateState(template.id);
        const place = async (sourceId: string) =>
          projectArtifactPlacementService.placeProjectArtifacts(
            projectId,
            organizationId,
            {
              kind: ProjectArtifactPlacementKind.Place,
              sourceArtifactIds: [sourceId],
              destinationProjectId: projectId,
              position: ProjectArtifactPlacementPosition.Before,
              targetArtifactId: peers[0],
              expectedProjectVersions: {
                [projectId]:
                  (await readProjectPlacementVersion(
                    projectId,
                    organizationId
                  )) ?? "",
              },
              idempotencyKey: randomUUID(),
              source: ProjectArtifactPlacementSource.Api,
            },
            { userId, authMethod: "session" }
          );

        const fromTemplate = await place(template.id);
        const fromMissing = await place(MISSING_ID);
        const fromPeer = await place(peers[1]);

        expect(fromTemplate.ok).toBe(false);
        expect(fromTemplate).toEqual(fromMissing);
        expect(fromPeer.ok).toBe(true);
        expect(await readTemplateState(template.id)).toEqual(before);
      });
    });

    it("an undo restore leaves a template row unchanged and restores its link rank to the snapshot value", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, projectId, template, peers } =
          await rankWorld();
        const otherProjectId = await createTestProject(
          organizationId,
          (
            await withDb((db) =>
              db.user.findFirstOrThrow({ where: { organizationId } })
            )
          ).id
        );
        const link = await withDb((db) =>
          db.artifactLink.create({
            data: {
              organizationId,
              sourceId: peers[0],
              targetId: template.id,
              linkType: LinkType.Produces,
              sortOrder: 5,
            },
          })
        );
        const before = await readTemplateState(template.id);
        const snapshot = {
          ...emptyReceiptSnapshot(),
          rankRows: [
            ...[template.id, peers[0]].map((artifactId) => ({
              artifactId,
              projectId: otherProjectId,
              parentId: null,
              sortOrder: 1,
            })),
            {
              artifactId: template.id,
              projectId: otherProjectId,
              parentId: peers[0],
              sortOrder: 99,
            },
          ],
        };

        const plan: PlacementPlan = {
          mode: "restore",
          affectedArtifactIds: [],
          affectedProjectIds: [projectId],
          beforeState: [],
          receiptBeforeState: emptyReceiptSnapshot(),
          destinationParentId: null,
          createdParentIds: new Map(),
          resultParentIds: new Map(),
          currentParentIds: new Map(),
          movedArtifactIds: [],
          sourceArtifactIds: [],
          sourceRootMappings: [],
          parentProjections: new Map(),
          placement: {
            sourceArtifactIds: [],
            destinationProjectId: projectId,
            position: ProjectArtifactPlacementPosition.Root,
          },
          rankOrders: new Map(),
          rankWrites: [],
          restoreState: snapshot,
        };
        await withDb.tx((tx) => applyPlacementPlan(tx, organizationId, plan));

        expect(await readTemplateState(template.id)).toEqual(before);
        const peer = await withDb((db) =>
          db.artifact.findUniqueOrThrow({ where: { id: peers[0] } })
        );
        expect(peer.projectId).toBe(otherProjectId);
        expect(
          (
            await withDb((db) =>
              db.artifactLink.findUniqueOrThrow({ where: { id: link.id } })
            )
          ).sortOrder
        ).toBe(99);
      });
    });

    it("placing a PRD into another project moves it but leaves a template child of it unchanged", async () => {
      await autoRollbackTransaction(async () => {
        const { organizationId, userId, projectId, template, peers } =
          await rankWorld();
        const targetProjectId = await createTestProject(organizationId, userId);
        await withDb((db) =>
          db.artifactLink.createMany({
            data: [template.id, peers[1]].map((targetId, sortOrder) => ({
              organizationId,
              sourceId: peers[0],
              targetId,
              linkType: LinkType.Produces,
              sortOrder,
            })),
          })
        );
        const before = await readTemplateState(template.id);
        const versions: Record<string, string> = {};
        for (const id of [projectId, targetProjectId]) {
          versions[id] =
            (await readProjectPlacementVersion(id, organizationId)) ?? "";
        }

        const placed =
          await projectArtifactPlacementService.placeProjectArtifacts(
            projectId,
            organizationId,
            {
              kind: ProjectArtifactPlacementKind.Place,
              sourceArtifactIds: [peers[0]],
              destinationProjectId: targetProjectId,
              position: ProjectArtifactPlacementPosition.Root,
              expectedProjectVersions: versions,
              idempotencyKey: randomUUID(),
              source: ProjectArtifactPlacementSource.Api,
            },
            { userId, authMethod: "session" }
          );

        expect(placed.ok).toBe(true);
        const response = placed.ok ? placed.value : null;
        const moved = await withDb((db) =>
          db.artifact.findMany({
            where: { id: { in: peers } },
            select: { id: true, projectId: true },
          })
        );
        expect(moved.map((row) => row.projectId)).toEqual([
          targetProjectId,
          targetProjectId,
        ]);
        expect(await readTemplateState(template.id)).toEqual(before);
        expect(response?.descendantCount).toBe(1);
        const activity = await withDb((db) =>
          db.artifactActivityEvent.findFirstOrThrow({
            where: {
              artifactId: peers[0],
              transactionId: response?.transactionId,
            },
          })
        );
        expect(activity.after).toMatchObject({ movedDescendantCount: 1 });
      });
    });
  }
);
