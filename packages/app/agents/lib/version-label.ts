import type { ComponentVersion } from "@repo/api/src/types/agent-component";

export function coerceHash(hash: unknown): string {
  if (typeof hash === "string") {
    return hash;
  }
  if (
    typeof hash === "number" ||
    typeof hash === "bigint" ||
    typeof hash === "boolean"
  ) {
    return String(hash);
  }
  return "";
}

export function versionLabelForHash(
  hash: string | null | undefined,
  versions: readonly ComponentVersion[]
): string | null {
  const safeHash = coerceHash(hash);
  if (!safeHash) {
    return null;
  }
  const index = versions.findIndex((v) => coerceHash(v.hash) === safeHash);
  if (index === -1) {
    return `#${safeHash.slice(0, 7)}`;
  }
  return versions[index].isCurrent
    ? "Current"
    : `Rev ${versions.length - index}`;
}

export function versionLabelBySession(
  usageSessions: readonly {
    sessionId: string;
    versionHash?: string | null;
  }[],
  versions: readonly ComponentVersion[]
): Map<string, string> {
  const out = new Map<string, string>();
  for (const usage of usageSessions) {
    const label = versionLabelForHash(usage.versionHash, versions);
    if (label !== null) {
      out.set(usage.sessionId, label);
    }
  }
  return out;
}

export function versionLabelByBranch(
  usageSessions: readonly {
    branchName?: string | null;
    versionHash?: string | null;
  }[],
  versions: readonly ComponentVersion[]
): Map<string, string> {
  const out = new Map<string, string>();
  for (const usage of usageSessions) {
    if (!usage.branchName) {
      continue;
    }
    const label = versionLabelForHash(usage.versionHash, versions);
    if (label !== null && !out.has(usage.branchName)) {
      out.set(usage.branchName, label);
    }
  }
  return out;
}
