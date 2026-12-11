import {
  RETIRED_DISPLAY_FACET_SPELLINGS,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS as CANONICAL_SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";

export type SessionStatusFilterOption = {
  value: string;
  label: string;
};

export const SESSION_STATUS_LABELS = CANONICAL_SESSION_STATUS_LABELS;

export const SessionStatusFacetValue = {
  Active: SESSION_STATUS.ACTIVE,
  Inactive: SESSION_STATUS.INACTIVE,
  Error: SESSION_STATUS.ERROR,
} as const;
export type SessionStatusFacetValue =
  (typeof SessionStatusFacetValue)[keyof typeof SessionStatusFacetValue];

export const SESSION_STATUS_FILTER_OPTIONS: readonly SessionStatusFilterOption[] =
  Object.values(SessionStatusFacetValue).map((value) => ({
    value,
    label: SESSION_STATUS_LABELS[value],
  }));

export function isSessionStatusFacetValue(
  value: string
): value is SessionStatusFacetValue {
  return (Object.values(SessionStatusFacetValue) as string[]).includes(value);
}

const RETIRED_STATUS_FACET_VALUES: ReadonlySet<string> = new Set(
  RETIRED_DISPLAY_FACET_SPELLINGS
);

export function dedupeSessionStatusFacetValues(
  values: readonly string[]
): string[] {
  return [...new Set(values)].filter(
    (value) => !RETIRED_STATUS_FACET_VALUES.has(value)
  );
}
