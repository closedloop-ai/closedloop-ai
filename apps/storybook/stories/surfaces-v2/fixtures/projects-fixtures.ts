import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import type { ProjectArtifactBoardPageResponse } from "@repo/api/src/types/project-artifact-board-page";
import {
  ProjectArtifactPlacementKind,
  projectArtifactPlacementValidator,
} from "@repo/api/src/types/project-artifact-placement";
import type {
  DetailedArtifact,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import { type Tag, TagColor } from "@repo/api/src/types/tag";
import {
  type TeamMember,
  type TeamRepository,
  TeamRole,
  type TeamWithCounts,
} from "@repo/api/src/types/teams";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  STORY_PEOPLE,
  type StoryPerson,
} from "@repo/app/shared/storybook/story-people";
import { makeRawArtifact } from "@repo/app/shared/test-fixtures/documents";
import { makeProject } from "@repo/app/shared/test-fixtures/project";
import { minutesAgo } from "./fixture-clock";
import { liveAppShellRoutes } from "./live-app-fixtures";
import {
  dana,
  hana,
  marco,
  noFavoritesRoute,
  orgAndStoryPeopleRoute,
  priya,
  storyMember,
} from "./org-people-fixtures";

// The live team Projects pages (`apps/app/.../teams/[teamId]/projects/...`)
// read the team (`GET /teams/:teamId`) and its projects
// (`GET /projects?teamId=…`, active ones by `excludeStatus=ARCHIVED`, archived
// ones by `status=ARCHIVED`). The team is the Global Nav's "Platform
// Engineering", so its sidebar item is the active one.

export const PROJECTS_TEAM_ID = "platform-engineering";
export const PROJECTS_PATH = `/teams/${PROJECTS_TEAM_ID}/projects`;

export const projectsTeamFixture: TeamWithCounts = {
  createdAt: new Date("2026-01-12T09:00:00.000Z"),
  id: PROJECTS_TEAM_ID,
  memberCount: 4,
  name: "Platform Engineering",
  organizationId: "org_test",
  projectCount: 6,
  slug: PROJECTS_TEAM_ID,
  updatedAt: new Date("2026-09-30T09:00:00.000Z"),
};

const TEAMS = [{ id: PROJECTS_TEAM_ID, name: "Platform Engineering" }];
const DAY_MINUTES = 24 * 60;
const WEEK_MINUTES = 7 * DAY_MINUTES;

function project(
  index: number,
  overrides: Partial<ProjectWithDetails> & Pick<ProjectWithDetails, "name">
): ProjectWithDetails {
  return makeProject({
    createdAt: new Date("2026-07-01T09:00:00.000Z"),
    createdById: dana.id,
    id: `project-${index}`,
    organizationId: "org_test",
    slug: `PRO-${40 + index}`,
    sortOrder: index,
    teams: TEAMS,
    updatedAt: new Date("2026-10-05T12:00:00.000Z"),
    ...overrides,
  });
}

/**
 * ISS-14524: fictional owners with illustrated or initials avatars, every
 * priority and none, an unowned project, updated minutes to weeks ago, and a name long
 * enough to wrap on a board card.
 */
export const projectsFixture: ProjectWithDetails[] = [
  project(1, {
    ...owner(STORY_PEOPLE.priya),
    completionPercentage: 64,
    description: "Branch and session traces in one timeline.",
    name: "Session trace timeline",
    priority: Priority.High,
    status: ProjectStatus.InProgress,
    targetDate: new Date("2026-10-24T00:00:00.000Z"),
    updatedAt: minutesAgo(9),
  }),
  project(2, {
    ...owner(STORY_PEOPLE.tomas),
    completionPercentage: 38,
    description: "Retry and backoff for desktop sync.",
    name: "Desktop sync reliability",
    priority: Priority.Urgent,
    status: ProjectStatus.InProgress,
    targetDate: new Date("2026-10-15T00:00:00.000Z"),
    updatedAt: minutesAgo(40),
  }),
  project(3, {
    ...owner(STORY_PEOPLE.samuel),
    completionPercentage: 82,
    description: "Usage, cost and lost-work insights.",
    name: "Insights v2",
    priority: Priority.Medium,
    status: ProjectStatus.InProgress,
    targetDate: new Date("2026-11-07T00:00:00.000Z"),
    updatedAt: minutesAgo(3 * 60),
  }),
  project(4, {
    ...owner(STORY_PEOPLE.elena),
    completionPercentage: 0,
    description: "Storybook pages that match the live app.",
    name: "Design system convergence",
    priority: Priority.Medium,
    status: ProjectStatus.NotStarted,
    targetDate: new Date("2026-12-01T00:00:00.000Z"),
    updatedAt: minutesAgo(2 * DAY_MINUTES),
  }),
  project(5, {
    ...owner(STORY_PEOPLE.grace),
    completionPercentage: 100,
    description: "Guided onboarding and the dashboard tour.",
    name: "Guided onboarding",
    priority: Priority.Low,
    status: ProjectStatus.Completed,
    targetDate: new Date("2026-09-26T00:00:00.000Z"),
    updatedAt: minutesAgo(3 * WEEK_MINUTES),
  }),
  project(6, {
    ...owner(STORY_PEOPLE.daveth),
    completionPercentage: 51,
    description: "Compute target health and pairing.",
    name: "Compute targets",
    priority: Priority.High,
    status: ProjectStatus.InProgress,
    targetDate: new Date("2026-10-31T00:00:00.000Z"),
    updatedAt: minutesAgo(DAY_MINUTES + 60),
  }),
  project(9, {
    assigneeId: null,
    completionPercentage: 23,
    description: "Reconnects and back-pressure for the relay.",
    name: "Relay and realtime hardening",
    priority: null,
    status: ProjectStatus.InProgress,
    targetDate: null,
    updatedAt: minutesAgo(5 * DAY_MINUTES),
  }),
  project(10, {
    ...owner(STORY_PEOPLE.kai),
    completionPercentage: 10,
    description: "PRD-798 and PRD-799.",
    name: "Documents and Issues: one list, one board and one detail page for every artifact",
    priority: Priority.Urgent,
    status: ProjectStatus.NotStarted,
    targetDate: new Date("2026-12-12T00:00:00.000Z"),
    updatedAt: minutesAgo(2 * WEEK_MINUTES),
  }),
];

export const archivedProjectsFixture: ProjectWithDetails[] = [
  project(7, {
    assignee: priya,
    assigneeId: priya.id,
    completionPercentage: 100,
    name: "Loop runner migration",
    priority: Priority.Medium,
    status: ProjectStatus.Archived,
  }),
  project(8, {
    assignee: dana,
    assigneeId: dana.id,
    completionPercentage: 72,
    name: "Legacy issues board",
    priority: Priority.Low,
    status: ProjectStatus.Archived,
  }),
];

export const projectsTeamMembersFixture: TeamMember[] = [
  dana,
  priya,
  marco,
  hana,
].map((user, index) => ({
  createdAt: new Date("2026-01-12T09:00:00.000Z"),
  id: `team-member-${index + 1}`,
  role: index === 0 ? TeamRole.Admin : TeamRole.Member,
  teamId: PROJECTS_TEAM_ID,
  user,
  userId: user.id,
}));

/** The workspace's tags (`GET /tags`), for the artifact table's Tags filter. */
export const workspaceTagsFixture: Tag[] = [
  { color: TagColor.Blue, id: "tag-platform", name: "Platform" },
  { color: TagColor.Violet, id: "tag-q4", name: "Q4" },
].map((tag) => ({
  ...tag,
  createdAt: new Date("2026-01-12T09:00:00.000Z"),
  createdById: dana.id,
  organizationId: "org_test",
  updatedAt: new Date("2026-01-12T09:00:00.000Z"),
}));

/** The repositories the team works in (`GET /teams/:teamId/repositories`). */
export const projectsTeamRepositoriesFixture: TeamRepository[] = [
  "closedloop-ai",
  "desktop",
].map((name, index) => ({
  createdAt: new Date("2026-01-12T09:30:00.000Z"),
  id: `team-repo-${index + 1}`,
  installationRepositoryId: `install-repo-${index + 1}`,
  isDefaultSelected: index === 0,
  isPrimary: index === 0,
  repository: {
    fullName: `closedloop-ai/${name}`,
    githubRepoId: `${70_000 + index}`,
    id: `install-repo-${index + 1}`,
    installationId: "ghi_test",
    name,
    owner: "closedloop-ai",
    private: true,
  },
  teamId: PROJECTS_TEAM_ID,
  updatedAt: new Date("2026-01-12T09:30:00.000Z"),
}));

/** The project Project Detail opens: Session trace timeline. */
export const projectDetailFixture = projectsFixture[0] as ProjectWithDetails;

function doc(
  id: string,
  subtype: DetailedArtifact["subtype"],
  slug: string,
  name: string,
  status: string,
  assignee: typeof dana,
  updatedAt: string
): DetailedArtifact {
  const artifact = makeRawArtifact(ArtifactType.Document, {
    assignee,
    assigneeId: assignee.id,
    createdAt: new Date("2026-09-02T09:00:00.000Z"),
    createdById: dana.id,
    id,
    name,
    organizationId: "org_test",
    priority: Priority.High,
    projectId: projectDetailFixture.id,
    slug,
    status,
    subtype,
    updatedAt: new Date(updatedAt),
  });
  return {
    ...artifact,
    tags: [{ color: TagColor.Blue, id: "tag-platform", name: "Platform" }],
  };
}

const prd = doc(
  "prd-1",
  ArtifactSubtype.Prd,
  "PRD-812",
  "Session trace timeline",
  DocumentStatus.Approved,
  dana,
  "2026-10-01T10:00:00.000Z"
);
const plan = doc(
  "plan-1",
  ArtifactSubtype.ImplementationPlan,
  "PLN-2140",
  "Session trace timeline: implementation plan",
  DocumentStatus.InReview,
  priya,
  "2026-10-03T15:00:00.000Z"
);
const issues = [
  doc(
    "issue-1",
    ArtifactSubtype.Feature,
    "ISS-11402",
    "Wire session lanes into the branch trace",
    IssueStatus.InProgress,
    dana,
    "2026-10-06T08:00:00.000Z"
  ),
  doc(
    "issue-2",
    ArtifactSubtype.Feature,
    "ISS-11403",
    "Comments rail for the combined trace",
    IssueStatus.InReview,
    marco,
    "2026-10-05T17:00:00.000Z"
  ),
  doc(
    "issue-3",
    ArtifactSubtype.Feature,
    "ISS-11404",
    "Timeline zoom presets",
    IssueStatus.Todo,
    hana,
    "2026-10-04T12:00:00.000Z"
  ),
];
const runbook = doc(
  "doc-7",
  ArtifactSubtype.Doc,
  "DOC-118",
  "Trace timeline rollout notes",
  DocumentStatus.Draft,
  priya,
  "2026-09-30T09:00:00.000Z"
);

const branch: DetailedArtifact = makeRawArtifact(ArtifactType.Branch, {
  assignee: dana,
  assigneeId: dana.id,
  createdAt: new Date("2026-10-02T09:00:00.000Z"),
  externalUrl: "https://github.com/closedloop-ai/closedloop-ai/pull/7031",
  id: "branch-4410",
  name: "fea-4410-branch-trace",
  organizationId: "org_test",
  projectId: "project-1",
  slug: "BR-4410",
  updatedAt: new Date("2026-10-06T09:24:00.000Z"),
});

/** The project's PRD, its plan and issues, as the artifact reads carry them. */
export const projectArtifactsFixture = { branch, issues, plan, prd };

/** The project's artifact tree: the PRD produces its plan and issues. */
export const projectTreeFixture: ProjectTreeDetailsResponse = {
  externalParents: [],
  nodes: [
    {
      children: [plan, ...issues].map((child) => ({
        ...child,
        depth: 1,
        linkType: LinkType.Produces,
        parentId: prd.id,
      })),
      root: prd,
    },
    { children: [], root: runbook },
    { children: [], root: branch },
  ],
};

/** The same tree with every artifact finished, so "Hide completed" hides all. */
export const completedProjectTreeFixture: ProjectTreeDetailsResponse = {
  ...projectTreeFixture,
  nodes: projectTreeFixture.nodes.map((node) => ({
    children: node.children.map((child) => ({
      ...child,
      status:
        child.subtype === ArtifactSubtype.Feature
          ? IssueStatus.Done
          : DocumentStatus.Executed,
    })),
    root: { ...node.root, status: DocumentStatus.Executed },
  })),
};

/** A project with nothing in it yet. */
export const emptyProjectTreeFixture: ProjectTreeDetailsResponse = {
  externalParents: [],
  nodes: [],
};

/** The reads the team Projects pages make, answered with `projects`. */
export function projectsRoutes(
  projects: ProjectWithDetails[] = projectsFixture,
  archived: ProjectWithDetails[] = archivedProjectsFixture,
  projectTree: ProjectTreeDetailsResponse = projectTreeFixture
): FixtureRoute[] {
  return [
    ...liveAppShellRoutes,
    orgAndStoryPeopleRoute,
    noFavoritesRoute,
    { method: "GET", path: "/projects/favorites", respond: () => [] },
    { method: "GET", path: "/tags", respond: () => workspaceTagsFixture },
    {
      method: "GET",
      path: `/teams/${PROJECTS_TEAM_ID}`,
      respond: () => projectsTeamFixture,
    },
    {
      method: "GET",
      path: `/teams/${PROJECTS_TEAM_ID}/repositories`,
      respond: () => projectsTeamRepositoriesFixture,
    },
    {
      method: "GET",
      path: `/teams/${PROJECTS_TEAM_ID}/members`,
      respond: () => projectsTeamMembersFixture,
    },
    {
      method: "GET",
      path: `/projects/${projectDetailFixture.id}/tree`,
      respond: () => projectTree,
    },
    {
      // ISS-14409: the summary band's cost read, with no session spend.
      method: "POST",
      path: "/documents/costs",
      respond: () => ({ artifacts: [], sessionCosts: [] }),
    },
    {
      method: "POST",
      path: `/projects/${projectDetailFixture.id}/artifacts/placement`,
      respond: ({ body }) => {
        const placement = projectArtifactPlacementValidator.parse(body);
        if (placement.kind !== ProjectArtifactPlacementKind.Place) {
          throw new Error("Project detail fixture accepts placement only");
        }
        return {
          affectedArtifactIds: placement.sourceArtifactIds,
          affectedProjectIds: [placement.destinationProjectId],
          placed: true,
          placement: {
            destinationProjectId: placement.destinationProjectId,
            position: placement.position,
            sourceArtifactIds: placement.sourceArtifactIds,
            ...(placement.targetArtifactId
              ? { targetArtifactId: placement.targetArtifactId }
              : {}),
          },
          projectVersions: {
            [placement.destinationProjectId]: "story-version-next",
          },
          replayed: false,
          transactionId: "a2837896-5542-4644-9262-21ad2d927a7e",
          undoAvailable: true,
        };
      },
    },
    {
      method: "GET",
      path: `/projects/${projectDetailFixture.id}`,
      respond: () => projectDetailFixture,
    },
    {
      method: "GET",
      path: "/projects",
      respond: ({ searchParams }) =>
        searchParams.get("status") === ProjectStatus.Archived
          ? archived
          : projects,
    },
  ];
}

export const projectsApiRoutes = projectsRoutes();

function owner(person: StoryPerson) {
  const assignee = storyMember(person);
  return { assignee, assigneeId: assignee.id };
}

const BOARD_PROJECT_ID = "22222222-2222-7222-8222-222222222222";
const BOARD_ORGANIZATION_ID = "33333333-3333-7333-8333-333333333333";

/**
 * The Project Detail board read (`GET /projects/:id/artifacts/board`).
 * ISS-14524 (Nerys: no items the app does not have there): document cards
 * only, PRDs, plans, docs and issues, with fictional people (illustrated or
 * initials avatars) and one unassigned card, every priority and none, updated
 * minutes to weeks ago, and a title long enough to wrap. The read's schema
 * requires an email on every assignee, so these carry reserved `example.com`
 * addresses.
 */
export const projectDetailBoardPageFixture = {
  lanes: [
    boardLane(IssueStatus.Todo, "Todo", [
      boardCard(1, "ISS-11404", "Timeline zoom presets", {
        assignee: STORY_PEOPLE.amara,
        priority: Priority.Low,
        status: IssueStatus.Todo,
        updatedMinutesAgo: 3 * DAY_MINUTES,
      }),
      boardCard(
        2,
        "ISS-11409",
        "Keep the trace timeline scrolled to the newest turn while a session is still streaming events",
        {
          assignee: null,
          priority: null,
          status: IssueStatus.Todo,
          updatedMinutesAgo: 2 * WEEK_MINUTES,
        }
      ),
    ]),
    boardLane(IssueStatus.InProgress, "In Progress", [
      boardCard(3, "ISS-11402", "Wire session lanes into the branch trace", {
        assignee: STORY_PEOPLE.priya,
        priority: Priority.Urgent,
        status: IssueStatus.InProgress,
        updatedMinutesAgo: 9,
      }),
      boardCard(
        4,
        "ISS-11407",
        "Keep each agent's lane color when a run restarts",
        {
          assignee: STORY_PEOPLE.daveth,
          priority: null,
          status: IssueStatus.InProgress,
          updatedMinutesAgo: 50,
        }
      ),
    ]),
    boardLane(IssueStatus.InReview, "In Review", [
      boardCard(9, "DOC-118", "Trace timeline rollout notes", {
        assignee: STORY_PEOPLE.grace,
        priority: null,
        status: DocumentStatus.InReview,
        subtype: ArtifactSubtype.Doc,
        updatedMinutesAgo: 3,
      }),
      boardCard(5, "PLN-2140", "Session trace timeline: implementation plan", {
        assignee: STORY_PEOPLE.samuel,
        priority: Priority.Medium,
        status: DocumentStatus.InReview,
        subtype: ArtifactSubtype.ImplementationPlan,
        updatedMinutesAgo: 5 * 60,
      }),
      boardCard(6, "ISS-11403", "Comments rail for the combined trace", {
        assignee: STORY_PEOPLE.elena,
        priority: Priority.High,
        status: IssueStatus.InReview,
        updatedMinutesAgo: DAY_MINUTES + 30,
      }),
      boardCard(7, "PRD-812", "Session trace timeline", {
        assignee: STORY_PEOPLE.tomas,
        priority: Priority.High,
        status: DocumentStatus.InReview,
        subtype: ArtifactSubtype.Prd,
        updatedMinutesAgo: 4 * DAY_MINUTES,
      }),
    ]),
    boardLane(IssueStatus.Done, "Done", [
      boardCard(8, "ISS-11398", "Session lane colors follow the agent", {
        assignee: STORY_PEOPLE.kai,
        priority: Priority.Medium,
        status: IssueStatus.Done,
        updatedMinutesAgo: 3 * WEEK_MINUTES,
      }),
    ]),
  ],
  populationRevision: "a".repeat(64),
  rootIds: Array.from({ length: 9 }, (_unused, index) => boardUuid(index + 1)),
} satisfies ProjectArtifactBoardPageResponse;

function boardLane(
  id: string,
  label: string,
  cards: ProjectArtifactBoardPageResponse["lanes"][number]["cards"]
) {
  return { cards, complete: true, count: cards.length, id, label };
}

function boardCard(
  index: number,
  slug: string,
  name: string,
  card: {
    assignee: StoryPerson | null;
    priority: Priority | null;
    status: string;
    subtype?: ArtifactSubtype;
    updatedMinutesAgo: number;
  }
) {
  const assignee = card.assignee ? boardAssignee(card.assignee) : null;
  return {
    artifact: {
      assignee,
      assigneeId: assignee?.id ?? null,
      createdAt: new Date("2026-10-19T00:00:00.000Z"),
      createdById: null,
      dueDate: null,
      externalUrl: null,
      id: boardUuid(index),
      name,
      organizationId: BOARD_ORGANIZATION_ID,
      priority: card.priority,
      projectId: BOARD_PROJECT_ID,
      slug,
      sortOrder: index,
      status: card.status,
      subtype: card.subtype ?? ArtifactSubtype.Feature,
      type: ArtifactType.Document,
      updatedAt: new Date(Date.now() - card.updatedMinutesAgo * 60_000),
    },
    descendantCount: 0,
  };
}

function boardAssignee(person: StoryPerson) {
  const index = Object.values(STORY_PEOPLE).indexOf(person) + 1;
  return {
    avatarUrl: person.avatarUrl,
    email: `${person.firstName.toLowerCase()}@example.com`,
    firstName: person.firstName,
    id: `44444444-4444-7444-8444-${String(index).padStart(12, "0")}`,
    lastName: person.lastName,
  };
}

function boardUuid(index: number): string {
  return `11111111-1111-7111-8111-${String(index).padStart(12, "0")}`;
}
