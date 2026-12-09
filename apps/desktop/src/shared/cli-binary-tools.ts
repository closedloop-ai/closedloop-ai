export const CLI_BINARY_TOOLS = [
  "claude",
  "codex",
  "cursor",
  "opencode",
  "python3",
  "git",
] as const;

export type CliBinaryTool = (typeof CLI_BINARY_TOOLS)[number];

export const LEGACY_CLI_BINARY_TOOLS = ["gh"] as const;

export type LegacyCliBinaryTool = (typeof LEGACY_CLI_BINARY_TOOLS)[number];

export type PersistedCliBinaryTool = CliBinaryTool | LegacyCliBinaryTool;

export type CurrentBinaryPaths = Partial<Record<CliBinaryTool, string>>;

export type BinaryPaths = Partial<Record<PersistedCliBinaryTool, string>>;

export const CliBinaryToolKeyStatus = {
  Current: "current",
  Legacy: "legacy",
  Unknown: "unknown",
} as const;

export type CliBinaryToolKeyStatus =
  (typeof CliBinaryToolKeyStatus)[keyof typeof CliBinaryToolKeyStatus];

export function classifyCliBinaryToolKey(key: string): CliBinaryToolKeyStatus {
  if ((CLI_BINARY_TOOLS as readonly string[]).includes(key)) {
    return CliBinaryToolKeyStatus.Current;
  }
  if ((LEGACY_CLI_BINARY_TOOLS as readonly string[]).includes(key)) {
    return CliBinaryToolKeyStatus.Legacy;
  }
  return CliBinaryToolKeyStatus.Unknown;
}

export function isCurrentCliBinaryTool(key: string): key is CliBinaryTool {
  return classifyCliBinaryToolKey(key) === CliBinaryToolKeyStatus.Current;
}

export function stripLegacyCliBinaryPaths(
  paths: BinaryPaths | undefined
): CurrentBinaryPaths {
  const current: CurrentBinaryPaths = {};
  for (const [key, value] of Object.entries(paths ?? {})) {
    if (isCurrentCliBinaryTool(key) && typeof value === "string") {
      current[key] = value;
    }
  }
  return current;
}

export type BinaryResolveSource =
  | "override"
  | "override_invalid"
  | "path"
  | "known_location"
  | "fallback";
