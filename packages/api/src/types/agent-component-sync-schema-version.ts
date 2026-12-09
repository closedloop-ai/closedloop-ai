export const AGENT_COMPONENT_SYNC_SCHEMA_VERSION_V1 = 1 as const;

export const ACCEPTED_AGENT_COMPONENT_SYNC_SCHEMA_VERSIONS = [
  AGENT_COMPONENT_SYNC_SCHEMA_VERSION_V1,
] as const;

export type AcceptedAgentComponentSyncSchemaVersion =
  (typeof ACCEPTED_AGENT_COMPONENT_SYNC_SCHEMA_VERSIONS)[number];

export const AGENT_COMPONENT_SYNC_SCHEMA_VERSION =
  AGENT_COMPONENT_SYNC_SCHEMA_VERSION_V1;

export const currentAgentComponentSyncSchemaVersion: typeof AGENT_COMPONENT_SYNC_SCHEMA_VERSION_V1 =
  AGENT_COMPONENT_SYNC_SCHEMA_VERSION;

function isWireSchemaVersion(version: unknown): version is number {
  return (
    typeof version === "number" && Number.isSafeInteger(version) && version > 0
  );
}

export function isAcceptedAgentComponentSyncSchemaVersion(
  version: unknown,
  accepted: readonly number[] = ACCEPTED_AGENT_COMPONENT_SYNC_SCHEMA_VERSIONS
): boolean {
  return (
    isWireSchemaVersion(version) &&
    accepted.some((candidate) => candidate === version)
  );
}

export function isAgentComponentSyncSchemaVersionSkew(
  version: unknown,
  accepted: readonly number[] = ACCEPTED_AGENT_COMPONENT_SYNC_SCHEMA_VERSIONS
): boolean {
  return (
    isWireSchemaVersion(version) &&
    !isAcceptedAgentComponentSyncSchemaVersion(version, accepted)
  );
}
