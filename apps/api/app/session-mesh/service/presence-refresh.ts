import { isDeepStrictEqual } from "node:util";

export const SESSION_MESH_PRESENCE_REFRESH_MS = 30_000;

type PresenceState = {
  label?: string | null;
  repository: string;
  revision: string;
  dirtyStateHash?: string | null;
  configurationHash?: string | null;
  harness: string;
  capabilities: unknown;
  lineage: unknown;
  context: unknown;
  paths: unknown;
  symbols: unknown;
};

const JSON_FIELDS = [
  "capabilities",
  "lineage",
  "context",
  "paths",
  "symbols",
] as const;

export function isSessionMeshPresenceCurrent(input: {
  stored: PresenceState & { expiresAt: Date };
  next: PresenceState;
  now: number;
  lifetimeMs: number;
}): boolean {
  const { stored, next, now, lifetimeMs } = input;
  const refreshMs = Math.min(SESSION_MESH_PRESENCE_REFRESH_MS, lifetimeMs / 3);
  if (stored.expiresAt.getTime() - now < lifetimeMs - refreshMs) {
    return false;
  }
  return (
    (stored.label ?? null) === (next.label ?? null) &&
    stored.repository === next.repository &&
    stored.revision === next.revision &&
    (stored.dirtyStateHash ?? null) === (next.dirtyStateHash ?? null) &&
    (stored.configurationHash ?? null) === (next.configurationHash ?? null) &&
    stored.harness === next.harness &&
    JSON_FIELDS.every((field) =>
      isDeepStrictEqual(stored[field], asStored(next[field]))
    )
  );
}

function asStored(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value));
}
