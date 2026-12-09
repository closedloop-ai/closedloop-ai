import { GroupEmptyBand } from "@repo/api/src/types/custom-field-capabilities";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { sessionRowOwner } from "../../lib/session-owner";
import {
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_MODEL_COLUMN_ID,
  SESSIONS_OWNER_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "../../lib/sessions-table-columns";
import { UNASSIGNED_OWNER_ID } from "./sessions-list-view-state";

export type SessionsGroupFieldSpec = {
  canonicalValue: ((row: SessionTableRow) => string | undefined) | null;
  emptyBand: GroupEmptyBand;
};

export function ownerName(row: SessionTableRow): string {
  return sessionRowOwner(row)?.name ?? UNASSIGNED_ASSIGNEE_LABEL;
}

export function ownerId(row: SessionTableRow): string {
  return sessionRowOwner(row)?.id ?? UNASSIGNED_OWNER_ID;
}

function statusGroupValue(row: SessionTableRow): string | undefined {
  const lifecycle: readonly string[] = Object.values(SESSION_STATUS);
  return lifecycle.includes(row.status) ? row.status : undefined;
}

export const SESSIONS_GROUP_FIELDS = {
  [SESSIONS_STATUS_COLUMN_ID]: {
    canonicalValue: statusGroupValue,
    emptyBand: GroupEmptyBand.Undetermined,
  },

  [SESSIONS_OWNER_COLUMN_ID]: {
    canonicalValue: null,
    emptyBand: GroupEmptyBand.Undetermined,
  },
  [SESSIONS_HARNESS_COLUMN_ID]: {
    canonicalValue: null,
    emptyBand: GroupEmptyBand.Undetermined,
  },
  [SESSIONS_MODEL_COLUMN_ID]: {
    canonicalValue: null,
    emptyBand: GroupEmptyBand.Undetermined,
  },

  [SESSIONS_PRIORITY_COLUMN_ID]: {
    canonicalValue: null,
    emptyBand: GroupEmptyBand.Undetermined,
  },
} as const satisfies Record<string, SessionsGroupFieldSpec>;

export type SessionsGroupableColumnId = keyof typeof SESSIONS_GROUP_FIELDS;

const SPEC_BY_FIELD_ID: Record<string, SessionsGroupFieldSpec> = Object.assign(
  Object.create(null),
  SESSIONS_GROUP_FIELDS
);

export function sessionsGroupCanonicalValue(
  field: string,
  row: SessionTableRow
): string | undefined {
  return SPEC_BY_FIELD_ID[field]?.canonicalValue?.(row);
}
