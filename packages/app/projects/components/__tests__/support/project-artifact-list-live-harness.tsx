import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { IssueStatus } from "@repo/api/src/types/document";
import { ProjectStatus } from "@repo/api/src/types/project";
import type { ProjectTreeDetailsResponse } from "@repo/api/src/types/project-tree";
import type { User } from "@repo/api/src/types/user";
import { ProjectNavOriginProvider } from "@repo/app/projects/hooks/use-project-nav-origin";
import {
  createMemoryNavigation,
  type MemoryNavigation,
} from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ComponentProps } from "react";
import { type Mock, vi } from "vitest";
import type { ArtifactListRememberedViewOptions } from "../../../../shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import type { GenericArtifactListView } from "../../../../shared/components/generic-artifact-surface/preview/components/artifact-shells";
import { FeatureFlagAdapterProvider } from "../../../../shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../../../shared/feature-flags/static-feature-flag-adapter";
import { ownRecordKey } from "../../../../shared/remembered-view/remembered-view-record-key";
import { projectArtifactRememberedView } from "../../../lib/project-artifact-remembered-view";
import { ProjectArtifactList } from "../../project-artifact-list";

export type ListViewProps = ComponentProps<typeof GenericArtifactListView>;

type ProjectArtifactListMocks = {
  applyTag: Mock;
  capability: Mock;
  costs: Mock;
  create: Mock;
  currentUser: { id: string; firstName: string; lastName: string } | undefined;
  deleteDocuments: Mock;
  customFields: {
    columns: readonly never[];
    renderCell: () => undefined;
    renderDialog: () => null;
  };
  favoriteArtifactIds: string[];
  matches: Mock;
  mergeDocuments: Mock;
  metadataRead: Mock;
  metadata: {
    peopleByArtifactId: Map<string, never>;
    peopleReads: {
      branches: { isLoading: boolean };
      deployments: { isLoading: boolean };
      documents: { isLoading: boolean };
      sessions: { isLoading: boolean };
    };
    relatedSessions: {
      data: { results: Record<string, never> };
      isLoading: boolean;
    };
  };
  placement: Mock;
  portableBoard: Mock;
  realView: boolean;
  removeTag: Mock;
  rosterUniverses: ArtifactListRememberedViewOptions["universes"];
  organizationUsers: Pick<
    User,
    "avatarUrl" | "email" | "firstName" | "id" | "lastName"
  >[];
  update: Mock;
  updateAsync: Mock;
  viewStateKey: string | null;
  view: Mock<(props: ListViewProps) => void>;
};

const mocks: ProjectArtifactListMocks = vi.hoisted(() => ({
  favoriteArtifactIds: [],
  metadataRead: vi.fn(),
  capability: vi.fn(),
  placement: vi.fn(),
  applyTag: vi.fn(),
  removeTag: vi.fn(),
  rosterUniverses: undefined,
  organizationUsers: [],
  update: vi.fn(),
  updateAsync: vi.fn(() => Promise.resolve()),
  viewStateKey: null,
  create: vi.fn(),
  currentUser: undefined,
  deleteDocuments: vi.fn(),
  costs: vi.fn(),
  matches: vi.fn(),
  mergeDocuments: vi.fn(),
  view: vi.fn<(props: ListViewProps) => void>(),
  portableBoard: vi.fn(),
  realView: false,
  customFields: {
    columns: [],
    renderCell: () => undefined,
    renderDialog: () => null,
  },
  metadata: {
    peopleByArtifactId: new Map<string, never>(),
    peopleReads: {
      branches: { isLoading: false },
      deployments: { isLoading: false },
      documents: { isLoading: false },
      sessions: { isLoading: false },
    },
    relatedSessions: { data: { results: {} }, isLoading: false },
  },
}));

export function projectArtifactListMocks(): typeof mocks {
  return mocks;
}

vi.mock(
  "../../../../artifacts/hooks/use-artifact-list-roster-universes",
  () => ({
    useArtifactListRosterUniverses: () => mocks.rosterUniverses,
  })
);
vi.mock("../../../hooks/use-artifact-placement", () => ({
  useArtifactPlacement: () => ({ mutateAsync: mocks.placement }),
  useArtifactPlacementCapability: (projectId: string) =>
    mocks.capability(projectId),
}));
vi.mock("../../../../tags/hooks/use-tags", () => ({
  useApplyTag: () => ({ mutateAsync: mocks.applyTag }),
  useRemoveTag: () => ({ mutateAsync: mocks.removeTag }),
}));
vi.mock(
  "../../../../shared/components/generic-artifact-surface/preview/components/artifact-shells",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../../shared/components/generic-artifact-surface/preview/components/artifact-shells")
      >();
    return {
      GenericArtifactListView: (props: ListViewProps) => {
        mocks.view(props);
        return mocks.realView ? (
          <actual.GenericArtifactListView {...props} />
        ) : (
          <div data-testid="project-artifact-list" />
        );
      },
    };
  }
);
vi.mock("../../project-artifact-list-board", () => ({
  ProjectArtifactListBoard: (props: unknown) => {
    mocks.portableBoard(props);
    return <div data-testid="project-artifact-board" />;
  },
}));
vi.mock("../../../../documents/hooks/use-documents", () => ({
  useBatchUpdatePriority: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useBatchDeleteDocuments: () => ({
    isPending: false,
    mutateAsync: mocks.deleteDocuments,
  }),
  useCreateDocument: () => ({ mutateAsync: mocks.create }),
  useMergeDocuments: () => ({
    isPending: false,
    mutateAsync: mocks.mergeDocuments,
  }),
  useUpdateDocument: () => ({
    mutate: mocks.update,
    mutateAsync: mocks.updateAsync,
  }),
}));
vi.mock("../../../../documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({
    data: mocks.favoriteArtifactIds.map((id) => ({ id })),
  }),
  useToggleFavoriteArtifact: () => ({ mutate: vi.fn() }),
}));
vi.mock("../../../../documents/components/favorite-button", () => ({
  FavoriteButton: () => null,
}));
vi.mock("../../../../users/hooks/use-users", () => ({
  useCurrentUser: () => ({ data: mocks.currentUser }),
  useOrganizationUsers: () => ({
    data: mocks.organizationUsers,
    isLoading: false,
  }),
}));
vi.mock("../../../../teams/hooks/use-team-members", () => ({
  useTeamMembers: () => ({ members: [] }),
}));
vi.mock("../../../hooks/use-projects", () => ({
  useProjectsByTeam: () => ({ data: [] }),
}));
vi.mock("../../../hooks/use-project-artifact-view-state-key", () => ({
  useProjectArtifactViewStateKey: () => mocks.viewStateKey,
}));
vi.mock(
  "../../../../documents/components/documents-prototype-custom-fields",
  () => ({
    documentCustomFieldCreationValues: () => ({}),
    useDocumentsPrototypeCustomFields: () => mocks.customFields,
  })
);
vi.mock("../../../../documents/hooks/use-related-sessions", () => ({
  useRelatedSessionsMatches: mocks.matches,
  useRelatedSessionsSearch: () => ({ data: undefined }),
}));
vi.mock("../../../../documents/hooks/use-documents-costs", () => ({
  useDocumentsCosts: mocks.costs,
}));
vi.mock("../../../../documents/hooks/use-documents-summary", () => ({
  useDocumentsSummary: () => ({
    data: undefined,
    isError: false,
    isLoading: false,
  }),
}));
vi.mock("../../../hooks/use-project-artifact-list-metadata", () => ({
  useProjectArtifactListMetadata: (input: unknown) => {
    mocks.metadataRead(input);
    return mocks.metadata;
  },
}));

export const projectId = "11111111-1111-4111-8111-111111111111";
export const firstId = "22222222-2222-4222-8222-222222222222";
export const secondId = "33333333-3333-4333-8333-333333333333";
const now = new Date("2026-10-19T12:00:00Z");
export const project = {
  id: projectId,
  organizationId: "44444444-4444-4444-8444-444444444444",
  name: "Manual artifact ordering",
  description: null,
  priority: null,
  status: ProjectStatus.InProgress,
  assigneeId: null,
  createdById: "55555555-5555-4555-8555-555555555555",
  slug: "PRO-725",
  targetDate: null,
  codebaseSummary: null,
  lastIndexedAt: null,
  settings: {},
  sortOrder: null,
  createdAt: now,
  updatedAt: now,
  completionPercentage: 0,
  teams: [],
};

export const artifact = (id: string, name: string) => ({
  id,
  organizationId: project.organizationId,
  projectId,
  type: ArtifactType.Document,
  subtype: ArtifactSubtype.Feature,
  name,
  slug: name,
  status: IssueStatus.Todo,
  priority: null,
  assigneeId: null,
  assignee: null,
  dueDate: null,
  externalUrl: null,
  sortOrder: 0,
  createdById: project.createdById,
  createdAt: now,
  updatedAt: now,
});

export const childArtifact = (
  id: string,
  name: string,
  parentId: string,
  depth: number
) => ({ ...artifact(id, name), parentId, linkType: LinkType.Produces, depth });

export const tree: ProjectTreeDetailsResponse = {
  nodes: [
    { root: artifact(firstId, "First"), children: [] },
    { root: artifact(secondId, "Second"), children: [] },
  ],
  externalParents: [],
  projectVersion: "version-from-rendered-tree",
  hierarchyRevision: "hierarchy-from-rendered-tree",
};

export const OWNER_ID = "019ef509-5774-7618-922c-753000d5f079";
export const OWNER_CHIP = "Owner: Cosimo Corrigan";

export const ownedTree: ProjectTreeDetailsResponse = {
  ...tree,
  nodes: [
    {
      root: {
        ...artifact(firstId, "Owned issue"),
        assigneeId: OWNER_ID,
        assignee: {
          avatarUrl: null,
          email: "cosimo@example.com",
          firstName: "Cosimo",
          id: OWNER_ID,
          lastName: "Corrigan",
        },
      },
      children: [],
    },
    {
      root: {
        ...artifact(secondId, "Unowned PRD"),
        subtype: ArtifactSubtype.Prd,
      },
      children: [],
    },
  ],
};

export function mountProjectArtifactList(
  query = "group=none",
  source: ProjectTreeDetailsResponse = tree,
  category: ComponentProps<typeof ProjectArtifactList>["category"] = "all",
  createNavigation: (initialPath: string) => MemoryNavigation = (initialPath) =>
    createMemoryNavigation({ initialPath, orgSlug: "org" }),
  enabledFlags: readonly string[] = [],
  read: Partial<
    Pick<
      ComponentProps<typeof ProjectArtifactList>,
      "failed" | "onRetry" | "rootContinuation"
    >
  > = {}
) {
  const navigation = createNavigation(
    `/teams/team/projects/${projectId}?${query}`
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  const ui = (currentCategory: typeof category) => (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags })}
    >
      <QueryClientProvider client={queryClient}>
        <NavigationProvider adapter={navigation.adapter}>
          <ProjectNavOriginProvider projectId={projectId} teamId="team">
            <ProjectArtifactList
              category={currentCategory}
              failed={read.failed ?? false}
              loading={false}
              onRefresh={async () => tree}
              onRequestCreate={() => undefined}
              onRetry={read.onRetry ?? (() => undefined)}
              project={project}
              rootContinuation={read.rootContinuation}
              teamId="team"
              tree={source}
            />
          </ProjectNavOriginProvider>
        </NavigationProvider>
      </QueryClientProvider>
    </FeatureFlagAdapterProvider>
  );
  const mounted = render(ui(category));
  return Object.assign(navigation, {
    rerender: (nextCategory: typeof category = category) =>
      mounted.rerender(ui(nextCategory)),
    unmount: mounted.unmount,
  });
}

export function currentProjectArtifactListView(): ListViewProps {
  const view = mocks.view.mock.lastCall?.[0];
  if (!view) {
    throw new Error("Expected the project artifact list view");
  }
  return view;
}

export function resetProjectArtifactListMocks() {
  vi.clearAllMocks();
  mocks.favoriteArtifactIds = [];
  mocks.currentUser = undefined;
  mocks.capability.mockReturnValue(true);
  mocks.realView = false;
  mocks.rosterUniverses = undefined;
  mocks.organizationUsers = [];
  mocks.viewStateKey = null;
  mocks.placement.mockResolvedValue({ placed: true });
  mocks.applyTag.mockResolvedValue({ applied: true });
  mocks.deleteDocuments.mockImplementation((ids: string[]) =>
    Promise.resolve({ deletedIds: ids, failedIds: [] })
  );
  mocks.mergeDocuments.mockResolvedValue({});
  mocks.removeTag.mockResolvedValue({ removed: true });
  mocks.matches.mockReturnValue({
    data: { matchingArtifactIds: [secondId] },
    isFetching: false,
    isError: false,
  });
  mocks.costs.mockReturnValue({
    data: { totalEstimatedCost: 0, medianEstimatedCost: null },
    isLoading: false,
    isError: false,
  });
}

export function showCompletedProjectArtifacts(
  viewStateKey = "test:project-artifacts"
) {
  mocks.viewStateKey = viewStateKey;
  const remembered = projectArtifactRememberedView("team", projectId);
  globalThis.localStorage.setItem(
    ownRecordKey(`${remembered.declaration.keyPrefix}${remembered.key}`),
    JSON.stringify({ hideCompleted: false })
  );
}
