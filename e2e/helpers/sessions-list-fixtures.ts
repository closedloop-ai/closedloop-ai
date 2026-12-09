import type { Page } from "@playwright/test";
import type {
  AgentSessionListItem,
  AgentSessionUsageSummary,
} from "@repo/api/src/types/agent-session";
import { ArtifactType } from "@repo/api/src/types/artifact.ts";
import { listRequestUrl } from "@repo/api/src/types/list-query-request-params";
import type { ProjectWithDetails } from "@repo/api/src/types/project";
import { SESSION_STATUS } from "@repo/api/src/types/session-status.ts";
import {
  SessionSortDir,
  SessionSortKey,
} from "@repo/app/agents/lib/session-sort-group";
import type { SessionsColumnId } from "@repo/app/agents/lib/sessions-table-columns";
import { SESSIONS_COLUMN_SPECS } from "@repo/app/agents/lib/sessions-table-columns";
import { z } from "zod";
import {
  BATCH_PRIORITY_PATH,
  batchPriorityAppliedAnswer,
  sessionPriorityWriteRefused,
} from "./artifact-priority-route-rules";
import { currentUser, success } from "./mock-users";
import {
  BULK_ASSIGN_PATH,
  fileRows,
  fulfillBulkAssignRoute,
  platformPath,
} from "./sessions-bulk-assign-route";
import {
  isKeysetListRequest,
  sessionsKeysetPage,
} from "./sessions-keyset-fixtures";
import { SESSIONS_OPTIONS_TRIGGER } from "./sessions-parity-toolbar-controls";
import { installMockedFeatureFlags } from "./shell-fixtures";

const MOVE_BODY_SCHEMA = z.object({
  artifactId: z.string(),
  targetProjectId: z.string().nullable().optional(),
});

const PROJECTS_PATH = "/projects";
const BATCH_MOVE_PATH = "/artifact-links/batch-move";
const PROJECTS_URL_GLOB = `**${PROJECTS_PATH}**`;
const BATCH_MOVE_URL_GLOB = `**${BATCH_MOVE_PATH}**`;
const BULK_ASSIGN_URL_GLOB = `**${BULK_ASSIGN_PATH}**`;

const BASE_TIME = "2026-06-10T12:00:00.000Z";
const SESSIONS_FIXTURE_ORG = "closedloop-ai";

export const SESSIONS_LIST_URL = `/${SESSIONS_FIXTURE_ORG}/sessions`;

export type SessionRowOverrides = Partial<AgentSessionListItem> & {
  index?: number;
};

export function sessionListRow(
  overrides: SessionRowOverrides = {}
): AgentSessionListItem {
  const { index = 1, ...rest } = overrides;
  const timestamp = new Date(Date.parse(BASE_TIME) + index * 60_000);
  return {
    agentCount: 1,
    awaitingInputSince: null,
    baseBranch: "main",
    billingMode: "api",
    branch: "sessions-fixture",
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    computeTarget: {
      id: "compute-target-sessions-fixture",
      isOnline: true,
      lastSeenAt: timestamp,
      machineName: "MacBook Pro",
    },
    cwd: "/workspace/closedloop-ai",
    endedAt: timestamp,
    errorCount: 0,
    estimatedCost: 12.5,
    externalSessionId: `external-sessions-fixture-${index}`,
    harness: "claude",
    id: `sessions-fixture-${index}`,
    inputTokens: 240_000,
    lastActivityAt: timestamp,
    model: "claude-opus-5",
    name: `Sessions fixture session ${index}`,
    outputTokens: 60_000,
    project: null,
    repositoryFullName: "closedloop-ai/closedloop-ai",
    slug: null,
    sourceArtifactId: null,
    sourceLoopId: null,
    startedAt: new Date(BASE_TIME),
    status: SESSION_STATUS.INACTIVE,
    toolUseCount: 12,
    updatedAt: timestamp,
    user: {
      avatarUrl: null,
      email: "sessions-fixture@example.com",
      firstName: "Sessions",
      id: "user-sessions-fixture",
      lastName: "Fixture",
    },
    worktreePath: "/workspace/closedloop-ai-fixture",
    ...rest,
  };
}

export const SESSIONS_FIXTURE_ISSUE_SLUG = "FEA-4210";
export const SESSIONS_FIXTURE_ISSUE_TITLE = "Linked issues column";
export const SESSIONS_FIXTURE_PROJECT_NAME = "Platform Core";
export const SESSIONS_FIXTURE_PROJECT_ID =
  "0f6b2c1e-7a3d-4e58-9b41-2d8c6e5f1a07";

type SessionsFixtureProject = Pick<ProjectWithDetails, "id" | "name" | "slug">;

export const SESSIONS_FIXTURE_TARGET_PROJECT: SessionsFixtureProject = {
  id: "5c9e4a2b-1f7d-4b63-a8e0-7d3f2b6c9e14",
  name: "Developer Tooling",
  slug: "developer-tooling",
};
export const SESSIONS_FIXTURE_ORG_SLUG = SESSIONS_FIXTURE_ORG;

export function linkedEntitiesRow(
  overrides: SessionRowOverrides = {}
): AgentSessionListItem {
  return sessionListRow({
    linkedArtifacts: [
      {
        documentType: "FEATURE",
        id: "artifact-sessions-fixture-issue",
        name: SESSIONS_FIXTURE_ISSUE_TITLE,
        role: "referenced",
        slug: SESSIONS_FIXTURE_ISSUE_SLUG,
      },
    ],
    project: {
      id: SESSIONS_FIXTURE_PROJECT_ID,
      name: SESSIONS_FIXTURE_PROJECT_NAME,
      slug: "platform-core",
    },
    ...overrides,
  });
}

export function sessionsUsageSummary(
  overrides: Partial<AgentSessionUsageSummary> = {}
): AgentSessionUsageSummary {
  return {
    apiEstimatedCost: 0,
    byHarness: [],
    byModel: [],
    byRepository: [],
    byUser: [],
    earliestSessionAt: null,
    lastSyncTargets: [],
    latestSessionAt: null,
    subscriptionEstimatedCost: 0,
    totalCacheReadTokens: 0,
    totalCacheWriteTokens: 0,
    totalEstimatedCost: 0,
    totalInputTokens: 0,
    totalOutputTokens: 0,
    totalSessions: 0,
    viewerScope: "organization",
    ...overrides,
  };
}

export async function installSessionsListMocks(
  page: Page,
  input: {
    rows: AgentSessionListItem[];
    usage?: AgentSessionUsageSummary;
    featureFlags?: Record<string, boolean>;
    listRequests?: string[];
    paginate?: boolean;
    honorStatusFilter?: boolean;
    honorAutonomyDescending?: boolean;
    total?: number;
    listErrorStatus?: number;
  }
): Promise<void> {
  await installMockedFeatureFlags(page, { ...input.featureFlags });

  const user = currentUser();
  await page.route("**/users/me**", async (route) => {
    await route.fulfill({
      body: JSON.stringify(success(user)),
      contentType: "application/json",
      status: 200,
    });
  });

  await page.route("**/agent-sessions/usage**", async (route) => {
    await route.fulfill({
      body: JSON.stringify(
        success(
          input.usage ??
            sessionsUsageSummary({ totalSessions: input.rows.length })
        )
      ),
      contentType: "application/json",
      status: 200,
    });
  });

  await page.route("**/agent-sessions?**", async (route) => {
    const url = listRequestUrl(new URL(route.request().url())).toString();
    input.listRequests?.push(url);

    if (input.listErrorStatus) {
      await route.fulfill({
        body: JSON.stringify({ error: "sessions read failed", success: false }),
        contentType: "application/json",
        status: input.listErrorStatus,
      });
      return;
    }

    const params = new URL(url).searchParams;
    const selectedStatuses = params.getAll("statuses");
    const scopedRows =
      input.honorStatusFilter && selectedStatuses.length > 0
        ? input.rows.filter((row) => selectedStatuses.includes(row.status))
        : input.rows;
    const orderedRows =
      input.honorAutonomyDescending &&
      params.get("sortBy") === SessionSortKey.Autonomy &&
      params.get("sortDir") === SessionSortDir.Desc
        ? [...scopedRows].sort((left, right) => {
            const leftScore = Number.isFinite(left.autonomy)
              ? (left.autonomy ?? -1)
              : -1;
            const rightScore = Number.isFinite(right.autonomy)
              ? (right.autonomy ?? -1)
              : -1;
            const scoreOrder = rightScore - leftScore;
            if (scoreOrder !== 0) {
              return scoreOrder;
            }
            const naturalIdOrder = left.id.localeCompare(right.id, "en", {
              numeric: true,
            });
            return naturalIdOrder || left.id.localeCompare(right.id);
          })
        : scopedRows;

    const total = input.honorStatusFilter
      ? scopedRows.length
      : (input.total ?? input.rows.length);
    await route.fulfill({
      body: JSON.stringify(
        success(
          isKeysetListRequest(url)
            ? sessionsKeysetPage(
                url,
                orderedRows,
                total,
                input.paginate === true
              )
            : {
                items: pageOfRows(orderedRows, url, input.paginate === true),
                total,
                viewerScope: "organization",
              }
        )
      ),
      contentType: "application/json",
      status: 200,
    });
  });
}

export async function installProjectWriteMocks(
  page: Page,
  moves: unknown[],
  options: {
    rows?: AgentSessionListItem[];
    assigns?: unknown[];
  } = {}
): Promise<void> {
  const projects = sessionsFixtureProjects();

  await page.route(PROJECTS_URL_GLOB, async (route) => {
    const request = route.request();
    if (
      request.method() !== "GET" ||
      platformPath(new URL(request.url()).pathname) !== PROJECTS_PATH
    ) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      body: JSON.stringify(success(projects)),
      contentType: "application/json",
      status: 200,
    });
  });

  await page.route(BATCH_MOVE_URL_GLOB, async (route) => {
    const request = route.request();
    if (
      request.method() !== "POST" ||
      platformPath(new URL(request.url()).pathname) !== BATCH_MOVE_PATH
    ) {
      await route.fallback();
      return;
    }
    const body: unknown = request.postDataJSON();
    moves.push(body);
    const moved = MOVE_BODY_SCHEMA.safeParse(body);
    if (moved.success && moved.data.targetProjectId !== undefined) {
      fileRows(
        options.rows,
        [moved.data.artifactId],
        moved.data.targetProjectId,
        projects
      );
    }
    await route.fulfill({
      body: JSON.stringify(
        success({
          movedArtifacts: moved.success
            ? [{ id: moved.data.artifactId, type: ArtifactType.Session }]
            : [],
        })
      ),
      contentType: "application/json",
      status: 200,
    });
  });

  await page.route(BULK_ASSIGN_URL_GLOB, (route) =>
    fulfillBulkAssignRoute(route, { ...options, projects })
  );
}

function pageOfRows(
  rows: AgentSessionListItem[],
  requestUrl: string,
  paginate: boolean
): AgentSessionListItem[] {
  if (!paginate) {
    return rows;
  }
  const params = new URL(requestUrl).searchParams;
  const limit = Number.parseInt(params.get("limit") ?? "", 10);
  const offset = Number.parseInt(params.get("offset") ?? "", 10);
  if (!Number.isFinite(limit)) {
    return rows;
  }
  const start = Number.isFinite(offset) ? offset : 0;
  return rows.slice(start, start + limit);
}

export function columnSpecLabelOrThrow(columnId: SessionsColumnId): string {
  const spec = SESSIONS_COLUMN_SPECS.find(
    (candidate) => candidate.id === columnId
  );
  if (!spec) {
    throw new Error(
      `No column spec for ${columnId}; no menu or header can offer it.`
    );
  }
  return spec.label;
}

export const SUMMARY_STRIP_SELECTOR = '[style*="--summary-card-min"]';

export async function installSessionPriorityWriteMocks(
  page: Page,
  sessionIds: readonly string[],
  patches: { id: string; body: unknown; status: number }[]
): Promise<void> {
  const paths = new Map(sessionIds.map((id) => [`/agent-sessions/${id}`, id]));
  await page.route(
    (url) => paths.has(platformPath(url.pathname)),
    async (route) => {
      const request = route.request();
      const id = paths.get(platformPath(new URL(request.url()).pathname));
      if (request.method() !== "PATCH" || id === undefined) {
        await route.fallback();
        return;
      }
      const body: unknown = request.postDataJSON();
      const refused = sessionPriorityWriteRefused(body);
      const status = refused ? 400 : 200;
      patches.push({ id, body, status });
      await route.fulfill({
        body: JSON.stringify(
          refused
            ? {
                error: "surface cannot have originated a single-artifact write",
                success: false,
              }
            : success({ id })
        ),
        contentType: "application/json",
        status,
      });
    }
  );
}

export async function showSessionsProjectsColumn(page: Page): Promise<void> {
  const label = columnSpecLabelOrThrow("projects");
  if (await page.getByRole("columnheader", { name: label }).isVisible()) {
    return;
  }
  await page.getByRole("button", SESSIONS_OPTIONS_TRIGGER).click();
  await page.getByRole("menuitem", { exact: true, name: label }).click();
  await page.keyboard.press("Escape");
}

function sessionsFixtureProjects(): readonly SessionsFixtureProject[] {
  return [
    {
      id: SESSIONS_FIXTURE_PROJECT_ID,
      name: SESSIONS_FIXTURE_PROJECT_NAME,
      slug: "platform-core",
    },
    SESSIONS_FIXTURE_TARGET_PROJECT,
  ];
}

export async function installSessionBatchPriorityMocks(
  page: Page,
  posts: unknown[]
): Promise<void> {
  await page.route(
    (url) => platformPath(url.pathname) === BATCH_PRIORITY_PATH,
    async (route) => {
      const request = route.request();
      if (request.method() !== "POST") {
        await route.fallback();
        return;
      }
      const body: unknown = request.postDataJSON();
      posts.push(body);
      await route.fulfill({
        body: JSON.stringify(success(batchPriorityAppliedAnswer(body))),
        contentType: "application/json",
        status: 200,
      });
    }
  );
}
