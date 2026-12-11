export function otlpIdentityValues(input: {
  resourceAttributes?: Record<string, unknown>[];
  names?: string[];
}): string[] {
  const values: string[] = [];
  for (const name of input.names ?? []) {
    values.push(name);
  }
  for (const attributes of input.resourceAttributes ?? []) {
    for (const [key, value] of Object.entries(attributes)) {
      values.push(key, String(value));
    }
  }
  return values.map((value) => value.toLowerCase());
}

export function identifiesClaude(values: string[]): boolean {
  return values.some(isClaudeIdentifier);
}

export function identifiesCodex(values: string[]): boolean {
  return values.some(isCodexIdentifier);
}

function isClaudeIdentifier(value: string): boolean {
  return (
    value === "claude-code" ||
    value === "claude_code" ||
    value.startsWith("claude-code.") ||
    value.startsWith("claude_code.")
  );
}

function isCodexIdentifier(value: string): boolean {
  return (
    value === "codex" ||
    value.startsWith("codex-") ||
    value.startsWith("codex_")
  );
}
