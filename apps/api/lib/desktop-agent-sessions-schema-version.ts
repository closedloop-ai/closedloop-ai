import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION_V1,
  AGENT_SESSION_SYNC_SCHEMA_VERSION_V2,
} from "@repo/api/src/types/agent-session-sync-schema-version";
import { z } from "zod";

export const acceptedBatchSchemaVersionSchema = z.union([
  z.literal(AGENT_SESSION_SYNC_SCHEMA_VERSION_V1),
  z.literal(AGENT_SESSION_SYNC_SCHEMA_VERSION_V2),
]);
