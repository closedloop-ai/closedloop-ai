import type { IncomingMessage, ServerResponse } from "node:http";
import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact.ts";
import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status.ts";
import { ARTIFACT_STATUS_DISPLAY_LABELS } from "@repo/api/src/types/artifact-status-display.ts";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document.ts";
import { ProjectStatus } from "@repo/api/src/types/project.ts";
import {
  ProjectArtifactBoardGroup,
  projectArtifactBoardPagePath,
} from "@repo/api/src/types/project-artifact-board-page.ts";
import {
  type PlaceProjectArtifactsRequest,
  ProjectArtifactPlacementGroupField,
  ProjectArtifactPlacementKind,
  ProjectArtifactPlacementPosition,
  projectArtifactPlacementValidator,
  type UndoProjectArtifactPlacementRequest,
} from "@repo/api/src/types/project-artifact-placement.ts";
import { type TeamMember, TeamRole } from "@repo/api/src/types/teams.ts";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  rejectUnauthorized,
  writeApiResult,
} from "./branch-details-authenticated-cloud";

const teamId = "019c24dc-9445-75ec-8136-c4e6d83147fa";
export const projectId = "01a10c52-ee2a-7191-a067-46eed1548d1c";
export const rootId = "01a10c52-ee2a-7191-a067-46eed1548d1d";
export const childId = "01a10c52-ee2a-7191-a067-46eed1548d1e";
const grandchildId = "01a10c52-ee2a-7191-a067-46eed1548d1f";
const leafId = "01a10c52-ee2a-7191-a067-46eed1548d20";
export const otherId = "01a10c52-ee2a-7191-a067-46eed1548d21";
export const firstNeighborId = "01a10c52-ee2a-7191-a067-46eed1548d22";
export const secondNeighborId = "01a10c52-ee2a-7191-a067-46eed1548d23";
export const crossProjectRootId = "01a10c52-ee2a-7191-a067-46eed1548d25";
export const crossProjectRootName = "Cross-project child root";
const externalParentId = "01a10c52-ee2a-7191-a067-46eed1548d26";
const externalParentProjectId = "01a10c52-ee2a-7191-a067-46eed1548d27";
export const projectPath = `/teams/${teamId}/projects/${projectId}`;
export const projectsPath = `/teams/${teamId}/projects`;
const placementPath = `/projects/${projectId}/artifacts/placement`;
const boardPath = new URL(
  projectArtifactBoardPagePath(projectId, {
    groupBy: ProjectArtifactBoardGroup.Status,
    pageSize: 1,
  }),
  "http://127.0.0.1"
).pathname;
const placementTransactionId = "01a15547-3d84-7691-bade-5b1fb07a9136";
const boardOrganizationId = "00000000-0000-4000-8000-000000000001";
const boardUserId = "00000000-0000-4000-8000-000000000002";
export const currentUser = {
  id: AUTHENTICATED_USER_ID,
  firstName: "Ada",
  lastName: "Lovelace",
  email: "ada@example.com",
  avatarUrl: null,
};
const team = {
  id: teamId,
  organizationId: AUTHENTICATED_ORGANIZATION_ID,
  name: "Platform",
  slug: "platform",
  memberCount: 1,
  projectCount: 1,
  createdAt: "2026-10-19T00:00:00Z",
  updatedAt: "2026-10-19T00:00:00Z",
};
export const project = {
  id: projectId,
  organizationId: AUTHENTICATED_ORGANIZATION_ID,
  name: "Sprint",
  description: "",
  priority: null,
  status: ProjectStatus.InProgress,
  assigneeId: null,
  createdById: AUTHENTICATED_USER_ID,
  slug: null,
  targetDate: null,
  codebaseSummary: null,
  lastIndexedAt: null,
  settings: {},
  sortOrder: null,
  createdAt: team.createdAt,
  updatedAt: team.updatedAt,
  completionPercentage: 0,
  teams: [{ id: teamId, name: team.name }],
};
export const root = artifact(
  rootId,
  "PRD-1",
  "Delivery plan",
  ArtifactSubtype.Prd
);
export const child = {
  ...artifact(
    childId,
    "ISS-1",
    "Implement project surface",
    ArtifactSubtype.Feature
  ),
  parentId: rootId,
  linkType: LinkType.Produces,
  depth: 1,
};
const grandchild = {
  ...artifact(
    grandchildId,
    "ISS-2",
    "Wire production data",
    ArtifactSubtype.Feature
  ),
  parentId: childId,
  linkType: LinkType.Produces,
  depth: 2,
};
const leaf = {
  ...artifact(leafId, "ISS-3", "Verify both shells", ArtifactSubtype.Feature),
  parentId: grandchildId,
  linkType: LinkType.Produces,
  depth: 3,
};

export const RECENTLY_UPDATED_ROW_COUNT = 1;
const second = {
  ...artifact(otherId, "ISS-4", "Independent issue", ArtifactSubtype.Feature),
  updatedAt: new Date().toISOString(),
};
const firstNeighbor = artifact(
  firstNeighborId,
  "ISS-5",
  "First neighboring issue",
  ArtifactSubtype.Feature
);
const secondNeighbor = artifact(
  secondNeighborId,
  "ISS-6",
  "Second neighboring issue",
  ArtifactSubtype.Feature
);
const crossProjectRoot = artifact(
  crossProjectRootId,
  "ISS-7",
  crossProjectRootName,
  ArtifactSubtype.Feature
);
const externalParent = {
  ...artifact(
    externalParentId,
    "PRD-2",
    "Parent in another project",
    ArtifactSubtype.Prd
  ),
  projectId: externalParentProjectId,
};

function artifact(
  id: string,
  slug: string,
  name: string,
  subtype: typeof ArtifactSubtype.Prd | typeof ArtifactSubtype.Feature,
  status?: DocumentStatus | IssueStatus
) {
  return {
    id,
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    projectId,
    type: ArtifactType.Document,
    subtype,
    name,
    slug,
    status:
      status ??
      (subtype === ArtifactSubtype.Prd
        ? DocumentStatus.Draft
        : IssueStatus.Todo),
    priority: null,
    assigneeId: null,
    assignee: null,
    dueDate: null,
    externalUrl: null,
    sortOrder: 0,
    createdById: AUTHENTICATED_USER_ID,
    createdAt: team.createdAt,
    updatedAt: team.updatedAt,
    currentVersion: 1,
    tags: [],
    customFieldValues: [],
  };
}

function boardArtifact(source: ReturnType<typeof artifact>) {
  return {
    ...source,
    organizationId: boardOrganizationId,
    createdById: boardUserId,
  };
}

export const branchRowName = "feat/desktop-all-artifacts";
export const branchRowCommentCount = 3;
const branchRoot = {
  ...artifact(
    "01a10c52-ee2a-7191-a067-46eed1548d24",
    "",
    branchRowName,
    ArtifactSubtype.Feature
  ),
  type: ArtifactType.Branch,
  subtype: null,
  status: "OPEN",
  commentCount: branchRowCommentCount,
};

type ProjectCloudRouteOptions = {
  rootTitle?: string;
  rootUpdatedAt?: string;
  externalParentRoot?: boolean;

  branchRow?: boolean;

  completedIssue?: boolean;
  groupedRoots?: boolean;
  ownedIssue?: boolean;
  statusParity?: boolean;
};

const RECOGNIZED_PATHS = new Set([
  "/me",
  "/users",
  "/artifacts/favorites",
  "/artifacts/collaborators",
  "/artifacts/related-sessions",
  "/agent-sessions",
]);
const RECOGNIZED_PREFIXES = ["/projects", "/teams", "/custom-fields"];

function isRecognizedPath(pathname: string) {
  return (
    RECOGNIZED_PATHS.has(pathname) ||
    RECOGNIZED_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}

const teamMember = {
  id: AUTHENTICATED_USER_ID,
  teamId,
  userId: AUTHENTICATED_USER_ID,
  role: TeamRole.Member,
  createdAt: new Date(team.createdAt),
  user: currentUser,
} satisfies TeamMember;

const STATIC_READS: Readonly<Record<string, unknown>> = {
  [`/projects/${projectId}`]: project,
  "/projects": [project],
  "/teams": [team],
  [`/teams/${teamId}`]: team,
  [`/teams/${teamId}/members`]: [teamMember],
  "/me": currentUser,
  "/users": [currentUser],
  "/artifacts/collaborators": { results: [] },
  "/agent-sessions": { sessions: [], total: 0 },
};

function readJsonBody(
  request: IncomingMessage,
  onBody: (body: unknown) => void
) {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    onBody(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  });
}

export function projectCloudRoutes(options: ProjectCloudRouteOptions = {}) {
  let unauthorized = 0;
  let treeReads = 0;
  let boardReads = 0;
  let reversed = false;
  let sharedBoardIssueStatus: IssueStatus = IssueStatus.Todo;
  let projectVersion = "version-1";
  const placements: PlaceProjectArtifactsRequest[] = [];
  const undos: UndoProjectArtifactPlacementRequest[] = [];
  const unauthorizedPaths: string[] = [];

  const writeTree = (response: ServerResponse) => {
    treeReads++;
    const nodes = [
      {
        root: {
          ...root,
          name: options.rootTitle ?? root.name,
          updatedAt: options.rootUpdatedAt ?? root.updatedAt,
        },
        children: [child, grandchild, leaf],
      },
      {
        root: {
          ...second,
          ...(options.completedIssue && { status: IssueStatus.Done }),
          ...(options.ownedIssue && {
            assigneeId: currentUser.id,
            assignee: currentUser,
          }),
        },
        children: [],
      },
      ...(options.branchRow ? [{ root: branchRoot, children: [] }] : []),
      ...(options.externalParentRoot
        ? [{ root: crossProjectRoot, children: [] }]
        : []),
      ...(options.groupedRoots
        ? [
            { root: firstNeighbor, children: [] },
            { root: secondNeighbor, children: [] },
          ]
        : []),
    ];
    writeApiResult(response, {
      nodes: reversed ? [...nodes].reverse() : nodes,
      externalParents: options.externalParentRoot
        ? [
            {
              childId: crossProjectRootId,
              linkType: LinkType.Produces,
              parent: externalParent,
            },
          ]
        : [],
      projectVersion,
    });
  };

  const inReviewLane = (issueCard: unknown) =>
    options.statusParity && sharedBoardIssueStatus === IssueStatus.InReview
      ? [
          {
            cards: [issueCard],
            complete: true,
            count: 1,
            id: IssueStatus.InReview,
            label:
              ARTIFACT_STATUS_DISPLAY_LABELS[ARTIFACT_STATUS_ROOT.InReview],
          },
        ]
      : [];

  const writeBoard = (response: ServerResponse) => {
    boardReads++;
    const issueCard = {
      artifact: boardArtifact({ ...second, status: sharedBoardIssueStatus }),
      descendantCount: 0,
    };
    const todoCards = options.statusParity
      ? [
          ...(sharedBoardIssueStatus === IssueStatus.Todo ? [issueCard] : []),
          { artifact: boardArtifact(firstNeighbor), descendantCount: 0 },
          { artifact: boardArtifact(secondNeighbor), descendantCount: 0 },
        ]
      : [issueCard];
    if (options.externalParentRoot) {
      todoCards.push({
        artifact: boardArtifact(crossProjectRoot),
        descendantCount: 0,
      });
    }
    writeApiResult(response, {
      lanes: [
        {
          cards: [{ artifact: boardArtifact(root), descendantCount: 3 }],
          complete: true,
          count: 1,
          id: DocumentStatus.Draft,
          label: "Draft",
        },
        {
          cards: todoCards,
          complete: true,
          count: todoCards.length,
          id: IssueStatus.Todo,
          label: "Todo",
        },
        ...inReviewLane(issueCard),
      ],
      populationRevision: "a".repeat(64),
      projectVersion,
      rootIds: options.statusParity
        ? [
            rootId,
            otherId,
            firstNeighborId,
            secondNeighborId,
            ...(options.externalParentRoot ? [crossProjectRootId] : []),
          ]
        : [
            rootId,
            otherId,
            ...(options.externalParentRoot ? [crossProjectRootId] : []),
          ],
    });
  };

  const writeUndo = (
    response: ServerResponse,
    parsed: UndoProjectArtifactPlacementRequest
  ) => {
    if (!options.statusParity) {
      throw new Error("Unexpected Undo request");
    }
    undos.push(parsed);
    sharedBoardIssueStatus = IssueStatus.Todo;
    projectVersion = "version-3";
    writeApiResult(response, {
      placed: true,
      transactionId: parsed.undoOfTransactionId,
      affectedArtifactIds: [otherId],
      affectedProjectIds: [projectId],
      projectVersions: { [projectId]: projectVersion },
      placement: {
        sourceArtifactIds: [otherId],
        destinationProjectId: projectId,
        position: ProjectArtifactPlacementPosition.Before,
        targetArtifactId: firstNeighborId,
      },
      sourceRootMappings: [
        { sourceArtifactId: otherId, rootArtifactId: otherId },
      ],
      replayed: false,
      undoAvailable: false,
    });
  };

  const writePlace = (
    response: ServerResponse,
    parsed: PlaceProjectArtifactsRequest
  ) => {
    placements.push(parsed);
    if (
      options.statusParity &&
      parsed.sourceArtifactIds.includes(otherId) &&
      parsed.lanePatch?.field === ProjectArtifactPlacementGroupField.Status &&
      parsed.lanePatch.value === IssueStatus.InReview
    ) {
      sharedBoardIssueStatus = IssueStatus.InReview;
    }
    reversed = true;
    projectVersion = "version-2";
    writeApiResult(response, {
      placed: true,
      transactionId: placementTransactionId,
      affectedArtifactIds: parsed.sourceArtifactIds,
      affectedProjectIds: [projectId],
      projectVersions: { [projectId]: projectVersion },
      placement: {
        sourceArtifactIds: parsed.sourceArtifactIds,
        destinationProjectId: parsed.destinationProjectId,
        position: parsed.position,
        targetArtifactId: parsed.targetArtifactId,
      },
      sourceRootMappings: parsed.sourceArtifactIds.map((sourceArtifactId) => ({
        sourceArtifactId,
        rootArtifactId: sourceArtifactId,
      })),
      replayed: false,
      undoAvailable: true,
    });
  };

  const writePlacement = (request: IncomingMessage, response: ServerResponse) =>
    readJsonBody(request, (body) => {
      const parsed = projectArtifactPlacementValidator.parse(body);
      if (parsed.kind === ProjectArtifactPlacementKind.Undo) {
        writeUndo(response, parsed);
        return;
      }
      if (parsed.kind !== ProjectArtifactPlacementKind.Place) {
        throw new Error("Expected a placement request");
      }
      writePlace(response, parsed);
    });

  const writeRelatedSessions = (
    request: IncomingMessage,
    response: ServerResponse
  ) =>
    readJsonBody(request, (body) => {
      const input = body as { artifactIds: string[] };
      writeApiResult(response, {
        results: Object.fromEntries(
          input.artifactIds.map((id) => [id, { items: [], total: 0 }])
        ),
      });
    });

  const dispatch = (
    request: IncomingMessage,
    response: ServerResponse,
    pathname: string
  ) => {
    const method = request.method ?? "GET";
    if (pathname === `/projects/${projectId}/tree`) {
      writeTree(response);
    } else if (method === "GET" && pathname === boardPath) {
      writeBoard(response);
    } else if (method === "GET" && pathname === placementPath) {
      writeApiResult(response, {
        projectId,
        projectVersion,
        canPlaceArtifacts: true,
      });
    } else if (method === "POST" && pathname === placementPath) {
      writePlacement(request, response);
    } else if (pathname === "/artifacts/related-sessions") {
      writeRelatedSessions(request, response);
    } else {
      writeApiResult(response, STATIC_READS[pathname] ?? []);
    }
  };

  const route = (request: IncomingMessage, response: ServerResponse) => {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (!isRecognizedPath(pathname)) {
      return false;
    }
    if (
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      unauthorized++;
      unauthorizedPaths.push(`${request.method ?? "GET"} ${pathname}`);
      rejectUnauthorized(response);
      return true;
    }
    dispatch(request, response, pathname);
    return true;
  };
  return {
    route,
    placementRequests: () => placements,
    undoRequests: () => undos,
    treeReads: () => treeReads,
    boardReads: () => boardReads,
    unauthorizedCount: () => unauthorized,
    unauthorizedRoutes: () => unauthorizedPaths,
  };
}
