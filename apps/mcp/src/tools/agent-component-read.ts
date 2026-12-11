import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  AGENT_COMPONENT_LIST_MAX_OFFSET,
  type AgentComponentDetail,
  AgentComponentKind,
  type AgentComponentListResponse,
  AgentComponentSortDir,
  AgentComponentSortKey,
  Harness,
} from "@repo/api/src/types/agent-component.js";
import { resolveLocPerDollar } from "@repo/api/src/utils/loc-per-dollar.js";
import { z } from "zod";
import type { ApiClient } from "../api-client.js";
import {
  asRecord,
  buildQuery,
  encodePathSegment,
  MAX_PAGE_LIMIT,
  readNumber,
  readString,
  truncateString,
  withErrorHandling,
} from "./tool-utils.js";

const HARNESS_FILTER_DESCRIPTION = `Filter to a single target harness: ${Object.values(
  Harness
)
  .filter((h) => h !== Harness.Both)
  .map((h) => `"${h}"`)
  .join(
    ", "
  )} (also matching a component observed across more than one harness when it ran in that one, or when its harnesses are not reported), or "both" (every component observed across more than one harness).`;

const SORT_BY_DESCRIPTION = `Column to sort by: ${Object.values(
  AgentComponentSortKey
)
  .map((key) => `"${key}"`)
  .join(", ")}.`;

const agentComponentListInputSchema = {
  kinds: z
    .array(z.enum(Object.values(AgentComponentKind) as [string, ...string[]]))
    .optional()
    .describe(
      'Filter to one or more component kinds (e.g. ["skill", "subagent"]). Omit for every kind.'
    ),
  collaborator: z
    .string()
    .optional()
    .describe(
      "Filter to a single collaborator (author) display name — matched against the component's authors set (discoverer plus editors), falling back to the observing compute-target owner for rows with no lineage authors."
    ),
  owner: z
    .string()
    .optional()
    .describe(
      "Deprecated alias for `collaborator` — prefer `collaborator`, which takes precedence when both are supplied."
    ),
  source: z
    .string()
    .optional()
    .describe(
      "Filter to a single source label (pack name, repo, MCP server, or config scope)."
    ),
  harness: z
    .enum(Object.values(Harness) as [string, ...string[]])
    .optional()
    .describe(HARNESS_FILTER_DESCRIPTION),
  search: z
    .string()
    .optional()
    .describe("Free-text filter over component names."),
  startDate: z
    .string()
    .optional()
    .describe(
      "Only include components invoked on or after this ISO 8601 date or timestamp (e.g. 2026-07-01). This is a USAGE window on lastInvokedAt, not an inventory-observation filter, and it drops components with no in-window usage. Omit for the all-time inventory view."
    ),
  endDate: z
    .string()
    .optional()
    .describe(
      "Only include components invoked on or before this ISO 8601 date or timestamp (e.g. 2026-07-31). Same lastInvokedAt basis as startDate; pair the two to scope to a window."
    ),
  sortBy: z
    .enum(Object.values(AgentComponentSortKey) as [string, ...string[]])
    .optional()
    .describe(SORT_BY_DESCRIPTION),
  sortDir: z
    .enum(Object.values(AgentComponentSortDir) as [string, ...string[]])
    .optional()
    .describe('Sort direction: "asc" or "desc".'),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_PAGE_LIMIT)
    .optional()
    .describe(
      `Maximum components to return (1-${MAX_PAGE_LIMIT}; the API defaults to 50).`
    ),
  offset: z
    .number()
    .int()
    .min(0)
    .max(AGENT_COMPONENT_LIST_MAX_OFFSET)
    .optional()
    .describe(
      `Starting offset for pagination (0-${AGENT_COMPONENT_LIST_MAX_OFFSET}, default 0).`
    ),
} as const satisfies Record<keyof AgentComponentListInput, z.ZodTypeAny>;

type AgentComponentListInput = {
  kinds?: string[];
  collaborator?: string;
  owner?: string;
  source?: string;
  harness?: string;
  search?: string;
  startDate?: string;
  endDate?: string;
  sortBy?: string;
  sortDir?: string;
  limit?: number;
  offset?: number;
};

export function buildAgentComponentListQuery(
  input: AgentComponentListInput
): Record<string, string | readonly string[]> {
  const collaborator = [input.collaborator, input.owner].find((value) =>
    value?.trim()
  );
  const query: Record<string, string | readonly string[]> = buildQuery({
    collaborator,
    source: input.source,
    harness: input.harness,
    search: input.search,
    startDate: input.startDate,
    endDate: input.endDate,
    sortBy: input.sortBy,
    sortDir: input.sortDir,
    limit: input.limit === undefined ? undefined : String(input.limit),
    offset: input.offset === undefined ? undefined : String(input.offset),
  });
  if (input.kinds && input.kinds.length > 0) {
    query.kinds = input.kinds;
  }
  return query;
}

export function shapeAgentComponentListItem(value: unknown) {
  const row = asRecord(value);
  return {
    id: readString(row.id),
    slug: readString(row.slug),
    name: readString(row.name),
    kind: readString(row.kind),
    sourceType: readString(row.sourceType),
    source: readString(row.source),
    harness: readString(row.harness),
    // ISS-14341: the harnesses a `both` row ran in. Omitted, not nulled, when
    // the API did not send a non-empty string list (a single-harness row, an
    // older API, or a malformed value).
    ...harnessesEntry(row.harnesses),
    invocations: readNumber(row.invocations),
    sessions: readNumber(row.sessions),
    locPerDollar: resolveLocPerDollar(
      row.locPerDollar === undefined ? undefined : readNumber(row.locPerDollar),
      readNumber(row.klocPerDollar)
    ),
    owner: readString(row.owner),
    collaborators: Array.isArray(row.collaborators) ? row.collaborators : [],
    computeTargetIds: Array.isArray(row.computeTargetIds)
      ? row.computeTargetIds
      : [],
    firstSeenAt: readString(row.firstSeenAt),
    lastSeenAt: readString(row.lastSeenAt),
    lastInvokedAt: readString(row.lastInvokedAt),
  };
}

export function registerListAgentComponents(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "list-agent-components",
    {
      description:
        "List agent components — the org's registry of harness components (subagents, skills, commands, MCP servers, hooks, plugins, workflows, config, and built-in/orchestration tools) discovered across its compute targets, with usage metrics, ownership, and provenance. Read-only; server-side pagination and sorting. Use a returned `slug` with get-agent-component to pull one component's definition, prompt, and version history.",
      inputSchema: agentComponentListInputSchema,
    },
    (input) =>
      withErrorHandling(async () => {
        const response = await apiClient.get<AgentComponentListResponse>(
          "/agent-components",
          buildAgentComponentListQuery(input)
        );
        const record = asRecord(response);
        const items = Array.isArray(record.items) ? record.items : [];
        const payload = {
          items: items.map(shapeAgentComponentListItem),
          returned: items.length,
          total: readNumber(record.total) ?? items.length,
          hasMore: record.hasMore === true,
        };
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(payload, null, 2) },
          ],
        };
      })
  );
}

const DEFAULT_PROMPT_MAX_CHARS = 4000;
const MAX_PROMPT_MAX_CHARS = 120_000;

type GetAgentComponentInput = {
  slug: string;
  includePrompt?: boolean;
  promptMaxChars?: number;
  versionHash?: string;
};

const getAgentComponentInputSchema = {
  slug: z
    .string()
    .describe(
      'Agent-component slug — the `slug` field returned by list-agent-components, formed as `kind::key` (e.g. "skill::code-review"). Pass it verbatim; it is URL-encoded for you. The `id` UUID is not accepted here.'
    ),
  includePrompt: z
    .boolean()
    .optional()
    .describe(
      "Include the definition text of the selected revision. Definition bodies can reach 256 KiB, so this is off by default; `promptLength` and per-revision `contentLength` are always returned so you can size the read first. Default false."
    ),
  promptMaxChars: z
    .number()
    .int()
    .min(200)
    .max(MAX_PROMPT_MAX_CHARS)
    .optional()
    .describe(
      `Maximum definition characters when includePrompt=true (default ${DEFAULT_PROMPT_MAX_CHARS}, max ${MAX_PROMPT_MAX_CHARS}).`
    ),
  versionHash: z
    .string()
    .optional()
    .describe(
      "Read a specific historical revision instead of the current one — pass a `hash` from `versions`. Only that revision's text is returned, and only when includePrompt=true. Defaults to the current revision."
    ),
} as const satisfies Record<keyof GetAgentComponentInput, z.ZodTypeAny>;

export function shapeAgentComponentDetail(
  value: unknown,
  options: {
    includePrompt?: boolean;
    promptMaxChars?: number;
    versionHash?: string;
  } = {}
) {
  const row = asRecord(value);
  const versions = Array.isArray(row.versions) ? row.versions : [];
  const resolvedMaxChars = options.promptMaxChars ?? DEFAULT_PROMPT_MAX_CHARS;

  const selected = options.versionHash
    ? versions.find(
        (version) => readString(asRecord(version).hash) === options.versionHash
      )
    : versions.find((version) => asRecord(version).isCurrent === true);
  const selectedText = selected
    ? readString(asRecord(selected).content)
    : readString(row.prompt);

  return {
    ...shapeAgentComponentListItem(row),
    properties: row.properties ?? null,
    promptLength: selectedText?.length ?? 0,
    ...(options.includePrompt === true
      ? {
          prompt:
            selectedText === null
              ? null
              : truncateString(selectedText, resolvedMaxChars),
          promptVersionHash: selected
            ? readString(asRecord(selected).hash)
            : null,
        }
      : {}),
    versions: versions.map((version) => {
      const entry = asRecord(version);
      return {
        hash: readString(entry.hash),
        source: readString(entry.source),
        format: readString(entry.format),
        createdAt: readString(entry.createdAt),
        isCurrent: entry.isCurrent === true,
        contentLength: readString(entry.content)?.length ?? 0,
      };
    }),
    ...(row.versionsTruncated === true ? { versionsTruncated: true } : {}),
    provenance: Array.isArray(row.provenance) ? row.provenance : [],
    usageSessions: Array.isArray(row.usageSessions) ? row.usageSessions : [],
  };
}

export function registerGetAgentComponent(
  server: McpServer,
  apiClient: ApiClient
): void {
  server.registerTool(
    "get-agent-component",
    {
      description:
        "Get one agent component by its org-level slug — the list row plus definition metadata (path, format, model, allowed tools), content-hash version history, per-device provenance, and the sessions that invoked it. `versionsTruncated: true` appears only when that version history is partial; its absence means complete. Set includePrompt to read the definition text itself. Read-only.",
      inputSchema: getAgentComponentInputSchema,
    },
    (input: GetAgentComponentInput) =>
      withErrorHandling(async () => {
        const detail = await apiClient.get<AgentComponentDetail>(
          `/agent-components/${encodePathSegment(input.slug)}`
        );
        const payload = shapeAgentComponentDetail(detail, {
          includePrompt: input.includePrompt,
          promptMaxChars: input.promptMaxChars,
          versionHash: input.versionHash,
        });
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(payload, null, 2) },
          ],
        };
      })
  );
}

const HARNESSES_SCHEMA = z.array(z.string().min(1)).min(1);

function harnessesEntry(value: unknown): { harnesses?: string[] } {
  const parsed = HARNESSES_SCHEMA.safeParse(value);
  return parsed.success ? { harnesses: parsed.data } : {};
}
