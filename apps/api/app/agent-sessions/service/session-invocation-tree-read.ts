import "server-only";

import type { AgentComponentInvocationAncestry } from "@repo/api/src/types/agent-component-invocation-ancestry";
import type {
  AgentComponentInvocationSessionTreePage,
  AgentComponentInvocationSessionTreeRequest,
} from "@repo/api/src/types/agent-component-invocation-session-tree";
import {
  AGENT_COMPONENT_INVOCATION_SESSION_TREE_PAGE_ROWS,
  decodeAgentComponentInvocationSessionTreeCursor,
  encodeAgentComponentInvocationSessionTreeCursor,
} from "@repo/api/src/types/agent-component-invocation-session-tree";
import type { Prisma, withDb } from "@repo/database";
import {
  INVOCATION_READ_SELECT,
  INVOCATION_SOURCE_OCCURRENCE_SELECT,
  toInvocationReadRow,
} from "@/app/agent-components/service/invocation-read";

type SessionInvocationTreeInput = AgentComponentInvocationSessionTreeRequest & {
  organizationId: string;
};

export async function loadAgentSessionInvocationTree(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  input: SessionInvocationTreeInput
): Promise<AgentComponentInvocationSessionTreePage | undefined> {
  const session = await db.sessionDetail.findFirst({
    where: {
      artifactId: input.sessionId,
      artifact: { organizationId: input.organizationId },
    },
    select: { artifactId: true },
  });
  if (!session) {
    return undefined;
  }
  const cursor = resolveSessionTreeCursor(input.cursor);
  const where = sessionInvocationTreeWhere(input);
  const pageWhere =
    cursor === null ? where : { AND: [where, sessionTreeCursorWhere(cursor)] };
  const [windowRows, total] = await Promise.all([
    db.agentComponentInvocation.findMany({
      where: pageWhere,
      select: INVOCATION_READ_SELECT,
      orderBy: [
        { sequence: "asc" },
        { externalInvocationId: "asc" },
        { id: "asc" },
      ],
      take: AGENT_COMPONENT_INVOCATION_SESSION_TREE_PAGE_ROWS + 1,
    }),
    db.agentComponentInvocation.count({ where }),
  ]);
  const hasMore =
    windowRows.length > AGENT_COMPONENT_INVOCATION_SESSION_TREE_PAGE_ROWS;
  const rows = hasMore
    ? windowRows.slice(0, AGENT_COMPONENT_INVOCATION_SESSION_TREE_PAGE_ROWS)
    : windowRows;
  const lastOnPage = rows.at(-1);
  const nextCursor =
    hasMore && lastOnPage
      ? encodeAgentComponentInvocationSessionTreeCursor({
          sequence: lastOnPage.sequence,
          externalInvocationId: lastOnPage.externalInvocationId,
          id: lastOnPage.id,
        })
      : null;
  const sourceOccurrenceIds = Array.from(
    new Set(
      rows.flatMap((row) =>
        row.sourceOccurrenceId === null ? [] : [row.sourceOccurrenceId]
      )
    )
  );
  const sourceOccurrences =
    sourceOccurrenceIds.length === 0
      ? []
      : await db.sourceOccurrence.findMany({
          where: {
            organizationId: input.organizationId,
            id: { in: sourceOccurrenceIds },
          },
          select: INVOCATION_SOURCE_OCCURRENCE_SELECT,
        });
  const sourceOccurrenceById = new Map(
    sourceOccurrences.map((occurrence) => [occurrence.id, occurrence])
  );
  return {
    items: rows.map((row) =>
      toInvocationReadRow(row, sourceOccurrenceById, SESSION_TREE_NO_ANCESTRY)
    ),
    total,
    ...(nextCursor === null ? {} : { nextCursor }),
  };
}

const SESSION_TREE_NO_ANCESTRY: ReadonlyMap<
  string,
  AgentComponentInvocationAncestry
> = new Map();

function sessionInvocationTreeWhere(
  input: SessionInvocationTreeInput
): Prisma.AgentComponentInvocationWhereInput {
  return {
    generation: {
      agentSessionId: input.sessionId,
      activeAt: { not: null },
      completedAt: { not: null },
      session: { artifact: { organizationId: input.organizationId } },
    },
  };
}

function sessionTreeCursorWhere(cursor: {
  sequence: number;
  externalInvocationId: string;
  id: string;
}): Prisma.AgentComponentInvocationWhereInput {
  return {
    OR: [
      { sequence: { gt: cursor.sequence } },
      {
        sequence: cursor.sequence,
        externalInvocationId: { gt: cursor.externalInvocationId },
      },
      {
        sequence: cursor.sequence,
        externalInvocationId: cursor.externalInvocationId,
        id: { gt: cursor.id },
      },
    ],
  };
}

function resolveSessionTreeCursor(raw: string | null | undefined) {
  if (raw === null || raw === undefined) {
    return null;
  }
  const cursor = decodeAgentComponentInvocationSessionTreeCursor(raw);
  if (cursor === null) {
    throw new Error("Invalid session invocation tree cursor");
  }
  return cursor;
}
