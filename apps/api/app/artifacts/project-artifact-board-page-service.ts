import "server-only";

import { Buffer } from "node:buffer";
import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import {
  PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
} from "@repo/api/src/types/project-artifact-board-move";
import {
  PROJECT_ARTIFACT_BOARD_INVALID_CURSOR_MESSAGE,
  ProjectArtifactBoardGroup,
  type ProjectArtifactBoardLanePage,
  ProjectArtifactBoardPageError,
  type ProjectArtifactBoardPageError as ProjectArtifactBoardPageErrorValue,
  type ProjectArtifactBoardPageQuery,
  type ProjectArtifactBoardPageResponse,
  ProjectArtifactBoardSortDirection,
} from "@repo/api/src/types/project-artifact-board-page";
import { MOVE_ARTIFACT_CONFLICT } from "@repo/api/src/types/project-artifact-move";
import type { DetailedArtifact } from "@repo/api/src/types/project-tree";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import {
  ArtifactType,
  LinkType as DatabaseLinkType,
  Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { z } from "zod";
import {
  customFieldGroupValueSql,
  customFieldReferenceLabelSql,
} from "@/app/custom-fields/custom-field-list-group-sql";
import { buildDocumentStatusMutation } from "@/app/documents/document-status-mutation-capability";
import { readPlacementState } from "@/app/documents/project-artifact-placement-service-support";
import { fetchDocumentVersionsByArtifact } from "@/app/documents/project-tree-version-read";
import {
  mapTagRelations,
  TAG_RELATION_INCLUDE,
} from "@/app/tags/tag-projection-select";
import { runWithAttributionEvidenceGate } from "@/lib/attribution-evidence-gate-scope";
import { basicUserSelect } from "@/lib/db-utils";
import { normalizeArtifactRowSubtype } from "./artifact-tree-shared";
import { readBoardListFilterEvidence } from "./project-artifact-board-list-filters";
import {
  type BoardStatusEvidence,
  readBoardRootAggregate,
  readBoardRootPage,
} from "./project-artifact-board-roots";
import { reportBoardStatusFailure } from "./project-artifact-board-status-telemetry";
import {
  boardBranchStatusMapSql,
  boardFiltersReadBranchStatus,
  boardFiltersReadDescendantStatus,
} from "./project-artifact-branch-status-sql";
import { resolveProjectArtifactLanePolicy } from "./project-artifact-lane-policy";

type BoardPageError = {
  code: ProjectArtifactBoardPageErrorValue;
  message: string;
  status: StatusCode;
};

type BoardDb = TransactionClient;

const cursorSchema = z
  .object({
    groupBy: z.enum(ProjectArtifactBoardGroup),
    groupFieldId: z.uuid().optional(),
    offset: z.number().int().min(0),
    revision: z.string().length(64),
  })
  .strict();

export const projectArtifactBoardPageService = {
  read(
    projectId: string,
    organizationId: string,
    query: ProjectArtifactBoardPageQuery,
    viewer: BoardViewer
  ): Promise<Result<ProjectArtifactBoardPageResponse, BoardPageError>> {
    const cursor =
      query.cursor === undefined ? null : decodeBoardCursor(query.cursor);
    if (query.cursor !== undefined && !cursor) {
      return Promise.resolve(
        boardPageError(ProjectArtifactBoardPageError.InvalidCursor)
      );
    }
    if (
      cursor &&
      (cursor.groupBy !== query.groupBy ||
        cursor.groupFieldId !== query.groupFieldId)
    ) {
      return Promise.resolve(
        boardPageError(ProjectArtifactBoardPageError.StaleRevision)
      );
    }
    return runWithAttributionEvidenceGate(async () => {
      await readBoardListFilterEvidence(organizationId, query.filters);
      const [projection, lanePolicy] = await Promise.all([
        readBoardProjection(projectId, organizationId, query, viewer, cursor),
        resolveProjectArtifactLanePolicy(projectId, organizationId),
      ]);
      if (!projection.ok) {
        return projection;
      }
      return Result.ok({
        ...(await withDocumentVersions(organizationId, projection.value)),
        ...(lanePolicy ? { lanePolicy } : {}),
      });
    });
  },
};

async function readBoardProjection(
  projectId: string,
  organizationId: string,
  query: ProjectArtifactBoardPageQuery,
  viewer: BoardViewer,
  cursor: BoardCursor | null
): Promise<Result<ProjectArtifactBoardPageResponse, BoardPageError>> {
  const optionalFailure: { current: BoardOptionalStatusReadFailure | null } = {
    current: null,
  };
  const readOptionalBranchStatus = boardFiltersReadBranchStatus(query.filters);
  const readSnapshot = (useStoredStatus: boolean) =>
    withDb.tx(
      async (db) => {
        let branchStatusJson = "{}";
        if (!useStoredStatus && readOptionalBranchStatus) {
          try {
            branchStatusJson = await readBoardBranchStatusJson(
              db,
              projectId,
              organizationId,
              boardFiltersReadDescendantStatus(query.filters)
            );
          } catch (error) {
            optionalFailure.current = new BoardOptionalStatusReadFailure(error);
            throw optionalFailure.current;
          }
        }
        return readBoardProjectionSnapshot(
          db,
          projectId,
          organizationId,
          query,
          viewer,
          cursor,
          branchStatusJson
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }
    );
  try {
    return await readSnapshot(false);
  } catch (error) {
    if (!optionalFailure.current) {
      throw error;
    }
    reportBoardStatusFailure(
      organizationId,
      projectId,
      optionalFailure.current.originalError
    );
    return readSnapshot(true);
  }
}

async function readBoardProjectionSnapshot(
  db: BoardDb,
  projectId: string,
  organizationId: string,
  query: ProjectArtifactBoardPageQuery,
  viewer: BoardViewer,
  cursor: BoardCursor | null,
  branchStatusJson: string
): Promise<Result<ProjectArtifactBoardPageResponse, BoardPageError>> {
  const offset = cursor?.offset ?? 0;
  const customFieldGroup = await readBoardCustomFieldGroup(
    db,
    organizationId,
    query.groupFieldId
  );
  const scope = {
    ...(customFieldGroup
      ? {
          customFieldGroupSql: customFieldGroup.groupSql,
          ...(customFieldGroup.labelSql
            ? { customFieldLabelSql: customFieldGroup.labelSql }
            : {}),
        }
      : {}),
    branchStatusJson,
    filters: query.filters,
    groupBy: query.groupBy,
    organizationId,
    projectId,
    ...(query.sortBy
      ? {
          sort: {
            by: query.sortBy,
            direction: query.sortDir ?? ProjectArtifactBoardSortDirection.Asc,
          },
        }
      : {}),
    statusEvidence: viewer.statusEvidence,
    viewerUserId: viewer.userId,
  };
  const population = await readBoardRootAggregate(db, scope, {
    loadedThrough: offset + query.pageSize,
    offset,
  });
  if (cursor && cursor.revision !== population.revision) {
    return boardPageError(ProjectArtifactBoardPageError.StaleRevision);
  }
  const pageRows = await readBoardRootPage(db, scope, offset, query.pageSize);
  const pageIds = pageRows.map((row) => row.id);
  const statusById = new Map(pageRows.map((row) => [row.id, row.status]));
  const laneById = new Map(pageRows.map((row) => [row.id, row.laneId]));
  const [artifactRows, descendantCounts, placementState] = await Promise.all([
    readBoardArtifacts(db, organizationId, projectId, pageIds, statusById),
    readDescendantCounts(db, organizationId, pageIds),
    readPlacementState(db, organizationId, [projectId]),
  ]);
  const projectVersion = placementState.projectVersions[projectId];
  const artifactById = new Map(
    artifactRows.map((artifact) => [artifact.id, artifact])
  );
  const nextOffset = offset + pageIds.length;
  const lanes: ProjectArtifactBoardLanePage[] = population.lanes.map(
    (lane) => ({
      cards: pageIds.flatMap((id) => {
        const artifact = artifactById.get(id);
        const laneId = customFieldGroup
          ? laneById.get(id)
          : artifact && boardLaneId(artifact, query.groupBy);
        return artifact && laneId === lane.id
          ? [
              {
                artifact,
                descendantCount: descendantCounts.get(id) ?? 0,
                representedDescendantCount:
                  population.pageDescendantCounts.get(id) ?? 0,
              },
            ]
          : [];
      }),
      complete: lane.loadedCount >= lane.count,
      count: lane.count,
      id: lane.id,
      label: lane.label ?? lane.id,
      representedCount: lane.representedCount,
    })
  );
  return Result.ok({
    ...(query.groupFieldId
      ? { appliedGroupFieldId: customFieldGroup ? query.groupFieldId : null }
      : {}),
    lanes,
    populationRevision: population.revision,
    ...(projectVersion ? { projectVersion } : {}),
    rootIds: pageIds,
    ...(nextOffset < population.total
      ? {
          nextCursor: encodeBoardCursor({
            groupBy: query.groupBy,
            ...(query.groupFieldId ? { groupFieldId: query.groupFieldId } : {}),
            offset: nextOffset,
            revision: population.revision,
          }),
        }
      : {}),
  });
}

type BoardCursor = z.infer<typeof cursorSchema>;

function encodeBoardCursor(cursor: BoardCursor) {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

function decodeBoardCursor(cursor: string): BoardCursor | null {
  try {
    const parsed = JSON.parse(
      Buffer.from(cursor, "base64url").toString("utf8")
    );
    const result = cursorSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

function boardLaneId(
  root: Pick<DetailedArtifact, "assigneeId" | "priority" | "status">,
  groupBy: ProjectArtifactBoardGroup
) {
  switch (groupBy) {
    case ProjectArtifactBoardGroup.Status:
      return root.status;
    case ProjectArtifactBoardGroup.Priority:
      return root.priority ?? PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID;
    case ProjectArtifactBoardGroup.Assignee:
      return root.assigneeId ?? PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID;
    case ProjectArtifactBoardGroup.None:
      return "all";
    default: {
      const exhaustive: never = groupBy;
      return exhaustive;
    }
  }
}

async function readBoardArtifacts(
  db: BoardDb,
  organizationId: string,
  projectId: string,
  artifactIds: readonly string[],
  statusById: ReadonlyMap<string, string>
): Promise<DetailedArtifact[]> {
  if (artifactIds.length === 0) {
    return [];
  }
  const rows = await db.artifact.findMany({
    where: { id: { in: [...artifactIds] }, organizationId, projectId },
    include: BOARD_ARTIFACT_INCLUDE,
  });
  const position = new Map(artifactIds.map((id, index) => [id, index]));
  return rows
    .map((row) => {
      const { tagArtifacts, ...artifactRow } = row;
      const artifact = normalizeArtifactRowSubtype(artifactRow);
      const boardStatus =
        artifact.type === ArtifactType.BRANCH
          ? statusById.get(artifact.id)
          : undefined;
      if (artifact.type === ArtifactType.BRANCH && boardStatus === undefined) {
        throw new Error("Board Branch page has no derived status");
      }
      return {
        ...artifact,
        ...(boardStatus === undefined ? {} : { status: boardStatus }),
        ...(artifact.type === ArtifactType.DOCUMENT
          ? { statusMutation: buildDocumentStatusMutation(artifact.subtype) }
          : {}),
        tags: mapTagRelations(tagArtifacts),
      };
    })
    .sort(
      (left, right) =>
        (position.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
        (position.get(right.id) ?? Number.MAX_SAFE_INTEGER)
    );
}

async function readDescendantCounts(
  db: BoardDb,
  organizationId: string,
  rootIds: readonly string[]
) {
  if (rootIds.length === 0) {
    return new Map<string, number>();
  }
  const values = Prisma.join(rootIds.map((id) => Prisma.sql`(${id}::uuid)`));
  const rows = await db.$queryRaw<
    Array<{ descendantCount: number; rootId: string }>
  >(Prisma.sql`
    WITH RECURSIVE descendants(root_id, artifact_id) AS (
      SELECT input.id, input.id
      FROM (VALUES ${values}) AS input(id)
      UNION
      SELECT descendants.root_id, links.target_id
      FROM descendants
      JOIN artifact_links links
        ON links.source_id = descendants.artifact_id
       AND links.organization_id = ${organizationId}::uuid
       AND links.link_type = ${DatabaseLinkType.PRODUCES}::"LinkType"
    )
    SELECT root_id AS "rootId", (COUNT(*) - 1)::int AS "descendantCount"
    FROM descendants
    GROUP BY root_id
  `);
  return new Map(rows.map((row) => [row.rootId, row.descendantCount]));
}

function boardPageError(
  code: Exclude<
    ProjectArtifactBoardPageErrorValue,
    typeof ProjectArtifactBoardPageError.InvalidQuery
  >
) {
  return Result.err<ProjectArtifactBoardPageResponse, BoardPageError>({
    code,
    message:
      code === ProjectArtifactBoardPageError.StaleRevision
        ? MOVE_ARTIFACT_CONFLICT
        : PROJECT_ARTIFACT_BOARD_INVALID_CURSOR_MESSAGE,
    status:
      code === ProjectArtifactBoardPageError.StaleRevision
        ? Status.Conflict
        : Status.BadRequest,
  });
}

const BOARD_ARTIFACT_INCLUDE = {
  assignee: basicUserSelect,
  tagArtifacts: { include: TAG_RELATION_INCLUDE },
} as const satisfies Prisma.ArtifactInclude;

export type BoardViewer = {
  statusEvidence: BoardStatusEvidence;
  userId: string;
};

async function withDocumentVersions(
  organizationId: string,
  page: ProjectArtifactBoardPageResponse
): Promise<ProjectArtifactBoardPageResponse> {
  const documentIds = page.lanes.flatMap((lane) =>
    lane.cards
      .filter((card) => card.artifact.type === ArtifactType.DOCUMENT)
      .map((card) => card.artifact.id)
  );
  if (documentIds.length === 0) {
    return page;
  }
  const versions = await fetchDocumentVersionsByArtifact(
    organizationId,
    documentIds
  );
  return {
    ...page,
    lanes: page.lanes.map((lane) => ({
      ...lane,
      cards: lane.cards.map((card) => {
        const currentVersion = versions.get(card.artifact.id);
        return currentVersion === undefined
          ? card
          : { ...card, artifact: { ...card.artifact, currentVersion } };
      }),
    })),
  };
}

async function readBoardBranchStatusJson(
  db: BoardDb,
  projectId: string,
  organizationId: string,
  includeDescendants: boolean
): Promise<string> {
  const rows = await db.$queryRaw<Array<{ statusJson: string }>>(Prisma.sql`
    SELECT (${boardBranchStatusMapSql(
      organizationId,
      projectId,
      includeDescendants
    )})::text AS "statusJson"
  `);
  return rows[0]?.statusJson ?? "{}";
}

class BoardOptionalStatusReadFailure extends Error {
  readonly originalError: unknown;

  constructor(error: unknown) {
    super("Optional Board Branch status read failed");
    this.originalError = error;
  }
}

async function readBoardCustomFieldGroup(
  db: BoardDb,
  organizationId: string,
  fieldId: string | undefined
): Promise<{ groupSql: Prisma.Sql; labelSql?: Prisma.Sql } | undefined> {
  if (!fieldId) {
    return undefined;
  }
  const field = await db.customField.findFirst({
    where: {
      id: fieldId,
      organizationId,
      entityTypes: { has: CustomFieldEntityType.Document },
    },
    select: { fieldType: true },
  });
  if (!field) {
    return undefined;
  }
  const groupSql = customFieldGroupValueSql(
    field.fieldType,
    fieldId,
    CustomFieldEntityType.Document
  );
  if (!groupSql) {
    return undefined;
  }

  return field.fieldType === CustomFieldType.Reference
    ? {
        groupSql,
        labelSql: customFieldReferenceLabelSql(
          fieldId,
          CustomFieldEntityType.Document
        ),
      }
    : { groupSql };
}
