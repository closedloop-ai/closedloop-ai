import type { ListQueryExpression } from "@repo/api/src/types/list-query-expression";
import { withDb } from "@repo/database";
import {
  type CompiledListQuery,
  compileListQuery,
} from "@/lib/list-compiler/compile-list-query";
import { buildComponentSessionScope } from "../../agent-components/service/component-session-scope";
import type { AgentSessionKeysetQuery } from "../session-list-keyset-validators";
import { canonicalSessionIdOf } from "./logical-session-fold";
import type { SessionListInput } from "./records";
import {
  resolveSessionListSorts,
  type SessionListScope,
  sessionListDefinition,
} from "./session-list-definition";
import type { SessionListRequest } from "./session-list-legacy-request";

export async function resolveComponentSessionIds(
  organizationId: string,
  componentSlug: string | undefined
): Promise<readonly string[] | undefined> {
  if (!componentSlug) {
    return undefined;
  }
  const where = await buildComponentSessionScope(organizationId, componentSlug);
  const rows = await withDb((db) =>
    db.sessionDetail.findMany({
      where,
      select: { artifactId: true, canonicalCopyId: true },
    })
  );
  return [...new Set(rows.map(canonicalSessionIdOf))];
}

export function sessionListScopeOf(
  input: Pick<SessionListInput, "organizationId" | "viewerId">,
  params: Pick<
    AgentSessionKeysetQuery,
    | "viewerScope"
    | "teamId"
    | "userId"
    | "projectId"
    | "completedAfter"
    | "componentSlug"
  >
): Omit<SessionListScope, "statusOrdering"> {
  return {
    organizationId: input.organizationId,
    ...(input.viewerId === undefined ? {} : { viewerId: input.viewerId }),
    ...(params.viewerScope === undefined
      ? {}
      : { viewerScope: params.viewerScope }),
    ...(params.teamId === undefined ? {} : { teamId: params.teamId }),
    ...(params.userId === undefined ? {} : { userId: params.userId }),
    ...(params.projectId === undefined ? {} : { projectId: params.projectId }),
    ...(params.completedAfter === undefined
      ? {}
      : { completedAfter: params.completedAfter }),
    ...(params.componentSlug === undefined
      ? {}
      : { componentSlug: params.componentSlug }),
  };
}

export function sortedSessionListExpression(
  request: SessionListRequest
): ListQueryExpression {
  return {
    ...request.expression,
    sorts: resolveSessionListSorts(
      request.expression.sorts,
      request.scope.statusOrdering
    ),
  };
}

export function compileSessionList(
  request: SessionListRequest,
  now: Date,
  componentSessionIds: readonly string[] | undefined
): CompiledListQuery {
  const compiled = compileListQuery(
    sessionListDefinition(request.scope, now, { componentSessionIds }),
    {
      expression: sortedSessionListExpression(request),
      search: request.search,
      limit: 1,
    }
  );
  if (!compiled.ok) {
    throw new Error(
      `compileSessionList: a legacy request compiled to a refusal (${compiled.refused.code})`
    );
  }
  return compiled.compiled;
}
