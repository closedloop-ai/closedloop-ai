import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { DirectCollaboratorSource } from "@repo/api/src/types/artifact-collaborators";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  BranchIdentityAvailability,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import { Priority } from "@repo/api/src/types/common";
import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import { LIST_PAGE_EMPTY_GROUP_KEY } from "@repo/api/src/types/list-page-contract";
import {
  ProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import {
  PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
} from "@repo/api/src/types/project-artifact-board-move";
import {
  ProjectArtifactBoardGroup,
  type ProjectArtifactBoardPageResponse,
} from "@repo/api/src/types/project-artifact-board-page";
import type {
  DetailedArtifact,
  ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import { TreeTruncationReason } from "@repo/api/src/types/project-tree";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useState } from "react";
import {
  DOCUMENT_STATUS_LABELS,
  ISSUE_STATUS_LABELS,
} from "../../shared/lib/artifact-status-labels";
import {
  orgScopedViewStateKey,
  userScopedViewStateKey,
} from "../../shared/lib/org-scoped-view-state-key";
import { ownRecordKey } from "../../shared/remembered-view/remembered-view-record-key";
import type { FixtureRoute } from "../../shared/storybook/fixture-fetch";
import { projectTreeKeys } from "../hooks/project-tree-keys";
import { projectArtifactRememberedView } from "../lib/project-artifact-remembered-view";
export const projectStoryNow = new Date("2026-10-19T12:00:00Z");
export const projectStoryProject: ProjectWithDetails = {
  id: "11111111-1111-4111-8111-111111111111",
  organizationId: "org-test",
  name: "Sprint",
  description: null,
  priority: null,
  status: ProjectStatus.InProgress,
  assigneeId: null,
  createdById: "user-test",
  slug: "PRO-1",
  targetDate: null,
  codebaseSummary: null,
  lastIndexedAt: null,
  settings: {},
  sortOrder: null,
  createdAt: projectStoryNow,
  updatedAt: projectStoryNow,
  completionPercentage: 67,
  teams: [],
};
export const projectStoryArtifact: DetailedArtifact = {
  id: "22222222-2222-4222-8222-222222222222",
  organizationId: projectStoryProject.organizationId,
  projectId: projectStoryProject.id,
  type: ArtifactType.Document,
  subtype: ArtifactSubtype.Prd,
  name: "Delivery plan",
  slug: "PRD-1",
  status: DocumentStatus.Draft,
  priority: null,
  assigneeId: null,
  assignee: null,
  dueDate: null,
  externalUrl: null,
  sortOrder: null,
  createdById: "user-test",
  createdAt: projectStoryNow,
  updatedAt: projectStoryNow,
};

export const PROJECT_STORY_TEAM_ID = "team-story";
export const PROJECT_STORY_TEAM_NAME = "Story team";

export function clearProjectStoryView(
  projectId: string,
  organizationId: string
) {
  const namespace = `table:view:project-artifacts-portable:${PROJECT_STORY_TEAM_ID}:${projectId}::id:user_test:${organizationId}`;
  globalThis.localStorage.removeItem(`${namespace}:expansion`);
  for (const key of projectStoryRecordKeys(projectId, organizationId)) {
    globalThis.localStorage.removeItem(key);
  }
}

function readStoryArtifactIds(body: unknown): string[] {
  if (
    body &&
    typeof body === "object" &&
    "artifactIds" in body &&
    Array.isArray(body.artifactIds)
  ) {
    return body.artifactIds.filter(
      (id): id is string => typeof id === "string"
    );
  }
  return [];
}

export function projectStoryReadRoutes(options: {
  people?: () => readonly unknown[];
  projectId: () => string;
  projectVersion: () => string | undefined;
}): FixtureRoute[] {
  return [
    { method: "GET", path: "/me", respond: () => null },
    { method: "GET", path: "/teams/*", respond: () => [] },
    {
      method: "GET",
      path: "/projects",
      respond: () => [{ ...projectStoryProject, id: options.projectId() }],
    },
    {
      method: "GET",
      path: "/artifacts/collaborators",
      respond: ({ searchParams }) => ({
        results: searchParams.getAll("artifactIds").map((artifactId) => ({
          artifactId,
          artifactType: searchParams.get("artifactType"),
          commentCount: 0,
          collaborators: {
            availability: BranchIdentityAvailability.Complete,
            people: options.people?.() ?? [],
            sources: {
              [DirectCollaboratorSource.Creator]:
                BranchIdentityAvailability.Complete,
              [DirectCollaboratorSource.Interactions]:
                BranchIdentityAvailability.Complete,
              [DirectCollaboratorSource.Comments]:
                BranchIdentityAvailability.Complete,
            },
          },
        })),
      }),
    },
    {
      method: "POST",
      path: "/artifacts/related-sessions",
      respond: ({ body }) => ({
        results: Object.fromEntries(
          readStoryArtifactIds(body).map((id) => [id, { items: [], total: 0 }])
        ),
      }),
    },
    {
      method: "GET",
      path: `/projects/${projectStoryProject.id}/artifacts/placement`,
      respond: () => ({
        projectId: options.projectId(),
        projectVersion: options.projectVersion(),
        canPlaceArtifacts: true,
      }),
    },
  ];
}

export function useProjectStoryRoute(input: {
  projectId: string;
  query: string;
  tree: ProjectTreeDetailsResponse;
}): boolean {
  const { projectId, query, tree } = input;
  const navigation = useNavigation();
  const queryClient = useQueryClient();
  const [navigated, setNavigated] = useState(false);
  useLayoutEffect(() => {
    queryClient.setQueryData(projectTreeKeys.detail(projectId), tree);
  }, [projectId, queryClient, tree]);
  useLayoutEffect(() => {
    navigation.replace(
      `/teams/${PROJECT_STORY_TEAM_ID}/projects/${projectId}?${query}`
    );
    setNavigated(true);
  }, [navigation, projectId, query]);
  return navigated;
}

const boardOrganizationId = "00000000-0000-4000-8000-000000000001";
const boardUserId = "00000000-0000-4000-8000-000000000002";
const boardStatusLabels: Record<string, string> = {
  ...DOCUMENT_STATUS_LABELS,
  ...ISSUE_STATUS_LABELS,
};

export function projectStoryBoardPage(
  tree: ProjectTreeDetailsResponse,
  searchParams: URLSearchParams
): ProjectArtifactBoardPageResponse {
  const cards = tree.nodes.map(({ root, children }) => ({
    artifact: {
      ...root,
      organizationId: boardOrganizationId,
      createdById: boardUserId,
    },
    descendantCount: children.length,
  }));
  const groupBy = searchParams.get("groupFieldId")
    ? CUSTOM_FIELD_GROUP
    : searchParams.get("groupBy");
  const laneIds = [
    ...new Set(
      cards.map(({ artifact: item }) => storyBoardLane(item, groupBy))
    ),
  ];
  return {
    lanes: laneIds.map((id) => {
      const laneCards = cards.filter(
        ({ artifact: item }) => storyBoardLane(item, groupBy) === id
      );
      return {
        cards: laneCards,
        complete: true,
        count: laneCards.length,
        id,
        label: boardStatusLabels[id] ?? id,
      };
    }),
    populationRevision: "a".repeat(64),
    ...(tree.projectVersion ? { projectVersion: tree.projectVersion } : {}),
    rootIds: cards.map(({ artifact: item }) => item.id),
  };
}

export function projectStoryDescendantCount(
  tree: ProjectTreeDetailsResponse,
  sourceIds: readonly string[]
) {
  return tree.nodes
    .filter(({ root }) => sourceIds.includes(root.id))
    .reduce((count, { children }) => count + children.length, 0);
}

function storyBoardLane(item: DetailedArtifact, groupBy: string | null) {
  switch (groupBy) {
    case CUSTOM_FIELD_GROUP:
      return item.id === projectStoryArtifact.id
        ? PROJECT_STORY_LANE_OPTION_ID
        : LIST_PAGE_EMPTY_GROUP_KEY;
    case ProjectArtifactBoardGroup.Status:
      return item.status;
    case ProjectArtifactBoardGroup.Priority:
      return item.priority ?? PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID;
    case ProjectArtifactBoardGroup.Assignee:
      return item.assigneeId ?? PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID;
    default:
      return ProjectArtifactBoardGroup.None;
  }
}

export function projectStoryBoardLane(
  canvasElement: HTMLElement,
  laneId: string
): HTMLElement {
  const lane = canvasElement.querySelector<HTMLElement>(
    `[data-artifact-board-lane="${laneId}"]`
  );
  if (!lane) {
    throw new Error(`Expected the ${laneId} lane`);
  }
  return lane;
}

export function seedProjectStoryPreferences(
  projectId: string,
  organizationId: string,
  preferences: "default" | "saved-columns" | "old-payload"
) {
  clearProjectStoryView(projectId, organizationId);
  const columns = STORY_STORED_COLUMNS[preferences];
  if (columns === undefined) {
    return;
  }
  for (const key of projectStoryRecordKeys(projectId, organizationId)) {
    globalThis.localStorage.setItem(key, JSON.stringify({ columns }));
  }
}

const STORY_STORED_COLUMNS: Readonly<
  Record<"default" | "saved-columns" | "old-payload", unknown>
> = {
  default: undefined,
  "old-payload": { retired: true },
  "saved-columns": ["status", "comments"],
};

function projectStoryRecordKeys(projectId: string, organizationId: string) {
  const { declaration, key } = projectArtifactRememberedView(
    PROJECT_STORY_TEAM_ID,
    projectId
  );
  const base = `${declaration.keyPrefix}${key}`;
  return [
    ownRecordKey(userScopedViewStateKey(base, STORY_USER_ID)),
    ownRecordKey(
      orgScopedViewStateKey(base, STORY_USER_ID, organizationId) ?? base
    ),
  ];
}

const STORY_USER_ID = "user_test";

export function projectStoryPeople() {
  return [
    "Ada Lovelace",
    "Grace Hopper",
    "Margaret Hamilton",
    "Alan Turing",
    "Barbara Liskov",
    "Donald Knuth",
  ].map((displayName, index) => ({
    provider: BranchPersonProvider.ClosedLoop,
    id: `person-${index}`,
    displayName,
  }));
}

const CUSTOM_FIELD_GROUP = "custom-field";
export const PROJECT_STORY_LANE_FIELD_ID =
  "77777777-7777-4777-8777-777777777777";
const PROJECT_STORY_LANE_OPTION_ID = "88888888-8888-4888-8888-888888888888";

const projectStoryLaneField: CustomFieldWithOptions = {
  id: PROJECT_STORY_LANE_FIELD_ID,
  organizationId: boardOrganizationId,
  name: "Lane",
  description: null,
  fieldType: CustomFieldType.Enum,
  createdById: null,
  createdAt: projectStoryNow,
  updatedAt: projectStoryNow,
  precision: null,
  numberFormat: null,
  currencyCode: null,
  customLabel: null,
  customLabelPosition: null,
  isGlobalToOrg: true,
  entityTypes: [CustomFieldEntityType.Document],
  referenceTargetSources: [],
  showInTable: true,
  isSearchable: true,
  isSortable: true,
  enumOptions: [
    {
      id: PROJECT_STORY_LANE_OPTION_ID,
      customFieldId: PROJECT_STORY_LANE_FIELD_ID,
      name: "Alpha",
      color: "gray",
      enabled: true,
      sortOrder: 0,
    },
  ],
};

export const projectStoryCustomFieldsRoute: FixtureRoute = {
  method: "GET",
  path: "/custom-fields",
  respond: () => [projectStoryLaneField],
};

export type ProjectStoryMutationState =
  | "success"
  | "pending"
  | "failure"
  | "conflict";

export function projectStoryWriteStatus(state: ProjectStoryMutationState) {
  if (state === "failure") {
    return 503;
  }
  if (state === "conflict") {
    return 409;
  }
  return 200;
}
export async function projectStoryAwaitWrite(state: ProjectStoryMutationState) {
  if (state === "pending") {
    await new Promise(() => undefined);
  }
}

export type ProjectStoryState =
  | "populated"
  | "loading"
  | "empty"
  | "error"
  | "truncated"
  | "external-parent"
  | "source-managed"
  | "in-progress-descendant";

export const projectStoryChild = {
  ...projectStoryArtifact,
  id: "33333333-3333-4333-8333-333333333333",
  name: "Implement project surface",
  slug: "ISS-1",
  subtype: ArtifactSubtype.Feature,
  status: IssueStatus.Todo,
  parentId: projectStoryArtifact.id,
  depth: 1,
  linkType: LinkType.Produces,
};
const projectStoryGrandchild = {
  ...projectStoryChild,
  id: "44444444-4444-4444-8444-444444444444",
  name: "Persist hierarchy changes",
  slug: "ISS-2",
  parentId: projectStoryChild.id,
  depth: 2,
};
export const projectStoryLeaf = {
  ...projectStoryChild,
  id: "55555555-5555-4555-8555-555555555555",
  name: "Verify both shells",
  slug: "ISS-3",
  parentId: projectStoryGrandchild.id,
  depth: 3,
};
export const PROJECT_STORY_OWNER_ID = "99999999-9999-4999-8999-999999999999";
export const projectStoryIndependent = {
  ...projectStoryChild,
  id: "66666666-6666-4666-8666-666666666666",
  name: "Independent issue",
  slug: "ISS-4",
  priority: Priority.High,
  assigneeId: PROJECT_STORY_OWNER_ID,
  assignee: {
    id: PROJECT_STORY_OWNER_ID,
    email: "grace@example.com",
    firstName: "Grace",
    lastName: "Hopper",
    avatarUrl: null,
  },
  parentId: null,
  depth: 0,
};
export const projectStoryBaseTree: ProjectTreeDetailsResponse = {
  nodes: [
    {
      root: projectStoryArtifact,
      children: [projectStoryChild, projectStoryGrandchild, projectStoryLeaf],
    },
    { root: projectStoryIndependent, children: [] },
  ],
  externalParents: [],
  projectVersion: "revision-1",
};

export function projectStoryTree(
  state: ProjectStoryState
): ProjectTreeDetailsResponse {
  if (state === "empty" || state === "error") {
    return { ...projectStoryBaseTree, nodes: [] };
  }
  if (state === "source-managed") {
    return {
      ...projectStoryBaseTree,
      nodes: [
        {
          root: {
            ...projectStoryArtifact,
            type: ArtifactType.Branch,
            subtype: null,
            status: BranchStatus.Open,
          },
          children: [],
        },
      ],
    };
  }
  if (state === "external-parent") {
    return {
      ...projectStoryBaseTree,
      externalParents: [
        {
          childId: projectStoryArtifact.id,
          parent: {
            ...projectStoryArtifact,
            id: "99999999-9999-4999-8999-999999999999",
            name: "External parent",
            slug: "PRD-2",
          },
          linkType: LinkType.Produces,
        },
      ],
    };
  }
  if (state === "in-progress-descendant") {
    return {
      ...projectStoryBaseTree,
      nodes: [
        {
          root: projectStoryArtifact,
          children: [
            projectStoryChild,
            projectStoryGrandchild,
            { ...projectStoryLeaf, status: IssueStatus.InProgress },
          ],
        },
        { root: projectStoryIndependent, children: [] },
      ],
    };
  }
  if (state === "truncated") {
    return {
      ...projectStoryBaseTree,
      truncation: {
        anchorsIncluded: 2,
        anchorsMatchedAtLeast: 3,
        reasons: [TreeTruncationReason.AnchorCap],
      },
    };
  }
  return projectStoryBaseTree;
}

export function createProjectStoryWorld() {
  let tree = projectStoryBaseTree;
  let previous = projectStoryBaseTree;
  let revision = 1;
  let projectId = projectStoryProject.id;
  let peopleOverflow = false;
  let placementRequestCount = 0;
  const listeners = new Set<() => void>();
  const updateTree = (
    updater: (current: ProjectTreeDetailsResponse) => ProjectTreeDetailsResponse
  ) => {
    tree = updater(tree);
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    reset(
      next: ProjectTreeDetailsResponse,
      options: { projectId: string; peopleOverflow: boolean }
    ) {
      tree = next;
      previous = projectStoryBaseTree;
      revision = 1;
      projectId = options.projectId;
      peopleOverflow = options.peopleOverflow;
      placementRequestCount = 0;
    },
    readTree: () => tree,
    projectId: () => projectId,
    peopleOverflow: () => peopleOverflow,
    placementRequestCount: () => placementRequestCount,
    recordPlacementRequest: () => {
      placementRequestCount++;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    updateTree,
    applyPlacement(undo: boolean): number {
      revision++;
      const nextVersion = `version-${revision}`;
      updateTree((current) => {
        if (undo) {
          return {
            ...previous,
            projectVersion: nextVersion,
          };
        }
        previous = current;
        return {
          ...current,
          nodes: [...current.nodes].reverse(),
          projectVersion: nextVersion,
        };
      });
      return revision;
    },
  };
}
