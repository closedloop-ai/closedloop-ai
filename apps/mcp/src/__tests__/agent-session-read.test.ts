import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SESSION_STATUS_FILTER_VALUES } from "@repo/api/src/agent-session-filters.js";
import { SESSION_LIST_MAX_OFFSET } from "@repo/api/src/types/agent-session-list-limits.js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  agentSessionListInputSchema,
  buildAgentSessionListQuery,
  registerListAgentSessions,
  shapeAgentSessionListItem,
} from "../tools/agent-session-read.js";

const QUOTED_VALUE_PATTERN = /"([^"]+)"/g;

const DOCS_PAGE_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
  "apps",
  "web",
  "content",
  "docs",
  "mcp",
  "agent-sessions.mdx"
);

const LIST_TOOL_SIGNATURE_PATTERN =
  /\r?\nlist-agent-sessions\(\r?\n([\s\S]*?)\r?\n\)[ \t]*\r?\n/;

const UNION_GLOSS_SEPARATOR = "—";

describe("buildAgentSessionListQuery", () => {
  it("maps provided filters and stringifies pagination params", () => {
    expect(
      buildAgentSessionListQuery({
        startDate: "2026-07-01",
        endDate: "2026-07-31",
        harness: "claude-code",
        status: "completed",
        viewerScope: "organization",
        limit: 50,
        offset: 25,
      })
    ).toEqual({
      startDate: "2026-07-01",
      endDate: "2026-07-31",
      harness: "claude-code",
      status: "completed",
      viewerScope: "organization",
      limit: "50",
      offset: "25",
      quality: "substantive",
    });
  });

  it("maps teamId + userId for scoped queries", () => {
    expect(
      buildAgentSessionListQuery({
        viewerScope: "team",
        teamId: "11111111-1111-1111-1111-111111111111",
        userId: "22222222-2222-2222-2222-222222222222",
      })
    ).toEqual({
      viewerScope: "team",
      teamId: "11111111-1111-1111-1111-111111111111",
      userId: "22222222-2222-2222-2222-222222222222",
      quality: "substantive",
    });
  });

  it("maps the quality filter so idle sessions can be revealed", () => {
    expect(buildAgentSessionListQuery({ quality: "all" })).toEqual({
      quality: "all",
    });
    expect(buildAgentSessionListQuery({ quality: "substantive" })).toEqual({
      quality: "substantive",
    });
  });

  it("keeps a zero offset instead of dropping it as undefined", () => {
    expect(buildAgentSessionListQuery({ offset: 0 })).toEqual({
      offset: "0",
      quality: "substantive",
    });
  });

  it("rejects an offset above the shared ceiling and accepts one at it", () => {
    const offsetSchema = agentSessionListInputSchema.offset;

    const overCap = offsetSchema.safeParse(SESSION_LIST_MAX_OFFSET + 1);
    expect(overCap.success).toBe(false);
    expect(offsetSchema.safeParse(SESSION_LIST_MAX_OFFSET)).toEqual(
      expect.objectContaining({ success: true, data: SESSION_LIST_MAX_OFFSET })
    );
  });

  it("publishes the accepted offset range in the agent-facing description", () => {
    expect(agentSessionListInputSchema.offset.description).toContain(
      `0-${SESSION_LIST_MAX_OFFSET}`
    );
  });

  it("defaults quality to substantive when the agent omits it", () => {
    expect(buildAgentSessionListQuery({ harness: "codex" })).toEqual({
      harness: "codex",
      quality: "substantive",
    });
    expect(buildAgentSessionListQuery({})).toEqual({ quality: "substantive" });
  });
});

describe("shapeAgentSessionListItem", () => {
  it("projects the identifiers and core run metadata", () => {
    const shaped = shapeAgentSessionListItem({
      id: "33333333-3333-3333-3333-333333333333",
      slug: "SES-42",
      externalSessionId: "ext-abc",
      name: "Fix flaky test",
      status: "completed",
      harness: "claude-code",
      model: "claude-opus-4",
      repositoryFullName: "closedloop-ai/closedloop-ai",
      baseBranch: "main",
      startedAt: "2026-07-10T00:00:00.000Z",
      lastActivityAt: "2026-07-10T01:00:00.000Z",
      endedAt: "2026-07-10T01:05:00.000Z",
      estimatedCost: 1.23,
      inputTokens: 100,
      outputTokens: 200,
      cacheReadTokens: 10,
      cacheWriteTokens: 5,
      agentCount: 2,
      toolUseCount: 9,
      errorCount: 0,
      sourceArtifactId: "44444444-4444-4444-4444-444444444444",
      sourceLoopId: "55555555-5555-5555-5555-555555555555",
      user: {
        id: "66666666-6666-6666-6666-666666666666",
        email: "dev@example.com",
        firstName: "Dev",
        lastName: "Eloper",
        avatarUrl: "https://example.com/a.png",
      },
      events: [{ type: "noise" }],
    });

    expect(shaped).toEqual({
      id: "33333333-3333-3333-3333-333333333333",
      slug: "SES-42",
      externalSessionId: "ext-abc",
      name: "Fix flaky test",
      status: "completed",
      harness: "claude-code",
      model: "claude-opus-4",
      repositoryFullName: "closedloop-ai/closedloop-ai",
      baseBranch: null,
      startedAt: "2026-07-10T00:00:00.000Z",
      lastActivityAt: "2026-07-10T01:00:00.000Z",
      endedAt: "2026-07-10T01:05:00.000Z",
      estimatedCost: 1.23,
      inputTokens: 100,
      outputTokens: 200,
      cacheReadTokens: 10,
      cacheWriteTokens: 5,
      agentCount: 2,
      toolUseCount: 9,
      errorCount: 0,
      sourceArtifactId: null,
      sourceLoopId: "55555555-5555-5555-5555-555555555555",
      user: {
        id: "66666666-6666-6666-6666-666666666666",
        email: "dev@example.com",
        firstName: "Dev",
        lastName: "Eloper",
      },
    });
  });

  it("nulls absent fields and keeps user null when the row has no user", () => {
    const shaped = shapeAgentSessionListItem({
      id: "77777777-7777-7777-7777-777777777777",
      status: "running",
      harness: "codex",
      user: null,
    });

    expect(shaped.slug).toBeNull();
    expect(shaped.model).toBeNull();
    expect(shaped.endedAt).toBeNull();
    expect(shaped.estimatedCost).toBeNull();
    expect(shaped.user).toBeNull();
  });

  it("carries the assignee beside the user alias", () => {
    const person = (id: string, firstName: string) => ({
      id,
      email: `${firstName.toLowerCase()}@example.com`,
      firstName,
      lastName: "Example",
      avatarUrl: null,
    });
    const shaped = shapeAgentSessionListItem({
      id: "88888888-8888-8888-8888-888888888888",
      user: person("assignee-1", "Ada"),
      assignee: person("assignee-1", "Ada"),
    });

    expect(shaped.user).toEqual({
      id: "assignee-1",
      email: "ada@example.com",
      firstName: "Ada",
      lastName: "Example",
    });
    expect(shaped).toHaveProperty("assignee", shaped.user);
  });

  it("keeps a null assignee and omits one an older API row omits", () => {
    const unassigned = shapeAgentSessionListItem({
      id: "99999999-9999-9999-9999-999999999999",
      user: null,
      assignee: null,
    });
    const olderApi = shapeAgentSessionListItem({
      id: "99999999-9999-9999-9999-999999999999",
      user: null,
    });

    expect(unassigned).toHaveProperty("assignee", null);
    expect(olderApi).not.toHaveProperty("assignee");
  });
});

describe("list-agent-sessions status filter contract (ISS-4858)", () => {
  const description = agentSessionListInputSchema.status.description ?? "";

  it("advertises exactly the canonical Status-facet vocabulary", () => {
    const quoted = [...description.matchAll(QUOTED_VALUE_PATTERN)].map(
      (match) => match[1]
    );
    expect(quoted.length).toBeGreaterThan(0);
    expect(new Set(quoted)).toEqual(new Set(SESSION_STATUS_FILTER_VALUES));
  });

  it("publishes the same vocabulary in the MCP reference docs", () => {
    const documented = [
      ...documentedStatusFilterLine().matchAll(QUOTED_VALUE_PATTERN),
    ].map((match) => match[1]);

    expect(new Set(documented)).toEqual(new Set(SESSION_STATUS_FILTER_VALUES));
  });
});

function documentedStatusFilterLine(): string {
  const page = readFileSync(DOCS_PAGE_PATH, "utf8");
  const signature = LIST_TOOL_SIGNATURE_PATTERN.exec(page)?.[1];
  if (!signature) {
    throw new Error(
      `no list-agent-sessions(...) signature block in ${DOCS_PAGE_PATH}`
    );
  }
  const statusLine = signature
    .split("\n")
    .find((line) => line.trimStart().startsWith("status?:"));
  if (!statusLine) {
    throw new Error(`no status filter documented in ${DOCS_PAGE_PATH}`);
  }
  const [union] = statusLine.split(UNION_GLOSS_SEPARATOR);
  if (union === statusLine) {
    throw new Error(
      `no "${UNION_GLOSS_SEPARATOR}" separating the status union from its gloss in ${DOCS_PAGE_PATH}`
    );
  }
  return union;
}

const listSessionsRegisterTool = vi.fn();
const listSessionsApiClient = { get: vi.fn() };

function listSessionsHandler() {
  return listSessionsRegisterTool.mock.calls[0]?.[2] as (
    input: Record<string, unknown>
  ) => Promise<{ content: { text: string }[] }>;
}

const MINIMAL_SESSION_ROW = {
  id: "11111111-1111-1111-1111-111111111111",
  slug: "SES-1",
  externalSessionId: null,
  name: "Test session",
  status: "inactive",
  harness: "claude-code",
  model: null,
  repositoryFullName: null,
  baseBranch: null,
  startedAt: null,
  lastActivityAt: null,
  endedAt: null,
  estimatedCost: null,
  inputTokens: null,
  outputTokens: null,
  cacheReadTokens: null,
  cacheWriteTokens: null,
  agentCount: null,
  toolUseCount: null,
  errorCount: null,
  sourceArtifactId: null,
  sourceLoopId: null,
  user: null,
};

describe("list-agent-sessions registered tool", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    registerListAgentSessions(
      { registerTool: listSessionsRegisterTool } as never,
      listSessionsApiClient as never
    );
  });

  it("shapes items from an array response and echoes the numeric total", async () => {
    listSessionsApiClient.get.mockResolvedValue({
      items: [MINIMAL_SESSION_ROW],
      total: 7,
      hasMore: false,
      viewerScope: "organization",
    });

    const result = await listSessionsHandler()({});
    const payload = JSON.parse(result.content[0].text);

    expect(payload.items).toHaveLength(1);
    expect(payload.items[0].id).toBe(MINIMAL_SESSION_ROW.id);
    expect(payload.total).toBe(7);
    expect(payload.returned).toBe(1);
    expect(listSessionsApiClient.get).toHaveBeenCalledWith(
      "/agent-sessions",
      expect.objectContaining({ quality: "substantive" })
    );
  });

  it("falls back to an empty items array when the API response has no items field", async () => {
    listSessionsApiClient.get.mockResolvedValue({ total: 0, hasMore: false });

    const result = await listSessionsHandler()({});
    const payload = JSON.parse(result.content[0].text);

    expect(payload.items).toEqual([]);
    expect(payload.returned).toBe(0);
  });

  it("falls back to items.length for total when the API response total is not a number", async () => {
    listSessionsApiClient.get.mockResolvedValue({
      items: [MINIMAL_SESSION_ROW],
      hasMore: false,
    });

    const result = await listSessionsHandler()({});
    const payload = JSON.parse(result.content[0].text);

    expect(payload.total).toBe(1);
  });
});
