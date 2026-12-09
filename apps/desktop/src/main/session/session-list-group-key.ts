import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { z } from "zod";
import type { SharedAgentSessionsGroupRequest } from "../../shared/shared-agent-sessions-contract.js";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";

const SESSION_GROUP_FIELD = {
  [SessionListField.Status]: {
    value: (session) => session.status,
    key: (value) =>
      value !== null && PERSISTED_SESSION_STATUSES.has(value)
        ? value
        : SESSION_STATUS.ACTIVE,
  },
  [SessionListField.User]: {
    value: (session) => session.userId ?? null,
    key: (value) => value || null,
  },
  [SessionListField.Harness]: {
    value: (session) => session.harness ?? null,
    key: (value) => blankAsNull(btrim(value)?.toLowerCase()),
  },
  [SessionListField.Model]: {
    value: (session) => session.model ?? null,
    key: (value) => blankAsNull(btrim(value)),
  },
  [SessionListField.Priority]: {
    value: (session) => session.priority ?? null,
    key: (value) => value,
  },
} as const satisfies Partial<Record<SessionListField, SessionGroupFieldFold>>;

export type LocalSessionGroupField = keyof typeof SESSION_GROUP_FIELD;

export type SessionGroupLevel = {
  field: LocalSessionGroupField;
  key: string | null;
};

export type SessionGroupPredicate = SessionGroupLevel & {
  secondary?: SessionGroupLevel;
};

export function sessionGroupKey(
  session: SyncedAgentSession,
  field: LocalSessionGroupField
): string | null {
  const fold = SESSION_GROUP_FIELD[field];
  return fold.key(fold.value(session));
}

export function sessionGroupKeyOfValue(
  field: LocalSessionGroupField,
  value: string | null
): string | null {
  return SESSION_GROUP_FIELD[field].key(value);
}

export function isLocalSessionGroupField(
  value: unknown
): value is LocalSessionGroupField {
  return typeof value === "string" && Object.hasOwn(SESSION_GROUP_FIELD, value);
}

export function matchesSessionGroup(
  session: SyncedAgentSession,
  group: SessionGroupPredicate
): boolean {
  if (sessionGroupKey(session, group.field) !== group.key) {
    return false;
  }
  const { secondary } = group;
  return (
    secondary === undefined ||
    sessionGroupKey(session, secondary.field) === secondary.key
  );
}

export function parseSessionGroupPredicate(
  value: unknown
): SessionGroupPredicate | null | undefined {
  if (value === undefined) {
    return null;
  }
  const parsed = groupRequestSchema.safeParse(value);
  if (!parsed.success) {
    return;
  }
  const { groupBy, groupKey, secondaryGroupBy, secondaryGroupKey } =
    parsed.data;
  const primary = groupLevel(groupBy, groupKey);
  if (secondaryGroupBy === undefined && secondaryGroupKey === undefined) {
    return primary;
  }
  const secondary = groupLevel(secondaryGroupBy, secondaryGroupKey);
  return primary === undefined || secondary === undefined
    ? undefined
    : { ...primary, secondary };
}

function groupLevel(
  field: string | undefined,
  key: string | undefined
): SessionGroupLevel | undefined {
  if (!isLocalSessionGroupField(field) || key === undefined) {
    return;
  }
  return { field, key: key === LIST_PAGE_EMPTY_GROUP_KEY ? null : key };
}

function btrim(value: string | null | undefined): string | undefined {
  return value?.replace(EDGE_SPACES, "");
}

function blankAsNull(value: string | undefined): string | null {
  return value ? value : null;
}

type SessionGroupFieldFold = {
  value: (session: SyncedAgentSession) => string | null;
  key: (value: string | null) => string | null;
};

const EDGE_SPACES = /^ +| +$/g;

const PERSISTED_SESSION_STATUSES: ReadonlySet<string> = new Set(
  Object.values(SESSION_STATUS)
);

const groupRequestSchema = z
  .object({
    groupBy: z.string(),
    groupKey: z.string(),
    secondaryGroupBy: z.string().optional(),
    secondaryGroupKey: z.string().optional(),
  })
  .strict() satisfies z.ZodType<SharedAgentSessionsGroupRequest>;
