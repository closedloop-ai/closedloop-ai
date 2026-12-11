import type { ComputeTarget } from "@repo/api/src/types/compute-target";

const SEMVER_REGEX = /^(\d+)\.(\d+)\.(\d+)(?:[.-].*)?$/;
const VERSION_VALIDATION_REGEX = /^\d+\.\d+\.\d+(?:[.-].*)?$/;

function normalizeVersion(version: string): string {
  return version.startsWith("v") || version.startsWith("V")
    ? version.slice(1)
    : version;
}
const MAX_VERSION_LENGTH = 50;

export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const matchA = SEMVER_REGEX.exec(normalizeVersion(a));
  const matchB = SEMVER_REGEX.exec(normalizeVersion(b));

  if (!(matchA && matchB)) {
    return null;
  }

  const [, aMajorStr, aMinorStr, aPatchStr] = matchA;
  const [, bMajorStr, bMinorStr, bPatchStr] = matchB;

  const aMajor = Number.parseInt(aMajorStr, 10);
  const aMinor = Number.parseInt(aMinorStr, 10);
  const aPatch = Number.parseInt(aPatchStr, 10);

  const bMajor = Number.parseInt(bMajorStr, 10);
  const bMinor = Number.parseInt(bMinorStr, 10);
  const bPatch = Number.parseInt(bPatchStr, 10);

  if (aMajor !== bMajor) {
    return aMajor < bMajor ? -1 : 1;
  }

  if (aMinor !== bMinor) {
    return aMinor < bMinor ? -1 : 1;
  }

  if (aPatch !== bPatch) {
    return aPatch < bPatch ? -1 : 1;
  }

  return 0;
}

export function isUpdateAvailable(
  currentVersion: string | undefined,
  latestVersion: string
): boolean {
  if (!currentVersion) {
    return false;
  }

  return compareVersions(currentVersion, latestVersion) === -1;
}

export function getPluginVersion(target: ComputeTarget): string | undefined {
  const capabilities = target.capabilities as Record<string, unknown>;
  const version = capabilities.pluginVersion;

  if (typeof version === "string" && version.length > 0) {
    return version;
  }

  return undefined;
}

export function validatePluginVersion(
  version: string | undefined
): string | undefined {
  if (!version) {
    return undefined;
  }

  const normalized = normalizeVersion(version);
  if (!VERSION_VALIDATION_REGEX.exec(normalized)) {
    return undefined;
  }

  return normalized.slice(0, MAX_VERSION_LENGTH);
}
