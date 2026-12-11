import { AGENT_SESSION_SYNC_SCHEMA_VERSION } from "./agent-session.ts";

export const AGENT_SESSION_SYNC_SCHEMA_VERSION_V1 = 1 as const;

export const AGENT_SESSION_SYNC_SCHEMA_VERSION_V2 = 2 as const;

export const ACCEPTED_AGENT_SESSION_SYNC_SCHEMA_VERSIONS = [
  AGENT_SESSION_SYNC_SCHEMA_VERSION_V1,
  AGENT_SESSION_SYNC_SCHEMA_VERSION_V2,
] as const;

export type AcceptedAgentSessionSyncSchemaVersion =
  (typeof ACCEPTED_AGENT_SESSION_SYNC_SCHEMA_VERSIONS)[number];

export const currentAgentSessionSyncSchemaVersion: typeof AGENT_SESSION_SYNC_SCHEMA_VERSION_V2 =
  AGENT_SESSION_SYNC_SCHEMA_VERSION;
