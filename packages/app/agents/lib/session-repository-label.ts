import { normalizeRepositoryIdentity } from "@repo/lib/sessions/repository-identity";

export type SessionRepositorySource = {
  repositoryFullName?: string | null;
  repo?: string | null;
};

export const SESSION_REPOSITORY_UNKNOWN_LABEL = "Unknown";

export const SESSION_REPOSITORY_MALFORMED_TOOLTIP =
  "A repository was recorded for this session, but the stored value is not a readable repository name.";

const GITHUB_REPO_PATH_REGEX = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

export function resolveSessionRepositoryFullName(
  session: SessionRepositorySource
): string | null {
  return (
    normalizeRepositoryIdentity(session.repositoryFullName) ??
    normalizeRepositoryIdentity(session.repo)
  );
}

export function resolveSessionRepositoryLabel(
  session: SessionRepositorySource
): string {
  return (
    resolveSessionRepositoryFullName(session) ??
    SESSION_REPOSITORY_UNKNOWN_LABEL
  );
}

export function toGitHubRepoPath(
  value: string | null | undefined
): string | null {
  const trimmed = value?.trim();
  if (!(trimmed && GITHUB_REPO_PATH_REGEX.test(trimmed))) {
    return null;
  }

  return trimmed;
}

export const SessionRepositoryDisplayKind = {
  Resolved: "resolved",
  Absent: "absent",
  Malformed: "malformed",
} as const;
export type SessionRepositoryDisplayKind =
  (typeof SessionRepositoryDisplayKind)[keyof typeof SessionRepositoryDisplayKind];

export type SessionRepositoryDisplay =
  | { kind: typeof SessionRepositoryDisplayKind.Resolved; label: string }
  | { kind: typeof SessionRepositoryDisplayKind.Absent }
  | { kind: typeof SessionRepositoryDisplayKind.Malformed };

export function resolveSessionRepositoryDisplay(
  session: SessionRepositorySource
): SessionRepositoryDisplay {
  const label = resolveSessionRepositoryFullName(session);
  if (label) {
    return { kind: SessionRepositoryDisplayKind.Resolved, label };
  }
  const carriesStoredValue =
    typeof session.repositoryFullName === "string" ||
    typeof session.repo === "string";
  return carriesStoredValue
    ? { kind: SessionRepositoryDisplayKind.Malformed }
    : { kind: SessionRepositoryDisplayKind.Absent };
}
