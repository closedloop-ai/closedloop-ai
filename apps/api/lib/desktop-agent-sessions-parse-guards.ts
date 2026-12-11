import { SYNC_ACK_DETAIL_MAX_CHARS } from "@repo/api/src/types/agent-session";
import { sanitizePostgresJson } from "./agent-sessions-text-sanitizer";

const REJECT_COLLISIONS = { rejectKeyCollisions: true } as const;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : null;
}

function assertSessionMetadataBlobs(
  sessionRecord: Record<string, unknown>
): void {
  sanitizePostgresJson(sessionRecord.metadata, REJECT_COLLISIONS);
  const rawAgents = Array.isArray(sessionRecord.agents)
    ? sessionRecord.agents
    : [];
  for (const rawAgent of rawAgents) {
    const agentRecord = asRecord(rawAgent);
    if (agentRecord) {
      sanitizePostgresJson(agentRecord.metadata, REJECT_COLLISIONS);
    }
  }
}

export function assertPersistedJsonBlobsHaveNoKeyCollision(
  rawPayload: unknown
): void {
  const record = asRecord(rawPayload);
  if (!record) {
    return;
  }
  const rawSessions = Array.isArray(record.sessions) ? record.sessions : [];
  for (const rawSession of rawSessions) {
    const sessionRecord = asRecord(rawSession);
    if (sessionRecord) {
      assertSessionMetadataBlobs(sessionRecord);
    }
  }
}

export function summarizeParseIssues(
  issues: Array<{ path: PropertyKey[]; message: string }>
): string {
  const issue = issues[0];
  if (!issue) {
    return "payload_invalid";
  }
  const [root, ...rest] = issue.path;
  if (root === "schemaVersion") {
    return "schema_version_invalid";
  }
  if (root === "batchId") {
    return "batch_id_invalid";
  }
  if (root === "syncMode") {
    return "sync_mode_invalid";
  }
  if (root === "sessionCount") {
    return issue.message === "session_count_mismatch"
      ? "session_count_mismatch"
      : "session_count_invalid";
  }
  if (root === "sessions") {
    if (issue.message === "session_trace_source_payload_too_large") {
      return issue.message;
    }
    if (rest.length === 0) {
      return "sessions_invalid";
    }
    return `${SESSION_INVALID_REASON}:${renderIssuePath(issue.path)}`;
  }
  return "payload_invalid";
}

const SESSION_INVALID_REASON = "session_invalid";

const PAYLOAD_KEYED_FIELDS = new Set([
  "metadata",
  "byModel",
  "phaseIterations",
]);

const SCHEMA_FIELD_NAME_PATTERN = /^[a-z][a-zA-Z0-9]{0,39}$/;

const MASKED_SEGMENT = "*";

const TRUNCATED_SUFFIX = "...";

const MAX_ISSUE_PATH_CHARS =
  SYNC_ACK_DETAIL_MAX_CHARS -
  (SESSION_INVALID_REASON.length + ":".length) -
  TRUNCATED_SUFFIX.length;

function renderIssuePath(path: PropertyKey[]): string {
  let rendered = "";
  let insidePayloadKeyedField = false;
  for (const segment of path) {
    if (typeof segment === "number") {
      const withIndex = `${rendered}[${segment}]`;
      if (withIndex.length > MAX_ISSUE_PATH_CHARS) {
        return `${rendered}${TRUNCATED_SUFFIX}`;
      }
      rendered = withIndex;
      continue;
    }
    const name = String(segment);
    if (insidePayloadKeyedField || !SCHEMA_FIELD_NAME_PATTERN.test(name)) {
      return `${rendered}.${MASKED_SEGMENT}`;
    }
    const next = rendered === "" ? name : `${rendered}.${name}`;
    if (next.length > MAX_ISSUE_PATH_CHARS) {
      return `${rendered}${TRUNCATED_SUFFIX}`;
    }
    rendered = next;
    insidePayloadKeyedField = PAYLOAD_KEYED_FIELDS.has(name);
  }
  return rendered;
}
