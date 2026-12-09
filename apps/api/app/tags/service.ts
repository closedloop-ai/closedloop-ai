import type { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ArtifactFieldEditOutcome,
  type ArtifactFieldEditReceiptContext,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import { AuditAction } from "@repo/api/src/types/audit";
import type {
  CreateTagInput,
  TagEntityType as TagEntityTypeValue,
  TagListPage,
  UpdateTagInput,
} from "@repo/api/src/types/tag";
import {
  TAG_COLORS,
  TAG_LIST_DEFAULT_LIMIT,
  TagEntityType,
} from "@repo/api/src/types/tag";
import { Prisma, withDb } from "@repo/database";
import { waitUntil } from "@vercel/functions";
import { dispatchSingleArtifactMutationAudits } from "@/app/audit/single-artifact-mutation-audit";
import { githubIssueMutationService } from "@/app/integrations/github/issue-sync/issue-mutation-service";
import { scheduleGitHubIssueSync } from "@/app/integrations/github/issue-sync/schedule";
import type { ActivityActor } from "@/lib/artifact-activity-capture";
import { basicUserSelect, getPrismaErrorCode } from "@/lib/db-utils";
import {
  reconcileLinkedPullRequestLabelsForArtifact,
  reconcileLinkedPullRequestLabelsForArtifacts,
} from "@/lib/github/artifact-tag-label-reconciliation";
import { fieldsThatMoved } from "@/lib/operation-receipts/changed-fields";
import {
  type RecordWriteInTransaction,
  writeInShape,
  writeRecorded,
} from "@/lib/record-write-in-transaction";
import { escapeSqlLikeLiteral } from "@/lib/sql-like";
import {
  captureSingleTagReceipt,
  emitSingleTagAnalytics,
  isReceiptArtifactType,
} from "./artifact-tag-field-edit-side-effects";
import type { RecordBatchTagReceipt } from "./batch-tag-locks";
import { isDuplicateArtifactTagRelationViolation } from "./tag-relation-unique-violation";

export class DuplicateNameError extends Error {
  constructor(name: string) {
    super(`A tag named "${name}" already exists in this organization.`);
    this.name = "DuplicateNameError";
  }
}

const TAG_INCLUDE = {
  createdBy: basicUserSelect,
  _count: {
    select: {
      tagProjects: true,
      tagArtifacts: true,
    },
  },
} as const;

export const tagService = {
  findByOrg(organizationId: string) {
    return withDb((db) =>
      db.tag.findMany({
        where: { organizationId },
        include: TAG_INCLUDE,
        orderBy: { name: "asc" },
      })
    );
  },

  findManyByOrg(organizationId: string, query: TagListReadQuery) {
    const take = query.limit ?? TAG_LIST_DEFAULT_LIMIT;
    return withDb((db) =>
      db.tag.findMany({
        where: buildTagListWhere(organizationId, query.search),
        include: TAG_INCLUDE,

        orderBy: { name: "asc" },
        take,
        ...(query.offset === undefined ? {} : { skip: query.offset }),
      })
    );
  },

  findPageByOrg(organizationId: string, query: TagListReadQuery) {
    const take = query.limit ?? TAG_LIST_DEFAULT_LIMIT;
    const skip = query.offset ?? 0;
    return withDb.tx(
      async () => {
        const where = buildTagListWhere(organizationId, query.search);
        const items = await withDb((db) =>
          db.tag.findMany({
            where,
            include: TAG_INCLUDE,
            orderBy: { name: "asc" },
            take,
            skip,
          })
        );
        const total = await withDb((db) => db.tag.count({ where }));
        return {
          items,
          total,
          hasMore: skip + items.length < total,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );
  },

  async findByExactName(
    organizationId: string,
    name: string
  ): Promise<ExactNameTagRow | null> {
    const rows = await withDb((db) =>
      db.$queryRaw<ExactNameTagRow[]>(Prisma.sql`
        SELECT id,
               organization_id AS "organizationId",
               name,
               color,
               created_by_id   AS "createdById",
               created_at      AS "createdAt",
               updated_at      AS "updatedAt"
        FROM tags
        WHERE organization_id = ${organizationId}::uuid
          AND lower(name) = lower(${name})
        LIMIT 1
      `)
    );
    return rows[0] ?? null;
  },

  async create(
    organizationId: string,
    userId: string,
    input: CreateTagInput,

    recordWrite?: RecordWriteInTransaction<{ id: string }>,

    seedId?: string
  ) {
    const existing = await withDb((db) =>
      db.tag.findFirst({
        where: {
          organizationId,
          name: { equals: input.name, mode: "insensitive" },
        },
        select: { id: true },
      })
    );
    if (existing) {
      throw new DuplicateNameError(input.name);
    }

    const color = input.color ?? (await pickDefaultColor(organizationId));

    try {
      return await writeRecorded(
        recordWrite,
        () =>
          withDb((db) =>
            db.tag.create({
              data: {
                ...(seedId === undefined ? {} : { id: seedId }),
                organizationId,
                createdById: userId,
                name: input.name,
                color,
              },
              include: TAG_INCLUDE,
            })
          ),
        (tag) => tag
      );
    } catch (error) {
      if (getPrismaErrorCode(error) === "P2002") {
        throw new DuplicateNameError(input.name);
      }
      throw error;
    }
  },

  async update(
    id: string,
    organizationId: string,
    input: UpdateTagInput,

    recordWrite?: RecordWriteInTransaction<{ changedFields: string[] }>
  ) {
    if (input.name) {
      const existing = await withDb((db) =>
        db.tag.findFirst({
          where: {
            organizationId,
            name: { equals: input.name, mode: "insensitive" },
            id: { not: id },
          },
          select: { id: true },
        })
      );
      if (existing) {
        throw new DuplicateNameError(input.name);
      }
    }

    try {
      return await writeInShape(recordWrite, {
        unrecorded: () =>
          withDb((db) =>
            db.tag.update({
              where: { id, organizationId },
              data: {
                ...(input.name === undefined ? {} : { name: input.name }),
                ...(input.color === undefined ? {} : { color: input.color }),
              },
              include: TAG_INCLUDE,
            })
          ),
        recorded: (record) =>
          withDb.tx(async (tx) => {
            const previous = await tx.tag.findFirst({
              where: { id, organizationId },
              select: { name: true, color: true },
            });
            const tag = await tx.tag.update({
              where: { id, organizationId },
              data: {
                ...(input.name === undefined ? {} : { name: input.name }),
                ...(input.color === undefined ? {} : { color: input.color }),
              },
              include: TAG_INCLUDE,
            });
            await record(tx, {
              changedFields: fieldsThatMoved(
                TAG_DEFINITION_FIELDS,
                input,
                previous ?? {},
                tag
              ),
            });
            return tag;
          }),
      });
    } catch (error) {
      if (getPrismaErrorCode(error) === "P2025") {
        throw new EntityNotFoundError("Tag", id);
      }
      if (getPrismaErrorCode(error) === "P2002") {
        throw new DuplicateNameError(input.name ?? "");
      }
      throw error;
    }
  },

  async delete(
    id: string,
    organizationId: string,

    recordWrite?: RecordWriteInTransaction<{ id: string }>
  ) {
    try {
      await writeRecorded(
        recordWrite,
        () => withDb((db) => db.tag.delete({ where: { id, organizationId } })),
        () => ({ id })
      );
    } catch (error) {
      if (getPrismaErrorCode(error) === "P2025") {
        throw new EntityNotFoundError("Tag", id);
      }
      throw error;
    }
  },

  async applyTag(
    tagId: string,
    entityType: TagEntityTypeValue,
    entityId: string,
    organizationId: string,
    actor: ActivityActor,
    context?: ArtifactFieldEditReceiptContext,

    recordApplied?: RecordWriteInTransaction<{ tagId: string }>
  ): Promise<boolean> {
    let receiptArtifactType: ArtifactType | null = null;
    try {
      const appliedToArtifact = await withDb.tx(async (tx) => {
        await validateTagOwnership(tagId, organizationId);
        const artifactType = await validateEntityExists(
          entityType,
          entityId,
          organizationId
        );
        receiptArtifactType = artifactType;

        switch (entityType) {
          case TagEntityType.Project:
            await withDb((db) =>
              db.tagProject.create({
                data: { tagId, projectId: entityId },
                select: { id: true },
              })
            );
            break;
          case TagEntityType.Artifact:
            await withDb((db) =>
              db.tagArtifact.create({
                data: { tagId, artifactId: entityId },
                select: { id: true },
              })
            );
            if (isReceiptArtifactType(artifactType)) {
              await captureSingleTagReceipt({
                tx,
                organizationId,
                artifactId: entityId,
                actor,
                before: null,
                after: tagId,
                ...(context === undefined ? {} : { context }),
              });
            }
            break;
          default:
            throw new Error(`Unknown entity type: ${entityType as string}`);
        }
        if (entityType === TagEntityType.Artifact) {
          await githubIssueMutationService.enqueue(
            organizationId,
            entityId,
            actor.userId
          );
        }
        await recordApplied?.(tx, { tagId });
        return entityType === TagEntityType.Artifact;
      });
      if (appliedToArtifact) {
        dispatchSingleArtifactMutationAudits({
          organizationId,
          userId: actor.userId,
          changes: [
            {
              action: AuditAction.ArtifactTagApplied,
              objectId: entityId,
              tagId,
            },
          ],
        });
      }
    } catch (error) {
      const isDuplicateTag =
        entityType === TagEntityType.Artifact
          ? isDuplicateArtifactTagRelationViolation(error)
          : getPrismaErrorCode(error) === "P2002";
      if (isDuplicateTag) {
        scheduleArtifactPullRequestLabelReconciliation(
          entityType,
          entityId,
          organizationId
        );
        if (isReceiptArtifactType(receiptArtifactType)) {
          emitSingleTagAnalytics({
            organizationId,
            actor,
            context,
            result: ArtifactFieldEditOutcome.NoChange,
            before: tagId,
            after: tagId,
          });
        }
        return false;
      }

      if (getPrismaErrorCode(error) === "P2003") {
        throw new EntityNotFoundError(entityType, entityId);
      }
      throw error;
    }

    scheduleGitHubIssueSync(organizationId);
    scheduleArtifactPullRequestLabelReconciliation(
      entityType,
      entityId,
      organizationId
    );
    if (isReceiptArtifactType(receiptArtifactType)) {
      emitSingleTagAnalytics({
        organizationId,
        actor,
        context,
        result: ArtifactFieldEditOutcome.Committed,
        before: null,
        after: tagId,
      });
    }

    return true;
  },

  async batchApplyTag(
    tagId: string,

    _entityType: typeof TagEntityType.Artifact,
    entityIds: string[],
    organizationId: string,
    recordReceipt?: RecordBatchTagReceipt
  ) {
    await validateTagOwnership(tagId, organizationId);

    const uniqueIds = [...new Set(entityIds)];

    const existing = await withDb((db) =>
      db.artifact.findMany({
        where: {
          id: { in: uniqueIds },
          organizationId,
        },
        select: { id: true },
      })
    );
    if (existing.length !== uniqueIds.length) {
      const foundIds = new Set(existing.map((e) => e.id));
      const missing = uniqueIds.filter((id) => !foundIds.has(id));
      throw new EntityNotFoundError("Artifact", missing.join(", "));
    }

    const newlyTaggedIds = await withDb.tx(async (tx) => {
      const inserted = await tx.tagArtifact.createManyAndReturn({
        data: uniqueIds.map((entityId) => ({
          tagId,
          artifactId: entityId,
        })),
        skipDuplicates: true,
        select: { artifactId: true },
      });
      const ids = inserted.map((row) => row.artifactId);
      await recordReceipt?.(
        tx,
        ids,
        existing.map((artifact) => artifact.id)
      );
      return ids;
    });
    const appliedCount = newlyTaggedIds.length;

    await reconcileLinkedPullRequestLabelsForArtifacts({
      organizationId,
      artifactIds: uniqueIds,
    });

    return { appliedCount, newlyTaggedIds };
  },

  async removeTag(
    tagId: string,
    entityType: TagEntityTypeValue,
    entityId: string,
    organizationId: string,
    actor: ActivityActor,
    context?: ArtifactFieldEditReceiptContext,

    recordRemoved?: RecordWriteInTransaction<{ removed: boolean }>
  ): Promise<boolean> {
    await validateTagOwnership(tagId, organizationId);
    let removedFromArtifact = false;

    let removedFromProject = false;
    switch (entityType) {
      case TagEntityType.Project: {
        const removed = await writeRecorded(
          recordRemoved,
          () =>
            withDb((db) =>
              db.tagProject.deleteMany({
                where: { tagId, projectId: entityId },
              })
            ),
          (deleted) => ({ removed: deleted.count > 0 })
        );
        removedFromProject = removed.count > 0;
        break;
      }
      case TagEntityType.Artifact: {
        let removedCount = 0;
        let receiptArtifactType: ArtifactType | null = null;
        removedFromArtifact = await withDb.tx(async (tx) => {
          const artifact = await tx.artifact.findFirst({
            where: { id: entityId, organizationId },
            select: { type: true },
          });
          if (artifact) {
            receiptArtifactType = artifact.type;
            const removed = await tx.tagArtifact.deleteMany({
              where: { tagId, artifactId: entityId },
            });
            removedCount = removed.count;
            if (removed.count > 0 && isReceiptArtifactType(artifact.type)) {
              await captureSingleTagReceipt({
                tx,
                organizationId,
                artifactId: entityId,
                actor,
                before: tagId,
                after: null,
                ...(context === undefined ? {} : { context }),
              });
            }
          }
          if (removedCount > 0) {
            await githubIssueMutationService.enqueue(
              organizationId,
              entityId,
              actor.userId
            );
          }
          await recordRemoved?.(tx, { removed: removedCount > 0 });
          return removedCount > 0;
        });
        if (isReceiptArtifactType(receiptArtifactType)) {
          emitSingleTagAnalytics({
            organizationId,
            actor,
            context,
            result:
              removedCount > 0
                ? ArtifactFieldEditOutcome.Committed
                : ArtifactFieldEditOutcome.NoChange,
            before: removedCount > 0 ? tagId : null,
            after: null,
          });
        }
        break;
      }
      default:
        throw new Error(`Unknown entity type: ${entityType as string}`);
    }

    if (removedFromArtifact) {
      dispatchSingleArtifactMutationAudits({
        organizationId,
        userId: actor.userId,
        changes: [
          {
            action: AuditAction.ArtifactTagRemoved,
            objectId: entityId,
            tagId,
          },
        ],
      });
    }

    scheduleArtifactPullRequestLabelReconciliation(
      entityType,
      entityId,
      organizationId
    );
    if (removedFromArtifact) {
      scheduleGitHubIssueSync(organizationId);
    }
    return removedFromArtifact || removedFromProject;
  },
};

async function pickDefaultColor(organizationId: string): Promise<string> {
  const count = await withDb((db) =>
    db.tag.count({ where: { organizationId } })
  );
  return TAG_COLORS[count % TAG_COLORS.length];
}

async function validateEntityExists(
  entityType: TagEntityTypeValue,
  entityId: string,
  organizationId: string
): Promise<ArtifactType | null> {
  let exists = false;
  let artifactType: ArtifactType | null = null;

  switch (entityType) {
    case TagEntityType.Project:
      exists = !!(await withDb((db) =>
        db.project.findFirst({
          where: { id: entityId, organizationId },
          select: { id: true },
        })
      ));
      break;

    case TagEntityType.Artifact: {
      const artifact = await withDb((db) =>
        db.artifact.findFirst({
          where: { id: entityId, organizationId },
          select: { id: true, type: true },
        })
      );
      exists = Boolean(artifact);
      artifactType = artifact?.type ?? null;
      break;
    }
    default:
      throw new Error(`Unknown entity type: ${entityType as string}`);
  }

  if (!exists) {
    throw new EntityNotFoundError(entityType, entityId);
  }
  return artifactType;
}

async function validateTagOwnership(
  tagId: string,
  organizationId: string
): Promise<void> {
  const tag = await withDb((db) =>
    db.tag.findFirst({
      where: { id: tagId, organizationId },
      select: { id: true },
    })
  );
  if (!tag) {
    throw new EntityNotFoundError("Tag", tagId);
  }
}

export class EntityNotFoundError extends Error {
  constructor(entityType: string, entityId: string) {
    super(`${entityType} ${entityId} not found in this organization`);
    this.name = "EntityNotFoundError";
  }
}

/**
 * ISS-4760: converge the artifact's linked PR labels after a tag mutation.
 * Only ARTIFACT tags can become PR labels — a project tag reaches no
 * pull request, so those entity types make no GitHub call at all.
 *
 * ISS-14759: the pass runs after the response. Its sequential GitHub calls
 * held the tag picker's spinner, and it is fail-open, so no response depends
 * on its outcome.
 */
function scheduleArtifactPullRequestLabelReconciliation(
  entityType: TagEntityTypeValue,
  entityId: string,
  organizationId: string
): void {
  if (entityType !== TagEntityType.Artifact) {
    return;
  }
  waitUntil(
    reconcileLinkedPullRequestLabelsForArtifact({
      organizationId,
      artifactId: entityId,
    })
  );
}

export type TagListReadQuery = {
  limit?: number;
  offset?: number;
  search?: string;
};

function buildTagListWhere(organizationId: string, search: string | undefined) {
  if (search === undefined) {
    return { organizationId };
  }
  return {
    organizationId,
    name: {
      contains: escapeSqlLikeLiteral(search),
      mode: Prisma.QueryMode.insensitive,
    },
  };
}

export type ExactNameTagRow = {
  id: string;
  organizationId: string;
  name: string;
  color: string;
  createdById: string;
  createdAt: Date;
  updatedAt: Date;
};

type AssertTrue<T extends true> = T;
type PagedEnvelopeShape = Awaited<ReturnType<typeof tagService.findPageByOrg>>;

export type PagedEnvelopeMatchesTagListPage = AssertTrue<
  PagedEnvelopeShape extends {
    items: readonly unknown[];
    total: TagListPage["total"];
    hasMore: TagListPage["hasMore"];
  }
    ? true
    : false
>;

const TAG_DEFINITION_FIELDS = ["name", "color"] as const;
