import { IssueStatus } from "@repo/api/src/types/document";
import { gitHubIssueStatusMappingsSchema } from "@repo/api/src/types/github-issue-status-mapping";
import {
  GitHubIssueSyncState,
  type GitHubProjectCommand,
  GitHubProjectCommandKind,
  type GitHubProjectFieldValue,
  gitHubProjectFieldValueSchema,
} from "@repo/api/src/types/github-issue-sync";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { Prisma, withDb } from "@repo/database";
import pLimit from "p-limit";
import {
  sourceVisibleIssueMirrorWhere,
  sourceVisibleProjectSql,
  sourceVisibleProjectWhere,
} from "@/lib/github/source-access";
import { jsonObjectSchema, parseJsonObject } from "@/lib/json-schema";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";
import {
  commandOperationKey,
  nativeProjectFields,
} from "./project-mutation-service";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncWorkKind } from "./work-kind";

export const githubIssueStatusMappingBatch = {
  async resolve(
    organizationId: string,
    artifactIds: readonly string[],
    status: IssueStatus
  ): Promise<NativeStatusBatch> {
    const output: NativeStatusBatch = {
      targets: [],
      failures: new Map(),
      writableStatuses: new Map(),
    };
    if (!artifactIds.length) {
      return output;
    }
    const configuration = await withDb((db) =>
      db.gitHubIssueSyncConfig.findFirst({
        where: { organizationId, enabled: true },
      })
    );
    const rules = gitHubIssueStatusMappingsSchema.parse(
      configuration?.statusMappings ?? []
    );
    if (!rules.length) {
      return output;
    }
    const byRepo = new Map(rules.map((rule) => [rule.repositoryId, rule]));
    const mirrors = await readInIdChunks(
      [...new Set(artifactIds)],
      (ids) =>
        withDb((db) =>
          db.gitHubIssueMirror.findMany({
            where: {
              organizationId,
              artifactId: { in: ids },
              AND: [sourceVisibleIssueMirrorWhere(organizationId)],
            },
            select: {
              artifactId: true,
              repositoryId: true,
              projectsComplete: true,
              statusMappingBase: true,
              projects: { select: { projectId: true } },
            },
          })
        ),
      pLimit(1)
    );
    const candidates = mirrors.filter((mirror) => {
      const rule = byRepo.get(mirror.repositoryId);
      if (!rule) {
        return false;
      }
      if (!mirror.projectsComplete) {
        output.failures.set(mirror.artifactId, Status.Conflict);
        output.writableStatuses.set(mirror.artifactId, []);
        return false;
      }
      if (
        !mirror.projects.some((project) => project.projectId === rule.projectId)
      ) {
        return false;
      }
      const allowed = Object.values(IssueStatus).filter((value) =>
        Boolean(rule.outboundOptions[value])
      );
      output.writableStatuses.set(mirror.artifactId, allowed);
      if (!rule.outboundOptions[status]) {
        output.failures.set(mirror.artifactId, Status.BadRequest);
        return false;
      }
      return true;
    });
    const byArtifact = new Map(
      candidates.map((mirror) => [
        mirror.artifactId,
        byRepo.get(mirror.repositoryId),
      ])
    );
    const ownership = await readInIdChunks(
      candidates.map((mirror) => mirror.artifactId),
      (ids) => {
        const projectIds = [
          ...new Set(
            ids
              .map((id) => byArtifact.get(id)?.projectId)
              .filter((id): id is string => Boolean(id))
          ),
        ];
        return withDb((db) =>
          db.$queryRaw<ItemOwnership[]>(Prisma.sql`
        SELECT p.project_id AS "projectId", f.provider_field_id AS "fieldId", entry.key AS "itemId", entry.value AS "artifactId",f.confirmed_values->entry.key AS "baseValue"
        FROM github_project_field_mirrors f JOIN github_project_mirrors p ON p.id=f.project_mirror_id
        CROSS JOIN LATERAL jsonb_each_text(f.item_artifact_ids) entry
        WHERE p.organization_id=${organizationId}::uuid AND f.deleted_at IS NULL
          AND p.project_id IN (${Prisma.join(projectIds.map((id) => Prisma.sql`${id}::uuid`))})
          AND entry.value IN (${Prisma.join(ids)}) AND ${sourceVisibleProjectSql(Prisma.sql`p.project_id`, organizationId)}`)
        );
      },
      pLimit(1)
    );
    const byOwner = new Map(
      ownership.map((row) => [
        `${row.artifactId}:${row.projectId}:${row.fieldId}`,
        row,
      ])
    );
    const projects = await readInIdChunks(
      [
        ...new Set(
          candidates.flatMap(
            (mirror) => byRepo.get(mirror.repositoryId)?.projectId ?? []
          )
        ),
      ],
      (ids) =>
        withDb((db) =>
          db.gitHubProjectMirror.findMany({
            where: {
              organizationId,
              projectId: { in: ids },
              project: sourceVisibleProjectWhere(organizationId),
            },
            select: {
              projectId: true,
              confirmed: true,
              observedAt: true,
              project: {
                select: { name: true, description: true, status: true },
              },
            },
          })
        ),
      pLimit(1)
    );
    const byProject = new Map(
      projects.map((project) => [project.projectId, project])
    );
    for (const mirror of candidates) {
      const rule = byRepo.get(mirror.repositoryId);
      if (!rule) {
        continue;
      }
      const ownershipRow = byOwner.get(
        `${mirror.artifactId}:${rule.projectId}:${rule.fieldId}`
      );
      const itemId = ownershipRow?.itemId;
      const project = byProject.get(rule.projectId);
      if (!(itemId && project)) {
        output.failures.set(mirror.artifactId, Status.Conflict);
        output.writableStatuses.set(mirror.artifactId, []);
        continue;
      }
      const optionId = rule.outboundOptions[status];
      if (!optionId) {
        throw new Error("Validated outbound status mapping disappeared");
      }
      const command: StatusCommand = {
        kind: GitHubProjectCommandKind.SetFieldValue,
        projectId: rule.projectId,
        itemId,
        fieldId: rule.fieldId,
        value: { singleSelectOptionId: optionId },
      };
      const baseline = parseJsonObject(mirror.statusMappingBase);
      const baseValue =
        baseline?.projectId === rule.projectId &&
        baseline.fieldId === rule.fieldId &&
        typeof baseline.optionId === "string"
          ? { singleSelectOptionId: baseline.optionId }
          : gitHubProjectFieldValueSchema
              .nullable()
              .parse(ownershipRow?.baseValue ?? null);
      output.targets.push({
        artifactId: mirror.artifactId,
        baseValue,
        command,
        observedAt: project.observedAt,
        desired: nativeProjectFields(project.project),
        base: jsonObjectSchema.parse(project.confirmed),
      });
    }
    return output;
  },
  enqueueResolved(
    organizationId: string,
    actorId: string,
    targets: NativeStatusTarget[]
  ): Promise<Result<void>> {
    return withDb.tx(async () => {
      if (!targets.length) {
        return Result.ok(undefined);
      }
      const actor = await withDb((db) =>
        db.user.findFirst({
          where: { id: actorId, organizationId, active: true },
          select: { id: true },
        })
      );
      if (!actor) {
        return Result.err(Status.Forbidden);
      }
      await githubSyncRequestQueue.enqueueLatestMany(
        organizationId,
        targets.map((target) => ({
          subjectKey: `project:${target.command.projectId}`,
          operationKey: commandOperationKey(
            target.command,
            actorId,
            target.observedAt
          ),
          kind: GitHubSyncWorkKind.PublishProject,
          actorId,
          payload: {
            artifactId: target.artifactId,
            baseValue: target.baseValue,
            command: target.command,
            desired: target.desired,
            base: target.base,
          },
        }))
      );
      await readInIdChunks(
        [...new Set(targets.map((target) => target.command.projectId))],
        (ids) =>
          withDb(async (db) => {
            await db.gitHubProjectMirror.updateMany({
              where: {
                organizationId,
                projectId: { in: ids },
                state: { not: GitHubIssueSyncState.Conflict },
              },
              data: { state: GitHubIssueSyncState.Pending },
            });
            return [];
          }),
        pLimit(1)
      );
      return Result.ok(undefined);
    });
  },
  enqueue(
    organizationId: string,
    artifactIds: readonly string[],
    actorId: string,
    status: IssueStatus
  ): Promise<Result<void>> {
    return withDb.tx(async () => {
      const resolved = await githubIssueStatusMappingBatch.resolve(
        organizationId,
        artifactIds,
        status
      );
      const failure = resolved.failures.values().next().value;
      if (failure) {
        return Result.err(failure);
      }
      return githubIssueStatusMappingBatch.enqueueResolved(
        organizationId,
        actorId,
        resolved.targets
      );
    });
  },
};

type ItemOwnership = {
  baseValue?: Prisma.JsonValue;
  projectId: string;
  fieldId: string;
  itemId: string;
  artifactId: string;
};
type StatusCommand = Extract<
  GitHubProjectCommand,
  { kind: typeof GitHubProjectCommandKind.SetFieldValue }
>;
export type NativeStatusTarget = {
  artifactId: string;
  command: StatusCommand;
  baseValue?: GitHubProjectFieldValue | null;
  observedAt: Date;
  desired: ReturnType<typeof nativeProjectFields>;
  base: Prisma.InputJsonObject;
};
export type NativeStatusBatch = {
  targets: NativeStatusTarget[];
  failures: Map<string, StatusCode>;
  writableStatuses: Map<string, IssueStatus[]>;
};
