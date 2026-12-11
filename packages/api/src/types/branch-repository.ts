const LEADING_SLASHES_RE = /^\/+/;
const TRAILING_SLASHES_RE = /\/+$/;

export function normalizeRepoFullName(fullName: string): string {
  let next = fullName
    .trim()
    .replace(LEADING_SLASHES_RE, "")
    .replace(TRAILING_SLASHES_RE, "");
  if (next.toLowerCase().endsWith(".git")) {
    next = next.slice(0, -".git".length);
  }
  return next.replace(TRAILING_SLASHES_RE, "").toLowerCase();
}

export type RepositoryIdentity = { owner: string; repo: string };

export function parseRepositoryFullName(
  fullName: string
): RepositoryIdentity | null {
  const [owner, repo, ...extra] = fullName.split("/");
  if (!(owner && repo) || extra.length > 0) {
    return null;
  }
  return { owner, repo };
}
