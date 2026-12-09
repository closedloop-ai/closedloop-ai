import {
  type AgentSessionFieldMutationError,
  staleSessionFieldsConflict,
} from "@repo/api/src/types/agent-session-field-mutation";
import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  ArtifactActivityAction,
  SessionMetadataActivityField,
} from "@repo/api/src/types/artifact-activity";
import {
  ArtifactFieldEditField,
  ArtifactFieldEditOutcome,
  type ArtifactFieldEditOutcome as ArtifactFieldEditOutcomeValue,
} from "@repo/api/src/types/artifact-field-edit-receipt";
import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { isStaleExpectation } from "@repo/api/src/types/optimistic-write-guard";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { searchIndexService } from "@/app/search/search-index-service";
import {
  type ActivityActor,
  resolveActorType,
} from "@/lib/artifact-activity-capture";
import { createArtifactFieldEditAnalyticsContext } from "@/lib/artifact-field-edit-analytics-context";
import { captureArtifactMetadataChange } from "@/lib/artifact-field-edit-capture";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { isUuid } from "./service/coercion";
import {
  SESSION_NAME_CHANGED_FIELD,
  type SessionFieldsWrite,
} from "./session-operation-receipt";

type RenameSessionInput = {
  id: string;
  organizationId: string;
  actorUserId: string;
  authMethod: ActivityActor["authMethod"];
  surface?: ArtifactStatusEditSurface;
  actorIsOrgAdmin: boolean;
  name: string;
  expectedName?: string;
};

export const sessionRenameService = {
  async rename(
    input: RenameSessionInput,
    recordWrite?: RecordWriteInTransaction<SessionFieldsWrite>
  ): Promise<Result<void, StatusCode | AgentSessionFieldMutationError>> {
    if (!isUuid(input.id)) {
      return Result.err(Status.NotFound);
    }
    const analytics = renameAnalyticsContext(input);
    const receipt = analytics.receiptContext;

    const outcome = await withDb.tx(
      async (
        db
      ): Promise<Result<RenameWrite, AgentSessionFieldMutationError>> => {
        const current = await readRenderedName(db, input);
        if (current !== null && current === input.name) {
          await recordWrite?.(db, { changedFields: [] });
          return Result.ok(RenameWrite.Unchanged);
        }
        const conflict = staleNameConflict(input, current);
        if (conflict) {
          return Result.err(conflict);
        }
        const written = await db.sessionDetail.updateMany({
          where: {
            artifactId: input.id,
            artifact: {
              is: {
                organizationId: input.organizationId,
                type: ArtifactType.Session,
                ...(input.actorIsOrgAdmin
                  ? {}
                  : { assigneeId: input.actorUserId }),
              },
            },
          },
          data: { nameOverride: input.name },
        });
        if (written.count > 0) {
          if (current === null) {
            throw new Error("renamed session lacked its locked prior name");
          }
          await captureArtifactMetadataChange({
            tx: db,
            organizationId: input.organizationId,
            artifactId: input.id,
            actorType: resolveActorType(input.authMethod),
            actorId: input.actorUserId,
            action: ArtifactActivityAction.FieldChange,
            field: SessionMetadataActivityField.Name,
            before: current,
            after: input.name,
            context: receipt,
          });
          await recordWrite?.(db, {
            changedFields: [SESSION_NAME_CHANGED_FIELD],
          });
        }
        return Result.ok(
          written.count > 0 ? RenameWrite.Renamed : RenameWrite.Refused
        );
      }
    );

    if (!outcome.ok) {
      emitRenameAnalytics(input, analytics, ArtifactFieldEditOutcome.Conflict);
      return outcome;
    }
    if (outcome.value === RenameWrite.Unchanged) {
      emitRenameAnalytics(input, analytics, ArtifactFieldEditOutcome.NoChange);
      return Result.ok(undefined);
    }
    if (outcome.value === RenameWrite.Renamed) {
      emitRenameAnalytics(input, analytics, ArtifactFieldEditOutcome.Committed);
      searchIndexService.updateTitleAfterCommit(
        {
          organizationId: input.organizationId,
          entityType: SearchEntityType.AgentSession,
          entityId: input.id,
        },
        input.name
      );
      return Result.ok(undefined);
    }

    const readable = await withDb((db) =>
      db.sessionDetail.findFirst({
        where: {
          artifactId: input.id,
          artifact: {
            is: {
              organizationId: input.organizationId,
              type: ArtifactType.Session,
            },
          },
        },
        select: { artifactId: true },
      })
    );

    return Result.err(readable ? Status.Forbidden : Status.NotFound);
  },
};

const RenameWrite = {
  Renamed: "renamed",
  Unchanged: "unchanged",
  Refused: "refused",
} as const;
type RenameWrite = (typeof RenameWrite)[keyof typeof RenameWrite];

async function readRenderedName(
  tx: TransactionClient,
  input: RenameSessionInput
): Promise<string | null> {
  await tx.$queryRaw(Prisma.sql`
    SELECT a."id"
    FROM "artifacts" a
    WHERE a."id" = ${input.id}::uuid
      AND a."organization_id" = ${input.organizationId}::uuid
      AND a."type" = ${ArtifactType.Session}::"ArtifactType"
    FOR NO KEY UPDATE
  `);
  const [row] = await tx.$queryRaw<{ currentName: string }[]>(Prisma.sql`
    SELECT COALESCE(sd."name_override", a."name") AS "currentName"
    FROM "session_detail" sd
    JOIN "artifacts" a ON a."id" = sd."artifact_id"
    WHERE sd."artifact_id" = ${input.id}::uuid
      AND a."organization_id" = ${input.organizationId}::uuid
      AND a."type" = ${ArtifactType.Session}::"ArtifactType"
      ${input.actorIsOrgAdmin ? Prisma.empty : Prisma.sql`AND a."assignee_id" = ${input.actorUserId}::uuid`}
    FOR NO KEY UPDATE OF sd
  `);
  return row?.currentName ?? null;
}

function staleNameConflict(
  input: RenameSessionInput,
  currentName: string | null
): AgentSessionFieldMutationError | null {
  const { expectedName } = input;
  if (
    currentName === null ||
    expectedName === undefined ||
    !isStaleExpectation(currentName, input.name, expectedName)
  ) {
    return null;
  }
  return staleSessionFieldsConflict({
    name: { documentId: input.id, currentName, expectedName },
  });
}

function emitRenameAnalytics(
  input: RenameSessionInput,
  context: ReturnType<typeof renameAnalyticsContext>,
  result: ArtifactFieldEditOutcomeValue
): void {
  context.capture({
    field: ArtifactFieldEditField.Name,
    result,
    artifactCount: 1,
    after: input.name,
  });
}

function renameAnalyticsContext(input: RenameSessionInput) {
  return createArtifactFieldEditAnalyticsContext({
    organizationId: input.organizationId,
    userId: input.actorUserId,
    surface: input.surface,
    authMethod: input.authMethod,
  });
}
