export const CLAUDE_SUBAGENT_INSTANCE_RE = /^claude subagent [0-9a-f]{4,}$/i;

export const ROLLED_UP_SUBAGENT_KEY = "general-purpose";

export function normalizeSubagentIdentity(
  kind: string,
  key: string | null,
  name: string | null
): { key: string | null; name: string | null } {
  if (kind !== "subagent") {
    return { key, name };
  }
  const probe = (key ?? name ?? "").trim();
  if (CLAUDE_SUBAGENT_INSTANCE_RE.test(probe)) {
    return { key: ROLLED_UP_SUBAGENT_KEY, name: ROLLED_UP_SUBAGENT_KEY };
  }
  return { key, name };
}

export function isRolledUpSubagentIdentity(kind: string, key: string): boolean {
  return kind === "subagent" && key === ROLLED_UP_SUBAGENT_KEY;
}

export function componentKeyRollsUpToGeneralPurpose(
  componentKey: string | null
): boolean {
  const probe = (componentKey ?? "").trim();
  return (
    probe === ROLLED_UP_SUBAGENT_KEY || CLAUDE_SUBAGENT_INSTANCE_RE.test(probe)
  );
}

export function isRolledUpSubagentKey(componentKey: string | null): boolean {
  return (componentKey ?? "").trim() === ROLLED_UP_SUBAGENT_KEY;
}
