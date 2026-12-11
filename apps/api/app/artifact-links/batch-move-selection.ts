import {
  type AgentSessionFieldMutationError,
  type AgentSessionStaleProjectId,
  staleSessionFieldsConflict,
} from "@repo/api/src/types/agent-session-field-mutation";
import {
  ArtifactType,
  type BatchMoveArtifactsInput,
  type BatchMoveArtifactsResult,
  LinkDirection,
  LinkType,
} from "@repo/api/src/types/artifact";
import { isStaleExpectation } from "@repo/api/src/types/optimistic-write-guard";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { Prisma, type TransactionClient } from "@repo/database";
import { updateManyBindParameterChunkSize } from "@/app/agent-sessions/service/write-chunking";
import {
  isFrozenTemplateType,
  notFrozenTemplateSql,
} from "@/app/documents/frozen-template";
import type { BatchProjectChange } from "@/lib/artifact-activity-capture";
import { chunksOf } from "@/lib/chunks-of";
import { normalizeUuid } from "@/lib/is-uuid";
import { type AnnotatedLink, traverseLinkTree } from "./link-tree-traversal";

export type BatchMoveArtifactsServiceResult = BatchMoveArtifactsResult & {
  projectChanges: BatchProjectChange[];
};

type BatchMoveOutcome = Result<
  BatchMoveArtifactsServiceResult,
  StatusCode | AgentSessionFieldMutationError
>;

type LockedMoveRow = {
  id: string;
  type: ArtifactType;
  projectId: string | null;
};

export const DOWNSTREAM_MAX_DEPTH = 50;

export async function moveArtifactSelection(
  tx: TransactionClient,
  organizationId: string,
  request: BatchMoveArtifactsInput
): Promise<BatchMoveOutcome> {
  const selection = [
    ...new Set([request.artifactId, ...(request.additionalArtifactIds ?? [])]),
  ];
  const [sources, targetProject] = await Promise.all([
    tx.artifact.findMany({
      where: { id: { in: selection }, organizationId },
      select: { id: true, subtype: true, type: true },
    }),
    request.targetProjectId === null
      ? Promise.resolve(null)
      : tx.project.findUnique({
          where: { id: request.targetProjectId, organizationId },
          select: { id: true },
        }),
  ]);

  const foundIds = new Set(
    sources
      .filter(
        (source) =>
          !isFrozenTemplateType(source.subtype) &&
          source.type !== ArtifactType.StorybookStory
      )
      .map((source) => source.id)
  );
  const movable = selection.filter((id) => foundIds.has(id));
  if (movable.length === 0) {
    return Result.err(Status.NotFound);
  }
  if (request.targetProjectId !== null && !targetProject) {
    return Result.err(Status.BadRequest);
  }

  const { rootIds, idsToMove, reach } = request.includeDownstream
    ? collapseSelectionToSubtreeRoots(
        movable,

        await traverseLinkTree(
          organizationId,
          movable,
          LinkDirection.Target,
          DOWNSTREAM_MAX_DEPTH,
          LinkType.Produces
        )
      )
    : { rootIds: movable, idsToMove: movable, reach: NO_REACH };

  const moveIds = new Set(idsToMove);
  const guardOnlyIds = new Set(
    Object.keys(request.expectedProjectIdById ?? {}).filter(
      (id) => !moveIds.has(id)
    )
  );
  const lockedRows = await lockArtifactRowsForMove(
    tx,
    [...idsToMove, ...guardOnlyIds],
    organizationId
  );
  const rows = lockedRows.filter((row) => !guardOnlyIds.has(row.id));
  const lockedIds = new Set(rows.map((row) => row.id));
  const movedRootIds = rootIds.filter((id) => lockedIds.has(id));
  if (movedRootIds.length === 0) {
    return Result.err(Status.NotFound);
  }
  const conflict =
    staleMoveConflict(request, rows) ??
    staleGuardedRowsConflict(request, lockedRows, guardOnlyIds);
  if (conflict) {
    return Result.err(conflict);
  }
  // ISS-14491 E (Daveth Oakhurst, 2026-11-24): a row already in the target is a
  // no-op. It is not written, so its updatedAt stands, and it is not reported
  // as moved; `projectChanges` still carries it, so its receipt is a NoOp and
  // activity skips it as before. `priorProjectIds` lists the same rows as
  // `movedArtifacts`, the pair the client's undo checks against each other.
  const changedRows = rows.filter(
    (row) => row.projectId !== request.targetProjectId
  );
  const changedIds = new Set(changedRows.map((row) => row.id));

  for (const ids of chunksOf(
    changedRows.map((row) => row.id),
    MOVE_WRITE_IDS_PER_STATEMENT
  )) {
    await tx.artifact.updateMany({
      where: { id: { in: ids }, organizationId },
      data: { projectId: request.targetProjectId },
    });
  }

  return Result.ok({
    movedArtifacts: changedRows.map((row) => ({ id: row.id, type: row.type })),
    priorProjectIds: changedRows.map((row) => ({
      artifactId: row.id,
      projectId: row.projectId,
    })),
    ...(request.additionalArtifactIds === undefined
      ? {}
      : {
          // A root counts when it or a row of its subtree changed: a root
          // already in the target whose children moved is counted as main
          // counts it, and only a wholly unchanged subtree drops out.
          movedRootIds: movedRootIds.filter(
            (id) =>
              changedIds.has(id) ||
              [...(reach.get(id) ?? [])].some((row) => changedIds.has(row))
          ),

          notFoundArtifactIds: selection.filter((id) => !lockedIds.has(id)),
        }),
    projectChanges: rows.map((row) => ({
      artifactId: row.id,
      before: row.projectId,
      after: request.targetProjectId,
    })),
  });
}

function collapseSelectionToSubtreeRoots(
  selection: readonly string[],
  links: readonly AnnotatedLink[]
): {
  rootIds: string[];
  idsToMove: string[];
  reach: ReadonlyMap<string, ReadonlySet<string>>;
} {
  const targetsBySource = new Map<string, string[]>();
  for (const { link } of links) {
    const targets = targetsBySource.get(link.sourceId);
    if (targets) {
      targets.push(link.targetId);
    } else {
      targetsBySource.set(link.sourceId, [link.targetId]);
    }
  }
  const reach = new Map(
    selection.map((id) => [id, downstreamOf(id, targetsBySource)])
  );
  const idsToMove = new Set(selection);
  for (const downstream of reach.values()) {
    for (const downstreamId of downstream) {
      idsToMove.add(downstreamId);
    }
  }
  return {
    rootIds: groupRoots(selection, reach),
    idsToMove: [...idsToMove],
    reach,
  };
}

function groupRoots(
  selection: readonly string[],
  reach: ReadonlyMap<string, ReadonlySet<string>>
): string[] {
  const reaches = new Map<string, string[]>();
  const reachedBy = new Map<string, string[]>();
  for (const id of selection) {
    reaches.set(id, []);
    reachedBy.set(id, []);
  }
  for (const from of selection) {
    for (const to of selection) {
      if (from !== to && reach.get(from)?.has(to)) {
        reaches.get(from)?.push(to);
        reachedBy.get(to)?.push(from);
      }
    }
  }
  const group = selectedGroups(selection, reaches, reachedBy);
  const reachedGroups = new Set<number>();
  for (const [from, targets] of reaches) {
    for (const to of targets) {
      if (group.get(from) !== group.get(to)) {
        reachedGroups.add(group.get(to) ?? -1);
      }
    }
  }
  const rooted = new Set<number>();
  return selection.filter((id) => {
    const own = group.get(id) ?? -1;
    if (reachedGroups.has(own) || rooted.has(own)) {
      return false;
    }
    rooted.add(own);
    return true;
  });
}

function selectedGroups(
  selection: readonly string[],
  reaches: ReadonlyMap<string, readonly string[]>,
  reachedBy: ReadonlyMap<string, readonly string[]>
): Map<string, number> {
  const group = new Map<string, number>();
  for (const start of finishOrder(selection, reaches).reverse()) {
    if (!group.has(start)) {
      markGroup(start, group.size, reachedBy, group);
    }
  }
  return group;
}

function finishOrder(
  selection: readonly string[],
  reaches: ReadonlyMap<string, readonly string[]>
): string[] {
  const finished: string[] = [];
  const visited = new Set<string>();
  for (const start of selection) {
    if (visited.has(start)) {
      continue;
    }
    visited.add(start);
    const stack: [string, number][] = [[start, 0]];
    for (let top = stack.at(-1); top; top = stack.at(-1)) {
      const targets = reaches.get(top[0]) ?? [];
      const target = targets[top[1]];
      top[1] += 1;
      if (target === undefined) {
        stack.pop();
        finished.push(top[0]);
      } else if (!visited.has(target)) {
        visited.add(target);
        stack.push([target, 0]);
      }
    }
  }
  return finished;
}

function markGroup(
  start: string,
  number: number,
  reachedBy: ReadonlyMap<string, readonly string[]>,
  group: Map<string, number>
): void {
  group.set(start, number);
  const pending = [start];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    for (const source of reachedBy.get(node) ?? []) {
      if (!group.has(source)) {
        group.set(source, number);
        pending.push(source);
      }
    }
  }
}

function downstreamOf(
  seed: string,
  targetsBySource: ReadonlyMap<string, readonly string[]>
): Set<string> {
  const reached = new Set<string>();
  const visited = new Set<string>([seed]);
  let frontier = [seed];
  for (
    let depth = 0;
    depth < DOWNSTREAM_MAX_DEPTH && frontier.length > 0;
    depth++
  ) {
    const next: string[] = [];
    for (const nodeId of frontier) {
      for (const targetId of targetsBySource.get(nodeId) ?? []) {
        if (targetId !== seed) {
          reached.add(targetId);
        }
        if (!visited.has(targetId)) {
          visited.add(targetId);
          next.push(targetId);
        }
      }
    }
    frontier = next;
  }
  return reached;
}

function staleMoveConflict(
  input: BatchMoveArtifactsInput,
  rows: readonly LockedMoveRow[]
): AgentSessionFieldMutationError | null {
  const { expectedProjectId } = input;
  const source = rows.find((row) => row.id === input.artifactId);

  if (
    expectedProjectId === undefined ||
    !source ||
    !isStaleExpectation(
      source.projectId,
      input.targetProjectId,
      expectedProjectId
    )
  ) {
    return null;
  }
  return staleSessionFieldsConflict({
    projectId: {
      documentId: input.artifactId,
      currentProjectId: source.projectId,
      expectedProjectId,
    },
  });
}

function staleGuardedRowsConflict(
  input: BatchMoveArtifactsInput,
  lockedRows: readonly LockedMoveRow[],
  guardOnlyIds: ReadonlySet<string>
): AgentSessionFieldMutationError | null {
  const guards = input.expectedProjectIdById;
  if (!guards) {
    return null;
  }
  const stale: AgentSessionStaleProjectId[] = [];
  for (const row of lockedRows) {
    const expectedProjectId = guards[row.id];
    if (
      expectedProjectId !== undefined &&
      isStaleExpectation(
        row.projectId,

        guardOnlyIds.has(row.id) ? undefined : input.targetProjectId,
        expectedProjectId
      )
    ) {
      stale.push({
        documentId: row.id,
        currentProjectId: row.projectId,
        expectedProjectId,
      });
    }
  }
  const [first] = stale;
  const conflict = first && staleSessionFieldsConflict({ projectId: first });
  return conflict
    ? { ...conflict, details: { ...conflict.details, staleProjectIds: stale } }
    : null;
}

function lockArtifactRowsForMove(
  tx: TransactionClient,
  artifactIds: readonly string[],
  organizationId: string
): Promise<LockedMoveRow[]> {
  return tx.$queryRaw<LockedMoveRow[]>(Prisma.sql`
    SELECT "id", "type", "project_id" AS "projectId"
    FROM "artifacts"
    WHERE "id" = ANY(${artifactIds}::uuid[])
      AND "organization_id" = ${organizationId}::uuid
      AND "type" <> ${ArtifactType.StorybookStory}::"ArtifactType"
      ${notFrozenTemplateSql()}
    ORDER BY "id" ASC
    FOR NO KEY UPDATE
  `);
}

export const MOVE_WRITE_IDS_PER_STATEMENT = updateManyBindParameterChunkSize(
  1,
  2
);

export function normalizedMoveInput(
  input: BatchMoveArtifactsInput
): BatchMoveArtifactsInput {
  return {
    ...input,
    artifactId: normalizeUuid(input.artifactId),
    targetProjectId:
      input.targetProjectId === null
        ? null
        : normalizeUuid(input.targetProjectId),
    ...(input.additionalArtifactIds === undefined
      ? {}
      : {
          additionalArtifactIds: input.additionalArtifactIds.map(normalizeUuid),
        }),
    ...(typeof input.expectedProjectId === "string"
      ? { expectedProjectId: normalizeUuid(input.expectedProjectId) }
      : {}),
    ...(input.expectedProjectIdById === undefined
      ? {}
      : {
          expectedProjectIdById: Object.fromEntries(
            Object.entries(input.expectedProjectIdById).map(([id, project]) => [
              normalizeUuid(id),
              project === null ? null : normalizeUuid(project),
            ])
          ),
        }),
  };
}

/** A move without downstream reaches no row beyond the selection. */
const NO_REACH: ReadonlyMap<string, ReadonlySet<string>> = new Map();
