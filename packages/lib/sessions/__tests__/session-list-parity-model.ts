import type { Priority } from "@repo/api/src/types/common";
import {
  LIST_QUERY_EXPRESSION_VERSION,
  type ListEmptinessClause,
  type ListFilterClause,
  ListFilterOperator,
  type ListIsAnyOfClause,
  type ListIsBetweenClause,
  type ListQueryExpression,
  type ListQueryRefusal,
  ListSortDirection,
  type ListSortRule,
} from "@repo/api/src/types/list-query-expression";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import {
  SESSION_STATUS,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import { Harness } from "../../harness/types";

export const SESSION_LIST_PARITY_PROJECT_ID =
  "00000000-0000-4000-8000-000000009584";

export const SESSION_LIST_PARITY_HEADLESS_AUTONOMY = 100;

export const SessionListParityOwner = {
  A: "ownerA",
  B: "ownerB",
} as const;
export type SessionListParityOwner =
  (typeof SessionListParityOwner)[keyof typeof SessionListParityOwner];

export const SESSION_LIST_PARITY_OWNER_NAMES: Readonly<
  Record<SessionListParityOwner, { firstName: string; lastName: string }>
> = {
  [SessionListParityOwner.A]: { firstName: "Zed", lastName: "Adams" },
  [SessionListParityOwner.B]: { firstName: "Émile", lastName: "Brun" },
};

export const SessionListParityPullRequest = {
  None: "none",
  Linked: "linked",
  AuthoredWithoutBranch: "authoredWithoutBranch",
} as const;
export type SessionListParityPullRequest =
  (typeof SessionListParityPullRequest)[keyof typeof SessionListParityPullRequest];

export type SessionListParityRow = {
  key: string;
  owner: SessionListParityOwner;
  status: SessionStatus;
  harness: string;
  model: string | null;
  repositoryFullName: string;
  costUsd: number | null;
  sessionTotalCostUsd?: number;
  turns: number;
  linesAdded: number;
  pullRequest: SessionListParityPullRequest;
  priority: Priority | null;
  autonomy: number | null;
  startedAt: string;
  lastActivityAt: string;
  updatedAt: string;
  endedAt: string | null;
};

export const SessionListParityCaseKind = {
  Conform: "conform",
  DesktopRefusal: "desktopRefusal",
  KnownDivergence: "knownDivergence",
} as const;
export type SessionListParityCaseKind =
  (typeof SessionListParityCaseKind)[keyof typeof SessionListParityCaseKind];

export const SessionListKnownDivergence = {
  TieOrderByHostIdentity: "tieOrderByHostIdentity",
  HydratedTieByCursorOrder: "hydratedTieByCursorOrder",
  ModelUnknownFold: "modelUnknownFold",
  PullRequestWithoutBranch: "pullRequestWithoutBranch",
  CostSource: "costSource",
} as const;
export type SessionListKnownDivergence =
  (typeof SessionListKnownDivergence)[keyof typeof SessionListKnownDivergence];

export const SESSION_LIST_KNOWN_DIVERGENCE_OWNER: Readonly<
  Record<SessionListKnownDivergence, string>
> = {
  [SessionListKnownDivergence.TieOrderByHostIdentity]: "ISS-9584",
  [SessionListKnownDivergence.HydratedTieByCursorOrder]: "ISS-9584",
  [SessionListKnownDivergence.ModelUnknownFold]: "ISS-9585",
  [SessionListKnownDivergence.PullRequestWithoutBranch]: "ISS-9585",
  [SessionListKnownDivergence.CostSource]: "ISS-9585",
};

export type SessionListParityPage = { limit: number; offset: number };

type CaseBase = {
  name: string;
  expression: ListQueryExpression;
  page?: SessionListParityPage;
  expectedTotal?: number;
  timeZones?: { cloud: string; desktop: string };
};

export type ConformCase = CaseBase & {
  kind: typeof SessionListParityCaseKind.Conform;
  expectedKeys: readonly string[];
};

export type DesktopRefusalCase = CaseBase & {
  kind: typeof SessionListParityCaseKind.DesktopRefusal;
  cloudExpectedKeys: readonly string[];
  desktopRefusal: ListQueryRefusal;
};

export type CloudDivergenceExpectation =
  | { keys: readonly string[] }
  | { byHostIdentityDesc: readonly string[] };

export type KnownDivergenceCase = CaseBase & {
  kind: typeof SessionListParityCaseKind.KnownDivergence;
  divergence: SessionListKnownDivergence;
  cloud: CloudDivergenceExpectation;
  desktopExpectedKeys: readonly string[];
};

export type SessionListParityCase =
  | ConformCase
  | DesktopRefusalCase
  | KnownDivergenceCase;

export type SessionListParityScenario = {
  name: string;
  rows: readonly SessionListParityRow[];
  cases: readonly SessionListParityCase[];
};

export function bindParityOwners(
  expression: ListQueryExpression,
  ownerIds: Readonly<Record<SessionListParityOwner, string>>
): ListQueryExpression {
  if (!expression.filters) {
    return expression;
  }
  return {
    ...expression,
    filters: expression.filters.map((clause) =>
      clause.field === SessionListField.User &&
      clause.operator === ListFilterOperator.IsAnyOf
        ? {
            ...clause,
            values: clause.values.map((value) =>
              isParityOwner(value) ? ownerIds[value] : value
            ),
          }
        : clause
    ),
  };
}

const ROW_DEFAULTS: Omit<SessionListParityRow, "key"> = {
  owner: SessionListParityOwner.A,
  status: SESSION_STATUS.INACTIVE,
  harness: Harness.Claude,
  model: "amber",
  repositoryFullName: "org/alpha",
  costUsd: 1,
  turns: 0,
  linesAdded: 0,
  pullRequest: SessionListParityPullRequest.None,
  priority: null,
  autonomy: null,
  startedAt: "2026-06-10T08:00:00.000Z",
  lastActivityAt: "2026-06-12T08:00:00.000Z",
  updatedAt: "2026-06-12T08:00:00.000Z",
  endedAt: null,
};

export function row(
  fields: Partial<SessionListParityRow> & Pick<SessionListParityRow, "key">
): SessionListParityRow {
  return { ...ROW_DEFAULTS, ...fields };
}

function expression(
  filters: readonly ListFilterClause[],
  sorts: readonly ListSortRule[]
): ListQueryExpression {
  return {
    version: LIST_QUERY_EXPRESSION_VERSION,
    ...(filters.length > 0 ? { filters: [...filters] } : {}),
    ...(sorts.length > 0 ? { sorts: [...sorts] } : {}),
  };
}

export function conform(
  name: string,
  filters: readonly ListFilterClause[],
  sorts: readonly ListSortRule[],
  expectedKeys: readonly string[]
): ConformCase {
  return {
    kind: SessionListParityCaseKind.Conform,
    name,
    expression: expression(filters, sorts),
    expectedKeys,
  };
}

export function refusal(
  name: string,
  filters: readonly ListFilterClause[],
  sorts: readonly ListSortRule[],
  cloudExpectedKeys: readonly string[],
  desktopRefusal: ListQueryRefusal
): DesktopRefusalCase {
  return {
    kind: SessionListParityCaseKind.DesktopRefusal,
    name,
    expression: expression(filters, sorts),
    cloudExpectedKeys,
    desktopRefusal,
  };
}

export function divergence(
  name: string,
  kind: SessionListKnownDivergence,
  filters: readonly ListFilterClause[],
  sorts: readonly ListSortRule[],
  cloud: CloudDivergenceExpectation,
  desktopExpectedKeys: readonly string[]
): KnownDivergenceCase {
  return {
    kind: SessionListParityCaseKind.KnownDivergence,
    name,
    divergence: kind,
    expression: expression(filters, sorts),
    cloud,
    desktopExpectedKeys,
  };
}

export function anyOf(
  field: SessionListField,
  values: string[],
  includeEmpty?: boolean
): ListIsAnyOfClause {
  return {
    field,
    operator: ListFilterOperator.IsAnyOf,
    values,
    ...(includeEmpty === undefined ? {} : { includeEmpty }),
  };
}

export function emptiness(
  field: SessionListField,
  operator:
    | typeof ListFilterOperator.IsEmpty
    | typeof ListFilterOperator.IsNotEmpty
): ListEmptinessClause {
  return { field, operator };
}

export function between(
  field: SessionListField,
  min: string,
  max: string
): ListIsBetweenClause {
  return { field, operator: ListFilterOperator.IsBetween, min, max };
}

export function asc(field: SessionListField): ListSortRule {
  return { field, direction: ListSortDirection.Asc };
}

export function desc(field: SessionListField): ListSortRule {
  return { field, direction: ListSortDirection.Desc };
}

export function parityCasesOf<K extends SessionListParityCaseKind>(
  scenario: SessionListParityScenario,
  kind: K
): Extract<SessionListParityCase, { kind: K }>[] {
  return scenario.cases.filter(
    (parityCase): parityCase is Extract<SessionListParityCase, { kind: K }> =>
      parityCase.kind === kind
  );
}

function isParityOwner(value: unknown): value is SessionListParityOwner {
  return Object.values<unknown>(SessionListParityOwner).includes(value);
}

export function parityTotalOf(
  parityCase: Pick<CaseBase, "expectedTotal">,
  keys: readonly string[]
): number {
  return parityCase.expectedTotal ?? keys.length;
}

export type SessionListParityRead = { keys: string[]; total: number };
