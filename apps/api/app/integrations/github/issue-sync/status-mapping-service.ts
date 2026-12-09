import { createHash } from "node:crypto";
import { stableStringify } from "@closedloop-ai/loops-api/stable-stringify";
import {
  ArtifactActivityAction,
  ArtifactActivityActorType,
  buildStatusChangeSnapshots,
} from "@repo/api/src/types/artifact-activity";
import { type ArtifactStatus, IssueStatus } from "@repo/api/src/types/document";
import { statusFromGitHubIssue } from "@repo/api/src/types/github-issue-status";
import {
  type GitHubIssueStatusMapping,
  gitHubIssueStatusMappingsSchema,
  mappedProjectStatus,
} from "@repo/api/src/types/github-issue-status-mapping";
import {
  GitHubIssueSyncState,
  GitHubProjectCustomFieldType,
} from "@repo/api/src/types/github-issue-sync";
import {
  GitHubInstallationStatus,
  type GitHubIssueMirror,
  Prisma,
  withDb,
} from "@repo/database";
import pLimit from "p-limit";
import { z } from "zod";
import { artifactActivityService } from "@/app/documents/artifact-activity-service";
import { lockDocumentRows } from "@/app/documents/document-row-lock";
import {
  sourceVisibleIssueMirrorWhere,
  sourceVisibleProjectSql,
  sourceVisibleProjectWhere,
} from "@/lib/github/source-access";
import { jsonObjectSchema } from "@/lib/json-schema";
import { readInIdChunks } from "@/lib/session-pr-links-chunking";
import { isRecord } from "@/lib/type-guards";
import { mergeGitHubFields } from "./merge";
import { githubIssueStatusMappingBatch } from "./status-mapping-batch";

export const githubIssueStatusMappingService = {
  revision(rule: GitHubIssueStatusMapping) {
    return createHash("sha256")
      .update(
        stableStringify({
          repositoryId: rule.repositoryId,
          projectId: rule.projectId,
          fieldId: rule.fieldId,
          optionStatuses: rule.optionStatuses,
        })
      )
      .digest("hex");
  },
  async validate(organizationId: string, input: unknown) {
    const parsed = gitHubIssueStatusMappingsSchema.safeParse(input);
    if (!parsed.success) {
      return false;
    }
    const repositories = await readInIdChunks(
      parsed.data.map((rule) => rule.repositoryId),
      (ids) =>
        withDb((db) =>
          db.gitHubInstallationRepository.findMany({
            where: {
              id: { in: ids },
              removedAt: null,
              installation: {
                organizationId,
                status: GitHubInstallationStatus.ACTIVE,
              },
            },
            select: { id: true },
          })
        ),
      pLimit(1)
    );
    const allowed = new Set(repositories.map((repository) => repository.id));
    const projects = await readInIdChunks(
      [...new Set(parsed.data.map((rule) => rule.projectId))],
      (ids) =>
        withDb((db) =>
          db.$queryRaw<{ projectId: string; fields: unknown }[]>(
            Prisma.sql`SELECT project_id AS "projectId", source->'fields'->'nodes' AS fields FROM github_project_mirrors authority WHERE organization_id=${organizationId}::uuid AND ${sourceVisibleProjectSql(Prisma.sql`authority.project_id`, organizationId)} AND project_id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})`
          )
        ),
      pLimit(1)
    );
    const byProject = new Map(
      projects.map((project) => [project.projectId, project])
    );
    for (const rule of parsed.data) {
      if (!allowed.has(rule.repositoryId)) {
        return false;
      }
      const context = byProject.get(rule.projectId);
      if (!(context && Array.isArray(context.fields))) {
        return false;
      }
      const field = context.fields.find(
        (value) => isRecord(value) && value.id === rule.fieldId
      );
      if (
        !(
          isRecord(field) &&
          field.dataType === GitHubProjectCustomFieldType.SingleSelect &&
          Array.isArray(field.options)
        )
      ) {
        return false;
      }
      const ids = new Set(
        field.options.filter(isRecord).map((option) => option.id)
      );
      if (
        Object.keys(rule.optionStatuses).length !== ids.size ||
        Object.keys(rule.optionStatuses).some((id) => !ids.has(id))
      ) {
        return false;
      }
    }
    return true;
  },

  determineSource(input: {
    source: { state: string; stateReason?: string | null; status?: unknown };
    previous?: { state: string; status?: unknown };
    prior?: IssueStatus;
    repositoryId: string;
    mappings: unknown;
    baseline: unknown;
  }): StatusMappingResolution {
    const rule = gitHubIssueStatusMappingsSchema
      .parse(input.mappings)
      .find((value) => value.repositoryId === input.repositoryId);
    const baseline = readStatusBaseline(input.baseline);
    const fallback = statusFromGitHubIssue(
      input.source,
      input.prior,
      input.previous
    );
    if (
      input.source.state === "closed" &&
      input.source.stateReason &&
      !["completed", "not_planned", "duplicate"].includes(
        input.source.stateReason
      )
    ) {
      return { status: fallback, unavailable: true };
    }
    if (
      input.source.state === "closed" ||
      !rule ||
      !baseline ||
      baseline.projectId !== rule.projectId ||
      baseline.fieldId !== rule.fieldId
    ) {
      return { status: fallback };
    }
    const base = baseline;
    const reopened =
      input.previous?.state === "closed" && input.source.state === "open";
    if (reopened && terminal(base.status)) {
      return {
        status: fallback,
        baseline: { ...base, ignoredWhileOpen: true },
      };
    }
    if (base.unsupportedOptionId) {
      return { status: input.prior ?? fallback, unavailable: true };
    }
    if (base.ignoredWhileOpen) {
      return { status: input.prior ?? fallback };
    }
    const mapped = mappedProjectStatus(rule, base.optionId);
    if (!mapped) {
      return { status: input.prior ?? fallback };
    }
    if (
      mapped !== base.status &&
      (!input.prior || input.prior === base.status)
    ) {
      return {
        status: mapped,
        baseline: {
          ...base,
          status: mapped,
          ignoredWhileOpen: false,
          mappingRevision: this.revision(rule),
        },
        mappingOnlyChange: true,
      };
    }
    return { status: input.prior ?? mapped };
  },

  observeProjectOption(input: ProjectStatusInput) {
    return withDb.tx(async (db) => {
      const mirror = await db.gitHubIssueMirror.findFirst({
        where: {
          artifactId: input.artifactId,
          organizationId: input.organizationId,
          AND: [sourceVisibleIssueMirrorWhere(input.organizationId)],
          projects: {
            some: {
              projectId: input.projectId,
              organizationId: input.organizationId,
              project: sourceVisibleProjectWhere(input.organizationId),
            },
          },
          organization: { githubIssueSyncConfig: { enabled: true } },
        },
        include: {
          artifact: { select: { status: true } },
          organization: { select: { githubIssueSyncConfig: true } },
        },
      });
      if (!mirror) {
        return false;
      }
      const rules = gitHubIssueStatusMappingsSchema.parse(
        mirror.organization.githubIssueSyncConfig?.statusMappings ?? []
      );
      const rule = rules.find(
        (value) =>
          value.repositoryId === mirror.repositoryId &&
          value.projectId === input.projectId &&
          value.fieldId === input.fieldId
      );
      if (!rule) {
        return false;
      }
      const mapped = mappedProjectStatus(rule, input.optionId);
      if (
        !(await lockDocumentRows(db, [input.artifactId], input.organizationId))
          .length
      ) {
        return false;
      }
      await db.$queryRaw`SELECT id FROM github_issue_mirrors WHERE id=${mirror.id}::uuid AND organization_id=${input.organizationId}::uuid FOR UPDATE`;
      const current = await db.gitHubIssueMirror.findFirst({
        where: { id: mirror.id, organizationId: input.organizationId },
        include: { artifact: { select: { status: true } } },
      });
      if (!current) {
        return false;
      }
      if (!mapped) {
        const previous = readStatusBaseline(current.statusMappingBase);
        await db.gitHubIssueMirror.updateMany({
          where: { id: current.id, organizationId: input.organizationId },
          data: {
            statusMappingBase: {
              projectId: input.projectId,
              fieldId: input.fieldId,
              optionId: input.optionId,
              status:
                previous?.status ??
                z.enum(IssueStatus).parse(current.artifact.status),
              unsupportedOptionId: input.optionId,
              mappingRevision: this.revision(rule),
            },
            ...(current.state === GitHubIssueSyncState.Conflict
              ? {}
              : { state: GitHubIssueSyncState.Unavailable }),
          },
        });
        return false;
      }
      const observation = reconcileProjectStatus(
        current,
        input,
        mapped,
        this.revision(rule)
      );
      if (!observation) {
        return false;
      }
      if (observation.changed) {
        await db.artifact.updateMany({
          where: { id: input.artifactId, organizationId: input.organizationId },
          data: { status: observation.status },
        });
        await artifactActivityService.recordActivityEvent(
          {
            organizationId: input.organizationId,
            artifactId: input.artifactId,
            actorType: ArtifactActivityActorType.System,
            actorId: null,
            action: ArtifactActivityAction.StatusChange,
            ...buildStatusChangeSnapshots({
              before: current.artifact.status,
              after: observation.status,
            }),
          },
          db
        );
      }
      await db.gitHubIssueMirror.updateMany({
        where: { id: current.id, organizationId: input.organizationId },
        data: observation.data,
      });
      return observation.changed;
    });
  },

  enqueueNative(
    organizationId: string,
    artifactId: string,
    actorId: string,
    status: IssueStatus
  ) {
    return githubIssueStatusMappingBatch.enqueue(
      organizationId,
      [artifactId],
      actorId,
      status
    );
  },
  resolveNativeBatch: githubIssueStatusMappingBatch.resolve,
  enqueueNativeBatch: githubIssueStatusMappingBatch.enqueue,
  enqueueResolvedNativeBatch: githubIssueStatusMappingBatch.enqueueResolved,
};

function terminal(status: IssueStatus) {
  return status === IssueStatus.Done || status === IssueStatus.Canceled;
}

const statusMappingBaseSchema = z.union([
  z.object({
    projectId: z.uuid(),
    fieldId: z.string().min(1),
    optionId: z.string().min(1),
    status: z.enum(IssueStatus),
    ignoredWhileOpen: z.boolean().optional(),
    mappingRevision: z.string().min(1).optional(),
    unsupportedOptionId: z.string().min(1).optional(),
  }),
  z.strictObject({}).transform(() => undefined),
  z.undefined(),
]);

function readStatusBaseline(value: unknown) {
  return statusMappingBaseSchema.parse(value);
}

type ProjectStatusInput = {
  organizationId: string;
  projectId: string;
  fieldId: string;
  artifactId: string;
  optionId: string;
};

function reconcileProjectStatus(
  current: GitHubIssueMirror & { artifact: { status: string } },
  input: ProjectStatusInput,
  mapped: IssueStatus,
  revision: string
) {
  const prior = z.enum(IssueStatus).parse(current.artifact.status);
  const previous = readStatusBaseline(current.statusMappingBase);
  if (
    previous &&
    previous.projectId === input.projectId &&
    previous.fieldId === input.fieldId &&
    previous.optionId === input.optionId &&
    previous.status === mapped &&
    previous.mappingRevision === revision &&
    !previous.unsupportedOptionId
  ) {
    return undefined;
  }
  const source = isRecord(current.source) ? current.source : {};
  let status: IssueStatus = mapped;
  if (source.state === "closed") {
    status = statusFromGitHubIssue(
      {
        state: "closed",
        stateReason:
          typeof source.state_reason === "string" ? source.state_reason : null,
      },
      prior
    ) as IssueStatus;
  }
  const confirmed = jsonObjectSchema.parse(current.confirmed);
  const baseStatus = previous ? previous.status : confirmed.status;
  const merged = mergeGitHubFields(
    { status: baseStatus },
    { status: prior },
    { status }
  );
  const conflict = Object.keys(merged.conflicts).length > 0;
  const conflicts = Object.fromEntries(
    Object.entries(jsonObjectSchema.parse(current.conflict ?? {})).filter(
      ([field]) => field !== "status"
    )
  );
  Object.assign(conflicts, merged.conflicts);
  const hasConflicts = Object.keys(conflicts).length > 0;
  return {
    changed: !conflict && merged.merged.status !== prior,
    status,
    data: {
      statusMappingBase: {
        projectId: input.projectId,
        fieldId: input.fieldId,
        optionId: input.optionId,
        status: mapped,
        mappingRevision: revision,
      },
      confirmed: { ...confirmed, status },
      conflict: hasConflicts ? conflicts : Prisma.DbNull,
      ...(hasConflicts ? { state: GitHubIssueSyncState.Conflict } : {}),
      ...(!hasConflicts &&
      (previous?.unsupportedOptionId ||
        current.state === GitHubIssueSyncState.Conflict)
        ? { state: GitHubIssueSyncState.Pending }
        : {}),
    },
  };
}

type StatusMappingResolution = {
  status: ArtifactStatus;
  baseline?: Exclude<z.infer<typeof statusMappingBaseSchema>, undefined>;
  unavailable?: boolean;
  mappingOnlyChange?: boolean;
};
