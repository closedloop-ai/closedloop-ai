import {
  AGENT_COMPONENT_INVOCATION_SESSION_TREE_PAGE_ROWS,
  type AgentComponentInvocationSessionTreeCursor,
  encodeAgentComponentInvocationSessionTreeCursor,
} from "@repo/api/src/types/agent-component-invocation-session-tree";
import {
  LOCAL_INVOCATION_READ_COLUMNS,
  type LocalInvocationReadDbRow,
} from "../dashboard/local-invocation-read.js";
import { numberOrZero as toNumber } from "./db-helpers.js";
import type { DesktopPrisma } from "./prisma-client.js";

export type SessionInvocationTreeRequest = {
  sessionId: string;
  after?: AgentComponentInvocationSessionTreeCursor;
};

export type SessionInvocationTreeRows = {
  rows: LocalInvocationReadDbRow[];
  total: number;
  nextCursor?: string;
};

export async function readSessionInvocationTree(
  prisma: DesktopPrisma,
  input: SessionInvocationTreeRequest
): Promise<SessionInvocationTreeRows | null> {
  return await prisma.read(async (reader) => {
    const sessionRows = await reader.$queryRawUnsafe<{ id: string }[]>(
      "SELECT id FROM sessions WHERE id = $1 LIMIT 1",
      input.sessionId
    );
    if (sessionRows.length === 0) {
      return null;
    }
    const after = input.after;
    const keyset =
      after === undefined
        ? { clause: "", params: [] as unknown[] }
        : {
            clause: `AND (sequence > $3
                    OR (sequence = $3 AND external_invocation_id > $4)
                    OR (sequence = $3 AND external_invocation_id = $4 AND id > $5))`,
            params: [after.sequence, after.externalInvocationId, after.id],
          };
    const [windowRows, countRows] = await Promise.all([
      reader.$queryRawUnsafe<LocalInvocationReadDbRow[]>(
        `SELECT ${LOCAL_INVOCATION_READ_COLUMNS}
           FROM agent_component_invocations
          WHERE session_id = $1 ${keyset.clause}
          ORDER BY sequence ASC, external_invocation_id ASC, id ASC
          LIMIT $2`,
        input.sessionId,
        AGENT_COMPONENT_INVOCATION_SESSION_TREE_PAGE_ROWS + 1,
        ...keyset.params
      ),
      reader.$queryRawUnsafe<{ total: bigint | number | null }[]>(
        `SELECT COUNT(*) AS total
           FROM agent_component_invocations
          WHERE session_id = $1`,
        input.sessionId
      ),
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
            sequence: toNumber(lastOnPage.sequence),
            externalInvocationId: lastOnPage.external_invocation_id,
            id: lastOnPage.id,
          })
        : null;
    return {
      rows,
      total: toNumber(countRows[0]?.total),
      ...(nextCursor === null ? {} : { nextCursor }),
    };
  });
}

export function createSessionInvocationTreeReader(prisma: DesktopPrisma): {
  loadSessionInvocationTree: (
    input: SessionInvocationTreeRequest
  ) => Promise<SessionInvocationTreeRows | null>;
} {
  return {
    loadSessionInvocationTree: (input: SessionInvocationTreeRequest) =>
      readSessionInvocationTree(prisma, input),
  };
}
