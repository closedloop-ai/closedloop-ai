import {
  CollaboratorArtifactType,
  DirectCollaboratorSource,
} from "@repo/api/src/types/artifact-collaborators";
import {
  BranchIdentityAvailability,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import { Priority } from "@repo/api/src/types/common";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import { DocumentType, IssueStatus } from "@repo/api/src/types/document";
import { DocumentListField } from "@repo/api/src/types/document-list-query-registry";
import { ListPageMode } from "@repo/api/src/types/list-page-contract";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  ListSortDirection,
} from "@repo/api/src/types/list-query-expression";
import { listQueryExpressionSchema } from "@repo/api/src/types/list-query-expression-schema";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { issuesKeysetFixtureRead } from "@repo/app/shared/storybook/issues-keyset-fixture";
import { STORY_PEOPLE } from "@repo/app/shared/storybook/story-people";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { measuredCosts } from "./artifact-costs-fixtures";
import { createFixtureInstant, minutesAgo } from "./fixture-clock";
import { keysetStoryPage, keysetStoryPageInfo } from "./keyset-story-page";
import { liveAppShellRoutes } from "./live-app-fixtures";
import {
  dana,
  noFavoritesRoute,
  orgAndStoryPeopleRoute,
  storyMember,
} from "./org-people-fixtures";

// The live Issues index (`apps/app/.../issues/page.tsx`, `IssuesIndexView`)
// reads the org's issues (`GET /documents?types=FEATURE`) and the workspace's
// people for the owner column (`GET /users`). DI-13 (ISS-12587): one issue
// per issue status, across two projects, so the board shows every column and
// grouping by project shows two groups. Titles are the Documents & Issues
// design tickets'.

const fixtureInstant = createFixtureInstant("2026-10-23T00:00:00.000Z");

const DESIGN_PROJECT = { id: "project-doc-iss", name: "Documents & Issues" };
const PLATFORM_PROJECT = { id: "project-platform", name: "Platform" };

function issue(
  slugNumber: number,
  title: string,
  status: IssueStatus,
  priority: Priority | null,
  assignee: DocumentWithProject["assignee"],
  project: { id: string; name: string },
  updatedAt: Date
): DocumentWithProject {
  return createMockDocument({
    assignee,
    assigneeId: assignee?.id ?? null,
    createdAt: new Date("2026-10-15T15:50:00.000Z"),
    createdById: dana.id,
    // A UUID: the collaborators read rejects any other artifact id.
    id: `00000000-0000-4000-8000-${String(slugNumber).padStart(12, "0")}`,
    organizationId: "org_test",
    priority,
    project,
    projectId: project.id,
    slug: `ISS-${slugNumber}`,
    sortOrder: slugNumber,
    status,
    title,
    type: DocumentType.Feature,
    updatedAt,
  });
}

const DESIGN_TICKET_ISSUES: DocumentWithProject[] = [
  issue(
    12_576,
    "Design the full four-tab Issue detail page",
    IssueStatus.Done,
    Priority.High,
    storyMember(STORY_PEOPLE.elena),
    DESIGN_PROJECT,
    authored("2026-10-22T20:30:00.000Z")
  ),
  issue(
    12_581,
    "Issue comment model and GitHub/Linear mapping",
    IssueStatus.InReview,
    Priority.High,
    storyMember(STORY_PEOPLE.elena),
    DESIGN_PROJECT,
    authored("2026-10-22T15:19:00.000Z")
  ),
  issue(
    12_587,
    "Design the full Issues list page",
    IssueStatus.InProgress,
    Priority.High,
    storyMember(STORY_PEOPLE.elena),
    DESIGN_PROJECT,
    authored("2026-10-22T13:03:00.000Z")
  ),
  issue(
    12_574,
    "Design the full four-tab Document detail page",
    IssueStatus.Todo,
    Priority.High,
    storyMember(STORY_PEOPLE.samuel),
    DESIGN_PROJECT,
    authored("2026-10-21T12:36:00.000Z")
  ),
  issue(
    12_584,
    "Metrics card v1: artifact count",
    IssueStatus.Backlog,
    Priority.Low,
    null,
    DESIGN_PROJECT,
    authored("2026-10-21T12:36:00.000Z")
  ),
  issue(
    12_609,
    "Move Branch Detail design preview onto the shared detail design shell",
    IssueStatus.Blocked,
    Priority.Medium,
    storyMember(STORY_PEOPLE.daveth),
    PLATFORM_PROJECT,
    authored("2026-10-16T10:34:00.000Z")
  ),
  issue(
    12_901,
    "Expect one avatar initial; use CI's Branches baseline",
    IssueStatus.Triage,
    Priority.Urgent,
    dana,
    PLATFORM_PROJECT,
    authored("2026-10-22T22:03:00.000Z")
  ),
  issue(
    12_588,
    "Hand off finished Document and Issue surfaces to engineering",
    IssueStatus.Canceled,
    Priority.Medium,
    storyMember(STORY_PEOPLE.elena),
    DESIGN_PROJECT,
    authored("2026-10-21T12:36:00.000Z")
  ),
];

/**
 * ISS-14524: board card variety, fictional people with illustrated or
 * initials avatars, every priority and none, unassigned, updated minutes to weeks ago, and titles
 * long enough to wrap.
 */
const BOARD_EXAMPLE_ISSUES: DocumentWithProject[] = [
  issue(
    14_524,
    "Board cards: avatar, updated time and priority on one row",
    IssueStatus.InReview,
    Priority.High,
    storyMember(STORY_PEOPLE.elena),
    DESIGN_PROJECT,
    minutesAgo(12)
  ),
  issue(
    13_111,
    "Load a counted keyset lane before any scroll event",
    IssueStatus.InProgress,
    Priority.Urgent,
    storyMember(STORY_PEOPLE.priya),
    PLATFORM_PROJECT,
    minutesAgo(5)
  ),
  issue(
    14_155,
    "Wrap long unbroken tokens inside board card titles instead of overflowing the lane",
    IssueStatus.InProgress,
    Priority.Medium,
    storyMember(STORY_PEOPLE.amara),
    DESIGN_PROJECT,
    minutesAgo(150)
  ),
  issue(
    11_210,
    "Replace the relay's long-lived static credentials with short-lived tokens",
    IssueStatus.Todo,
    Priority.Urgent,
    storyMember(STORY_PEOPLE.kai),
    PLATFORM_PROJECT,
    authored("2026-10-21T09:15:00.000Z")
  ),
  issue(
    13_522,
    "Show branches and deployments with an unknown status in their own lane",
    IssueStatus.Todo,
    null,
    null,
    PLATFORM_PROJECT,
    authored("2026-10-20T14:00:00.000Z")
  ),
  issue(
    12_435,
    "Remove loops from the MCP server",
    IssueStatus.Backlog,
    null,
    storyMember(STORY_PEOPLE.leila),
    PLATFORM_PROJECT,
    authored("2026-10-18T10:00:00.000Z")
  ),
  issue(
    12_610,
    "Storybook 3.0: retire the v1.0 roots and tag stories by maturity",
    IssueStatus.Done,
    Priority.Medium,
    storyMember(STORY_PEOPLE.grace),
    DESIGN_PROJECT,
    authored("2026-10-12T16:40:00.000Z")
  ),
  issue(
    12_796,
    "Turn the Datadog exporters back on behind a monitor downtime",
    IssueStatus.Blocked,
    Priority.Low,
    storyMember(STORY_PEOPLE.tomas),
    PLATFORM_PROJECT,
    authored("2026-10-09T11:30:00.000Z")
  ),
];

export const issuesListFixture: DocumentWithProject[] = [
  ...DESIGN_TICKET_ISSUES,
  ...BOARD_EXAMPLE_ISSUES,
];

function authored(instant: string): Date {
  return new Date(fixtureInstant(instant));
}

/** Each issue's comment count and its assignee as its collaborator. */
function collaboratorsRoute(issues: DocumentWithProject[]): FixtureRoute {
  return {
    method: "GET",
    path: "/artifacts/collaborators",
    respond: ({ searchParams }) => ({
      // Only the requested ids: the list rejects any other identity.
      results: issues.flatMap((issue, index) =>
        searchParams.getAll("artifactIds").includes(issue.id)
          ? [collaboratorResult(issue, index)]
          : []
      ),
    }),
  };
}

function collaboratorResult(issue: DocumentWithProject, index: number) {
  return {
    artifactId: issue.id,
    artifactType: CollaboratorArtifactType.Document,
    commentCount: (index * 3) % 7,
    collaborators: {
      availability: BranchIdentityAvailability.Complete,
      people: issue.assignee
        ? [
            {
              provider: BranchPersonProvider.ClosedLoop,
              id: issue.assignee.id,
              displayName: [issue.assignee.firstName, issue.assignee.lastName]
                .filter(Boolean)
                .join(" "),
            },
          ]
        : [],
      sources: Object.fromEntries(
        Object.values(DirectCollaboratorSource).map((source) => [
          source,
          BranchIdentityAvailability.Complete,
        ])
      ),
    },
  };
}

/** The reads the live Issues index makes, answered with `issues`. */
export function issuesListRoutes(
  issues: DocumentWithProject[] = issuesListFixture
): FixtureRoute[] {
  return [
    ...liveAppShellRoutes,
    orgAndStoryPeopleRoute,
    noFavoritesRoute,
    {
      method: "GET",
      path: "/documents",
      respond: ({ searchParams }) =>
        issuesKeysetFixtureRead(issues, searchParams, FIXTURE_NOW),
    },
    collaboratorsRoute(issues),
    {
      method: "GET",
      path: "/documents/summary",
      respond: () => ({
        total: issues.length,
        producedByAgentSessions: 0,
        updatedInWindow: issues.length,
        neverEdited: 0,
        windowDays: 7,
      }),
    },
    {
      method: "POST",
      path: "/documents/costs",
      respond: () => measuredCosts(issues.length),
    },
    {
      method: "POST",
      path: "/artifacts/related-sessions",
      respond: () => ({ results: {} }),
    },
  ];
}

const FIXTURE_NOW = "2026-10-23T00:00:00.000Z";

/**
 * More issues than one page holds: the fixture's issues repeated under new
 * slugs, so a paged view has a second page (ISS-13707).
 */
export const issuesListLongFixture: DocumentWithProject[] = Array.from(
  { length: 30 },
  (_unused, index) => index
).flatMap((index) => {
  const base = DESIGN_TICKET_ISSUES[index % DESIGN_TICKET_ISSUES.length];
  if (base === undefined) {
    return [];
  }
  const slugNumber = 13_000 + index;
  return [
    {
      ...base,
      id: `00000000-0000-4000-8000-${String(slugNumber).padStart(12, "0")}`,
      slug: `ISS-${slugNumber}`,
      sortOrder: slugNumber,
      title: `${base.title} (${index + 1})`,
    },
  ];
});

/**
 * `issuesListRoutes` with its flat reads paged the way the API pages them:
 * the keyset read returns `limit` rows from the opaque `cursor` (here the row
 * offset), with `nextCursor` while rows remain; the offset page read returns
 * the page envelope with the types it applied, as the API does, so the client
 * reads it as one page rather than a legacy bare list it re-sorts and slices.
 * Grouped reads are unchanged.
 */
export function issuesPagedListRoutes(
  issues: DocumentWithProject[]
): FixtureRoute[] {
  return [
    {
      method: "GET",
      path: "/documents",
      respond: ({ searchParams }) => pagedIssuesRead(issues, searchParams),
    },
    ...issuesListRoutes(issues),
  ];
}

function pagedIssuesRead(
  issues: DocumentWithProject[],
  searchParams: URLSearchParams
): unknown {
  const limit = Number(searchParams.get("limit"));
  if (searchParams.get("pageMode") !== ListPageMode.Keyset && limit > 0) {
    const offset = Number(searchParams.get("offset") ?? 0);
    const items = issues.slice(offset, offset + limit);
    return {
      items,
      total: issues.length,
      limit,
      offset,
      hasMore: offset + items.length < issues.length,
      appliedTypes: searchParams.getAll("types"),
    };
  }
  if (
    searchParams.get("pageMode") !== ListPageMode.Keyset ||
    searchParams.has("view") ||
    searchParams.has("groupKey") ||
    !(limit > 0)
  ) {
    return issuesKeysetFixtureRead(issues, searchParams, FIXTURE_NOW);
  }
  return keysetStoryPage(
    "Issues",
    sortedByListQuery(issues, searchParams),
    searchParams,
    keysetStoryPageInfo("Issues", searchParams, FIXTURE_NOW)
  );
}

/**
 * The flat keyset read's rows in the order its `listQuery` names, as the API
 * orders them: a Name (title) sort orders by title; any other order keeps the
 * fixture's.
 */
function sortedByListQuery(
  issues: DocumentWithProject[],
  searchParams: URLSearchParams
): DocumentWithProject[] {
  const raw = searchParams.get(LIST_QUERY_EXPRESSION_PARAM);
  if (raw === null) {
    return issues;
  }
  const parsed = listQueryExpressionSchema.safeParse(JSON.parse(raw));
  const [sort] = parsed.success ? (parsed.data.sorts ?? []) : [];
  if (sort?.field !== DocumentListField.Title) {
    return issues;
  }
  const sign = sort.direction === ListSortDirection.Desc ? -1 : 1;
  return [...issues].sort(
    (left, right) => sign * left.title.localeCompare(right.title)
  );
}
