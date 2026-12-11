import type { Prisma } from "@repo/database";

export type StoredValue = {
  key: StoredValueKey;
  target: StoredValueTarget;
  columns: readonly string[];
  derivationVersion: number;
  batchSize: number;
  inputs: readonly StoredValueInput[];
  recomputeSql(
    organizationId: string,
    targetIds: readonly string[]
  ): Prisma.Sql;
};

export type StoredValueTarget = {
  table: string;
  keyColumn: string;
  keyType: "uuid" | "text";
};

export type StoredValueInput = {
  table: string;
  pairColumns: readonly string[];
  orgExpr: string | null;
  columns: readonly string[];
  subjects: readonly StoredValueSubject[];
};

export type StoredValueSubject = {
  kind: StoredValueSubjectKind;
  expr: string;
  fanOut: StoredValueFanOut;
  reason?: string;
};

export const StoredValueKey = {
  SessionLinkFacts: "session_link_facts",
  VerifiedPublication: "verified_publication",
  RepositoryAuthority: "repository_authority",
  PullRequestAndChanges: "pull_request_and_changes",
  LastActivity: "last_activity",
} as const;
export type StoredValueKey =
  (typeof StoredValueKey)[keyof typeof StoredValueKey];

export const StoredValueSubjectKind = {
  Branch: "branch",
  Artifact: "artifact",
  Repository: "repository",
  Organization: "organization",
  PullRequest: "pull_request",
  PullRequestRepository: "pull_request_repository",
  InstallationRepositoryName: "installation_repository_name",
  RepositoryName: "repository_name",
  All: "all",
} as const;
export type StoredValueSubjectKind =
  (typeof StoredValueSubjectKind)[keyof typeof StoredValueSubjectKind];

export const StoredValuePriority = {
  Fresh: 0,
  FanOut: 1,
  Backfill: 2,
} as const;
export type StoredValuePriority =
  (typeof StoredValuePriority)[keyof typeof StoredValuePriority];

export const StoredValueFanOut = {
  One: "one",
  Repository: "repository",
  Organization: "organization",
  All: "all",
} as const;
export type StoredValueFanOut =
  (typeof StoredValueFanOut)[keyof typeof StoredValueFanOut];
