import { githubIssueStatusTransition } from "@repo/api/src/types/github-issue-status";
import {
  type GitHubIssueStatusMapping,
  gitHubIssueStatusMappingsSchema,
} from "@repo/api/src/types/github-issue-status-mapping";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { NotificationType } from "@repo/api/src/types/notification";
import { type GitHubSyncRequest, Prisma, withDb } from "@repo/database";
import { z } from "zod";
import { blockedDependentUnblockService } from "@/app/documents/blocked-dependent-unblock-service";
import {
  documentService,
  indexDocumentProjection,
} from "@/app/documents/document-service";
import { githubSyncNotificationService } from "@/app/notifications/service/github-sync-events";
import {
  sourceVisibleArtifactSql,
  sourceVisibleProjectSql,
  sourceVisibleProjectWhere,
} from "@/lib/github/source-access";
import { claimGenerationFence } from "./claim-fence";
import { lockClaim } from "./project-field-items";
import { githubSyncRequestQueue } from "./request-queue";
import { githubIssueStatusMappingService } from "./status-mapping-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const requestSchema = z.object({
  repositoryId: z.uuid(),
  projectId: z.uuid(),
  fieldId: z.string().min(1),
});

export const githubIssueStatusMappingWorker = {
  async refresh(organizationId: string, projectId?: string) {
    const configuration = await withDb((db) =>
      db.gitHubIssueSyncConfig.findFirst({
        where: { organizationId, enabled: true },
      })
    );
    if (!configuration) {
      return;
    }
    const rules = gitHubIssueStatusMappingsSchema.parse(
      configuration.statusMappings
    );
    await githubSyncRequestQueue.enqueueLatestMany(
      organizationId,
      rules
        .filter((rule) => !projectId || rule.projectId === projectId)
        .map((rule) => ({
          subjectKey: rule.repositoryId,
          operationKey: `status-mapping:${rule.repositoryId}:${rule.projectId}:${rule.fieldId}`,
          kind: GitHubSyncWorkKind.StatusMapping,
          payload: {
            repositoryId: rule.repositoryId,
            projectId: rule.projectId,
            fieldId: rule.fieldId,
          },
        }))
    );
  },
  async execute(claim: GitHubSyncRequest) {
    const input = requestSchema.parse(claim.payload);
    const changed = await withDb.tx(async (db) => {
      const authority = await db.gitHubProjectMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          projectId: input.projectId,
          project: sourceVisibleProjectWhere(claim.organizationId),
        },
        select: { nodeId: true },
      });
      if (authority) {
        await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-project:${claim.organizationId}:${authority.nodeId}`}, 0::bigint))`;
      }
      const projects = await db.$queryRaw<
        { id: string; complete: boolean; fieldExists: boolean }[]
      >(Prisma.sql`
        SELECT p.id,
          (p.source#>>'{fields,pageInfo,hasNextPage}'='false' AND p.source#>>'{items,pageInfo,hasNextPage}'='false' AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(p.source#>'{items,nodes}') pending_item WHERE pending_item#>>'{fieldValues,pageInfo,hasNextPage}' IS DISTINCT FROM 'false')) AS complete,
          EXISTS (SELECT 1 FROM jsonb_array_elements(p.source#>'{fields,nodes}') f WHERE f->>'id'=${input.fieldId}) AS "fieldExists"
        FROM github_project_mirrors p WHERE p.organization_id=${claim.organizationId}::uuid AND p.project_id=${input.projectId}::uuid
          AND ${sourceVisibleProjectSql(Prisma.sql`p.project_id`, claim.organizationId)}`);
      if (!(await lockClaim(db, claim))) {
        return [];
      }
      const configuration = await db.gitHubIssueSyncConfig.findFirst({
        where: { organizationId: claim.organizationId, enabled: true },
      });
      const rule = gitHubIssueStatusMappingsSchema
        .parse(configuration?.statusMappings ?? [])
        .find(
          (candidate) =>
            candidate.repositoryId === input.repositoryId &&
            candidate.projectId === input.projectId &&
            candidate.fieldId === input.fieldId
        );
      if (!rule) {
        await githubSyncRequestQueue.settle(claim);
        return [];
      }
      const project = projects[0];
      if (!project?.complete) {
        await githubSyncRequestQueue.reschedule(
          claim,
          GitHubSyncRequestReason.StatusMappingSourcePending,
          30
        );
        return [];
      }
      if (!project.fieldExists) {
        await db.gitHubIssueMirror.updateMany({
          where: {
            organizationId: claim.organizationId,
            repositoryId: rule.repositoryId,
            projects: { some: { id: project.id } },
            state: { not: GitHubIssueSyncState.Conflict },
          },
          data: { state: GitHubIssueSyncState.Unavailable },
        });
        await githubSyncRequestQueue.reschedule(
          claim,
          GitHubSyncRequestReason.StatusMappingFieldUnavailable,
          300
        );
        return [];
      }
      const revision = githubIssueStatusMappingService.revision(rule);
      const rows = await db.$queryRaw<StatusRow[]>(Prisma.sql`
        SELECT i.artifact_id AS "artifactId", v->>'optionId' AS "optionId", p.observed_at AS "observedAt",
          i.status_mapping_base->>'mappingRevision' AS "mappingRevision", a.status AS "previousStatus"
        FROM github_project_mirrors p
        CROSS JOIN LATERAL jsonb_array_elements(p.source#>'{items,nodes}') item
        CROSS JOIN LATERAL jsonb_array_elements(item#>'{fieldValues,nodes}') v
        JOIN github_issue_mirrors i ON i.node_id=item#>>'{content,id}' AND i.organization_id=p.organization_id
        JOIN artifacts a ON a.id=i.artifact_id AND a.organization_id=i.organization_id
        WHERE p.organization_id=${claim.organizationId}::uuid AND p.id=${project.id}::uuid AND i.repository_id=${rule.repositoryId}::uuid AND v#>>'{field,id}'=${rule.fieldId} AND v->>'optionId' IS NOT NULL
          AND ${sourceVisibleArtifactSql(Prisma.sql`i.artifact_id`, claim.organizationId)}
          AND CASE WHEN ${JSON.stringify(rule.optionStatuses)}::jsonb ? (v->>'optionId') THEN
            (i.status_mapping_base->>'projectId' IS DISTINCT FROM ${rule.projectId}
             OR i.status_mapping_base->>'fieldId' IS DISTINCT FROM ${rule.fieldId}
             OR i.status_mapping_base->>'optionId' IS DISTINCT FROM v->>'optionId'
             OR i.status_mapping_base->>'status' IS DISTINCT FROM (${JSON.stringify(rule.optionStatuses)}::jsonb ->> (v->>'optionId'))
             OR i.status_mapping_base->>'mappingRevision' IS DISTINCT FROM ${revision}
             OR i.status_mapping_base ? 'unsupportedOptionId')
          ELSE i.status_mapping_base->>'unsupportedOptionId' IS DISTINCT FROM v->>'optionId' END
        ORDER BY i.artifact_id LIMIT ${statusMappingBatchSize}`);
      const changedIds: string[] = [];
      for (const row of rows) {
        if (await applyStatusRow(claim.organizationId, rule, row, revision)) {
          changedIds.push(row.artifactId);
        }
      }
      if (rows.length === statusMappingBatchSize) {
        await db.gitHubSyncRequest.updateMany({
          where: claimGenerationFence(claim),
          data: { claimedAt: null, nextAttemptAt: new Date() },
        });
      } else {
        await githubSyncRequestQueue.settle(claim);
      }
      return changedIds;
    });
    if (changed.length) {
      await blockedDependentUnblockService.resolveBlocksForChangedArtifacts({
        organizationId: claim.organizationId,
        changedArtifactIds: changed,
      });
    }
    for (const id of changed) {
      const document = await documentService.findByIdSimple(
        id,
        claim.organizationId
      );
      if (document) {
        indexDocumentProjection(document, undefined);
      }
    }
  },
};

type StatusRow = {
  artifactId: string;
  optionId: string;
  observedAt: Date;
  mappingRevision: string | null;
  previousStatus: string;
};

async function applyStatusRow(
  organizationId: string,
  rule: GitHubIssueStatusMapping,
  row: StatusRow,
  revision: string
) {
  const changed = await githubIssueStatusMappingService.observeProjectOption({
    organizationId,
    projectId: rule.projectId,
    fieldId: rule.fieldId,
    artifactId: row.artifactId,
    optionId: row.optionId,
  });
  if (!changed) {
    return false;
  }
  const status = rule.optionStatuses[row.optionId];
  if (!status) {
    throw new Error("Mapped status changed without a valid option mapping");
  }
  await withDb((db) =>
    githubSyncNotificationService.activity(db, {
      organizationId,
      artifactId: row.artifactId,
      eventKey: `${rule.projectId}:${rule.fieldId}:${row.observedAt.toISOString()}:${row.optionId}`,
      type: NotificationType.ArtifactStatusChange,
      occurredAt: row.observedAt,
      isInitialImport: row.mappingRevision !== revision,
      isEcho: false,
      payload: {
        snippet: githubIssueStatusTransition(row.previousStatus, status),
      },
    })
  );
  return true;
}

const statusMappingBatchSize = 4;
