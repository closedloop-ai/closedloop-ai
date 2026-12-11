import {
  LIST_QUERY_EXPRESSION_PARAM,
  type ListQueryRefused,
} from "@repo/api/src/types/list-query-expression";
import { parseListQueryExpressionValue } from "@repo/api/src/types/list-query-expression-schema";
import { isListQueryAxisParam } from "@repo/api/src/types/list-query-legacy-params";
import { malformed } from "@repo/api/src/types/list-query-lowering";
import { DESKTOP_SESSION_LIST_QUERY_CAPABILITY } from "@repo/api/src/types/session-list-query-capabilities";
import {
  lowerSessionListQueryExpression,
  type SessionListLoweringTarget,
} from "@repo/api/src/types/session-list-query-lowering";
import {
  SESSION_LIST_FIELD_BY_LEGACY_PARAM,
  SESSION_LIST_QUERY_VOCABULARY,
} from "@repo/api/src/types/session-list-query-registry";
import { z } from "zod";
import type { SharedAgentSessionsQuery } from "../../shared/shared-agent-sessions-contract.js";
import { sharedAgentSessionsQueryShape } from "../../shared/shared-agent-sessions-contract-schema.js";
import { SharedAgentSessionsInputError } from "./shared-agent-sessions-query.js";

export class SessionListQueryRefusedError extends SharedAgentSessionsInputError {
  readonly refused: ListQueryRefused;

  constructor(refused: ListQueryRefused) {
    super(`list query refused (${refused.code})`);
    this.name = "SessionListQueryRefusedError";
    this.refused = refused;
  }
}

export function compileSessionListQueryRequest(value: unknown): unknown {
  const request = requestRecordSchema.safeParse(value);
  if (
    !request.success ||
    request.data[LIST_QUERY_EXPRESSION_PARAM] === undefined
  ) {
    return value;
  }
  const { [LIST_QUERY_EXPRESSION_PARAM]: listQuery, ...rest } = request.data;
  const mixed = Object.keys(rest).find(
    (name) => rest[name] !== undefined && isExpressionAxisParam(name)
  );
  if (mixed !== undefined) {
    const field = SESSION_LIST_FIELD_BY_LEGACY_PARAM.get(mixed);
    throw new SessionListQueryRefusedError(
      malformed(field === undefined ? {} : { field })
    );
  }
  const parsed = parseListQueryExpressionValue(listQuery);
  if (!parsed.ok) {
    throw new SessionListQueryRefusedError(parsed.refused);
  }
  const lowered = lowerSessionListQueryExpression(
    parsed.expression,
    DESKTOP_SESSION_LIST_QUERY_CAPABILITY,
    DESKTOP_LOWERING_TARGET
  );
  if (!lowered.ok) {
    throw new SessionListQueryRefusedError(lowered.refused);
  }
  return { ...rest, ...lowered.params };
}

const requestRecordSchema = z.record(z.string(), z.unknown());

function isExpressionAxisParam(name: string): boolean {
  return isListQueryAxisParam(name, SESSION_LIST_QUERY_VOCABULARY);
}

type RepeatableQueryParam = {
  [K in keyof SharedAgentSessionsQuery]-?: NonNullable<
    SharedAgentSessionsQuery[K]
  > extends readonly string[]
    ? K
    : never;
}[keyof SharedAgentSessionsQuery];

const REPEATABLE_QUERY_PARAMS: Readonly<Record<RepeatableQueryParam, true>> = {
  statuses: true,
  userIds: true,
  repositories: true,
  harnesses: true,
  models: true,
  autonomyTiers: true,
  costBuckets: true,
  changePresence: true,
  prAssociation: true,
  priorities: true,
  sorts: true,
};

const DESKTOP_LOWERING_TARGET: SessionListLoweringTarget = {
  acceptedParams: new Set(Object.keys(sharedAgentSessionsQueryShape)),
  repeatableParams: new Set(Object.keys(REPEATABLE_QUERY_PARAMS)),
};
