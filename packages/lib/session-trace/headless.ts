export const HEADLESS_ENTRYPOINT_PREFIXES = ["sdk-"] as const;
export const HEADLESS_ENTRYPOINT_TOKENS = ["exec"] as const;
export const HEADLESS_PERMISSION_MODES = ["bypassPermissions"] as const;

export type HeadlessSignal = {
  entrypoint?: string | null;
  permissionMode?: string | null;
};

export function isHeadlessEntrypoint(
  entrypoint: string | null | undefined
): boolean {
  return classifyEntrypoint(entrypoint) === EntrypointClass.Headless;
}

export const EntrypointClass = {
  Headless: "headless",
  KnownInteractive: "known-interactive",
  UnrecognizedInteractive: "unrecognized-interactive",
  Absent: "absent",
} as const;

export type EntrypointClass =
  (typeof EntrypointClass)[keyof typeof EntrypointClass];

export const KNOWN_INTERACTIVE_ENTRYPOINTS: ReadonlySet<string> = new Set([
  "claude",
  "claude-desktop",
  "cli",
  "codex",
  "codex desktop",
  "codex-tui",
  "codex_cli_rs",
  "codex_sdk_ts",
  "codex_vscode",
  "copilot",
  "cursor",
  "grok",
  "opencode",
  "vscode",
]);

export function classifyEntrypoint(
  entrypoint: string | null | undefined
): EntrypointClass {
  if (entrypoint === null || entrypoint === undefined || entrypoint === "") {
    return EntrypointClass.Absent;
  }
  const normalized = entrypoint.toLowerCase();
  const headless =
    HEADLESS_ENTRYPOINT_PREFIXES.some((prefix) =>
      normalized.startsWith(prefix)
    ) || HEADLESS_ENTRYPOINT_TOKENS.some((token) => normalized.includes(token));
  if (headless) {
    return EntrypointClass.Headless;
  }
  return KNOWN_INTERACTIVE_ENTRYPOINTS.has(normalized)
    ? EntrypointClass.KnownInteractive
    : EntrypointClass.UnrecognizedInteractive;
}

export function isHeadlessSession(signal: HeadlessSignal): boolean {
  const permissionMode = signal.permissionMode ?? null;
  return (
    isHeadlessEntrypoint(signal.entrypoint ?? null) ||
    (permissionMode !== null &&
      (HEADLESS_PERMISSION_MODES as readonly string[]).includes(permissionMode))
  );
}
