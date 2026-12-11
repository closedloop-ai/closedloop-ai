export function portableDefinitionPath(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (!isMachineAbsolutePath(trimmed)) {
    return trimmed;
  }
  return agentConfigTail(trimmed);
}

export function isMachineAbsolutePath(value: string): boolean {
  return MACHINE_ABSOLUTE_PATH.test(value);
}

const MACHINE_ABSOLUTE_PATH = /^(?:[/~\\]|[A-Za-z]:[/\\])/;

const PATH_SEPARATOR = /[/\\]/;

const AGENT_CONFIG_ROOTS = new Set([
  ".claude",
  ".codex",
  ".agents",
  ".opencode",
]);

function agentConfigTail(value: string): string | null {
  const segments = value.split(PATH_SEPARATOR);
  const anchor = segments.findIndex((segment) =>
    AGENT_CONFIG_ROOTS.has(segment)
  );
  return anchor === -1 ? null : segments.slice(anchor).join("/");
}
