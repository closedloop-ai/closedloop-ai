import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  SESSION_QUALITY_VALUES,
  SESSION_STATUS_FILTER_VALUES,
} from "@repo/api/src/agent-session-filters.js";
import {
  AGENT_SESSION_VIEWER_SCOPE_OPTIONS,
  type AgentSessionListResponse,
} from "@repo/api/src/types/agent-session.js";
import { SESSION_LIST_MAX_OFFSET } from "@repo/api/src/types/agent-session-list-limits.js";
import {
  TRANSCRIPT_DOWNLOAD_URL_TTL_SECONDS,
  type TranscriptAccessResponse,
} from "@repo/api/src/types/desktop-transcripts.js";
import { z } from "zod";
import type { ApiClient } from "../api-client.js";
import {
  asRecord,
  buildQuery,
  encodePathSegment,
  MAX_PAGE_LIMIT,
  readNumber,
  readString,
  withErrorHandling,
} from "./tool-utils.js";

const STATUS_FILTER_DESCRIPTION = `Filter to a single canonical session status: ${SESSION_STATUS_FILTER_VALUES.map(
  (status) => `"${status}"`
).join(
  ", "
)}. \`inactive\` is the terminal state of a run that finished without failing — use it to find completed sessions. These are the values you may SEND as a filter. A returned session's \`status\` is derived at read time — \`stale\` and \`unknown\` are always projections, and \`waiting\` is one on every read path, though a row written before the ingest stopped persisting that spelling may still carry it — and any spelling this build does not recognize — including the retired \`completed\`/\`abandoned\` — comes back as \`unknown\`, or as \`waiting\` when the row carries an awaiting-input marker and has not ended, so do not assume every returned status is one of the advertised values.`;

export const agentSessionListInputSchema = {
  startDate: z
    .string()
    .optional()
    .describe(
      "Only include sessions last active on or after this ISO 8601 date or timestamp (e.g. 2026-07-01). This is an activity window on lastActivityAt, not a session start-date filter, so a session that started earlier but was active in the window is included."
    ),
  endDate: z
    .string()
    .optional()
    .describe(
      "Only include sessions last active on or before this ISO 8601 date or timestamp (e.g. 2026-07-31). This is an activity window on lastActivityAt, not a session start-date filter."
    ),
  harness: z
    .string()
    .optional()
    .describe(
      'Filter to a single agent harness (e.g. "claude-code", "codex").'
    ),
  status: z.string().optional().describe(STATUS_FILTER_DESCRIPTION),
  userId: z
    .string()
    .uuid()
    .optional()
    .describe(
      "Filter to sessions whose Owner (assignee) is this user id (UUID)."
    ),
  viewerScope: z
    .enum(AGENT_SESSION_VIEWER_SCOPE_OPTIONS)
    .optional()
    .describe(
      'Visibility scope: "self" (your own sessions), "organization" (all org sessions), or "team". Defaults to the widest scope you are authorized for.'
    ),
  teamId: z
    .string()
    .uuid()
    .optional()
    .describe(
      'Team id (UUID) to scope to. Required when viewerScope is "team"; must be omitted for any other scope.'
    ),
  quality: z
    .enum(SESSION_QUALITY_VALUES)
    .optional()
    .describe(
      'Session-quality filter (FEA-3284). Defaults to "substantive", which hides idle sessions (0 turns, 0 tokens, and 0 tool uses); pass "all" to include them, or "idle" to return only idle sessions.'
    ),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_LIMIT)
    .optional()
    .describe(`Maximum sessions to return (1-${MAX_PAGE_LIMIT}).`),
  offset: z
    .number()
    .int()
    .min(0)
    .max(SESSION_LIST_MAX_OFFSET)
    .optional()
    .describe(
      `Starting offset for pagination (0-${SESSION_LIST_MAX_OFFSET}, default 0).`
    ),
} as const;

type AgentSessionListInput = {
  startDate?: string;
  endDate?: string;
  harness?: string;
  status?: string;
  userId?: string;
  viewerScope?: (typeof AGENT_SESSION_VIEWER_SCOPE_OPTIONS)[number];
  teamId?: string;
  quality?: (typeof SESSION_QUALITY_VALUES)[number];
  limit?: number;
  offset?: number;
};

export function buildAgentSessionListQuery(
  input: AgentSessionListInput
): Record<string, string> {
  return buildQuery({
    startDate: input.startDate,
    endDate: input.endDate,
    harness: input.harness,
    status: input.status,
    userId: input.userId,
    viewerScope: input.viewerScope,
    teamId: input.teamId,
    quality: input.quality ?? "substantive",
    limit: input.limit === undefined ? undefined : String(input.limit),
    offset: input.offset === undefined ? undefined : String(input.offset),
  });
}

export function shapeAgentSessionListItem(value: unknown) {
  const row = asRecord(value);
  return {
    id: readString(row.id),
    slug: readString(row.slug),
    externalSessionId: readString(row.externalSessionId),
    name: readString(row.name),
    status: readString(row.status),
    harness: readString(row.harness),
    model: readString(row.model),
    repositoryFullName: readString(row.repositoryFullName),
    baseBranch: null,
    startedAt: readString(row.startedAt),
    lastActivityAt: readString(row.lastActivityAt),
    endedAt: readString(row.endedAt),
    estimatedCost: readNumber(row.estimatedCost),
    inputTokens: readNumber(row.inputTokens),
    outputTokens: readNumber(row.outputTokens),
    cacheReadTokens: readNumber(row.cacheReadTokens),
    cacheWriteTokens: readNumber(row.cacheWriteTokens),
    agentCount: readNumber(row.agentCount),
    toolUseCount: readNumber(row.toolUseCount),
    errorCount: readNumber(row.errorCount),
    sourceArtifactId: null,
    sourceLoopId: readString(row.sourceLoopId),
    user: shapeSessionPerson(row.user),
    ...(row.assignee === undefined
      ? {}
      : { assignee: shapeSessionPerson(row.assignee) }),
  };
}

export function registerListAgentSessions(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "list-agent-sessions",
    {
      description:
        "List agent sessions — Closedloop's core entity: one AI agent run, with its harness, model, repository, token usage, cost, and status. Read-only; server-side pagination (the API applies limit/offset and sorts by most recent activity). Use the returned `id` with get-agent-session-transcript to pull a run's transcript. Note: the API additionally requires agent-session monitoring to be enabled for your account; without it this tool returns a 403 (this is a permissions gate, not a bug).",
      inputSchema: agentSessionListInputSchema,
    },
    (input) =>
      withErrorHandling(async () => {
        const query = buildAgentSessionListQuery(input);
        const response = await apiClient.get<AgentSessionListResponse>(
          "/agent-sessions",
          query
        );
        const record = asRecord(response);
        const items = Array.isArray(record.items) ? record.items : [];
        const payload = {
          items: items.map(shapeAgentSessionListItem),
          returned: items.length,
          total: readNumber(record.total) ?? items.length,
          viewerScope: readString(record.viewerScope),
        };
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(payload, null, 2) },
          ],
        };
      })
  );
}

export function registerGetAgentSessionTranscript(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "get-agent-session-transcript",
    {
      description: `Get read access to an agent session's archived transcript files (the main run plus any subagent sidechain files). Returns one descriptor per file with its availability state and, when available, a short-lived signed S3 GET URL (expires in ~${Math.round(
        TRANSCRIPT_DOWNLOAD_URL_TTL_SECONDS / 60
      )} minutes) that you fetch directly to read the raw JSONL trajectory. Read-only. Note: the API additionally requires agent-session monitoring to be enabled for your account; without it this tool returns a 403 (this is a permissions gate, not a bug).`,
      inputSchema: {
        sessionId: z
          .string()
          .uuid()
          .describe(
            "Agent-session id — the `id` field (a UUID) returned by list-agent-sessions. The SES-* slug is not accepted here."
          ),
      },
    },
    ({ sessionId }) =>
      withErrorHandling(async () => {
        const access = await apiClient.get<TranscriptAccessResponse>(
          `/agent-sessions/${encodePathSegment(sessionId)}/transcript`
        );
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(access, null, 2) },
          ],
        };
      })
  );
}

function shapeSessionPerson(value: unknown) {
  if (!value) {
    return null;
  }
  const person = asRecord(value);
  return {
    id: readString(person.id),
    email: readString(person.email),
    firstName: readString(person.firstName),
    lastName: readString(person.lastName),
  };
}
