export const SessionMeshHarness = {
  Claude: "claude",
  Codex: "codex",
  Grok: "grok",
} as const;
export type SessionMeshHarness =
  (typeof SessionMeshHarness)[keyof typeof SessionMeshHarness];
