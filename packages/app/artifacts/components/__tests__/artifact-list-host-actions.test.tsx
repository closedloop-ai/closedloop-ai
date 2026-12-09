// @vitest-environment jsdom

import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { Priority } from "@repo/api/src/types/common";
import {
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document";
import {
  ArtifactList,
  type ArtifactListProps,
} from "@repo/app/artifacts/components/artifact-list";
import {
  artifactListGroupFieldWritable,
  artifactListGroupPatch,
} from "@repo/app/artifacts/components/artifact-list-actions";
import { getDocumentRoute } from "@repo/app/documents/lib/document-navigation";
import {
  GenericArtifactStatus,
  genericArtifactStatusCapability,
} from "@repo/app/shared/components/generic-artifact-surface/generic-artifact-status";
import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import type {
  ArtifactListHostRendering,
  ArtifactListShellController,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import {
  ArtifactKind,
  type GenericArtifact,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { toast } from "@repo/design-system/components/ui/sonner";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
  controller: undefined as ArtifactListShellController | undefined,
  host: undefined as ArtifactListHostRendering | undefined,
  enabledFlags: new Set<string>(),
  sort: { sortBy: null as string | null, sortDir: "asc" },
  setSort: vi.fn(),
  clearSort: vi.fn(),
  navigate: vi.fn(),
  update: vi.fn(),
  updateAsync: vi.fn(
    (_input: { id: string }): Promise<void> => Promise.resolve()
  ),
  toggleFavorite: vi.fn(),
}));

vi.mock("@repo/app/artifacts/hooks/use-artifact-list-roster-universes", () => ({
  useArtifactListRosterUniverses: () => undefined,
}));
vi.mock(
  "@repo/app/shared/feature-flags/use-feature-flag-enabled",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/feature-flags/use-feature-flag-enabled")
    >()),
    useFeatureFlagEnabled: (key: string) => captured.enabledFlags.has(key),
    useFeatureFlagEnabledOptional: (key: string) =>
      captured.enabledFlags.has(key),
  })
);
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@repo/app/documents/hooks/use-artifact-favorites", () => ({
  useFavoriteArtifacts: () => ({
    data: [],
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useIsFavoriteArtifact: () => false,
  useToggleFavoriteArtifact: () => ({ mutate: captured.toggleFavorite }),
}));
vi.mock("@repo/app/users/hooks/use-users", () => ({
  useCurrentUser: () => ({
    data: { id: "user-1", firstName: "Ada", lastName: "Lovelace" },
    isPending: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useBatchUpdateStatus: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useDocuments: () => ({
    data: [],
    isLoading: false,
    isFetching: false,
    isError: false,
    refetch: vi.fn(),
  }),
  useUpdateDocument: () => ({
    mutate: captured.update,
    mutateAsync: captured.updateAsync,
  }),
}));
vi.mock("@repo/app/documents/hooks/use-related-sessions", () => ({
  useRelatedSessionsPage: () => ({ data: undefined, isLoading: false }),
}));
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: () => null,
}));
vi.mock(
  "@repo/app/documents/components/documents-prototype-custom-fields",
  () => ({
    useDocumentsPrototypeCustomFields: () => ({
      columns: [],
      fields: [],
      renderCell: () => undefined,
      renderDialog: () => null,
    }),
    documentCustomFieldCreationValues: () => ({}),
  })
);
vi.mock("@repo/app/shared/hooks/use-sort-params", () => ({
  useSortParams: (config: { mirrorUrl?: boolean }) =>
    config.mirrorUrl
      ? {
          ...captured.sort,
          setSort: captured.setSort,
          clearSort: captured.clearSort,
        }
      : { sortBy: null, sortDir: "asc", setSort: vi.fn(), clearSort: vi.fn() },
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: captured.navigate, replace: vi.fn() }),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/org${path}`,
}));
vi.mock(
  "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-shells")
    >()),
    GenericArtifactListView: (props: {
      controller: ArtifactListShellController;
      host: ArtifactListHostRendering;
    }) => {
      captured.controller = props.controller;
      captured.host = props.host;
      return <div data-testid="results-state">{props.host.resultsState}</div>;
    },
  })
);

const ISSUE = "issue-1";

function issue(overrides: Partial<DocumentWithProject> = {}) {
  return createMockDocument({
    id: ISSUE,
    type: DocumentType.Feature,
    status: IssueStatus.Backlog,
    ...overrides,
  });
}

function mount(overrides: Partial<ArtifactListProps> = {}) {
  const navigation = createMemoryNavigation({
    initialPath: "/org/artifacts",
    orgSlug: "org",
  });
  return render(
    <NavigationProvider adapter={navigation.adapter}>
      <ArtifactList
        artifactKind={ArtifactKind.Issue}
        documents={[issue()]}
        editHandlers={{}}
        isError={false}
        isFetching={false}
        isLoading={false}
        refetch={vi.fn()}
        searchParams={{}}
        setScrollContainer={vi.fn()}
        sortPersistenceKey={null}
        storageKey={null}
        {...overrides}
      />
    </NavigationProvider>,
    { wrapper: AppCoreStoryProviders }
  );
}

function controller(): ArtifactListShellController {
  if (!captured.controller) {
    throw new Error("Expected the list controller");
  }
  return captured.controller;
}

function host(): ArtifactListHostRendering {
  if (!captured.host) {
    throw new Error("Expected the list host");
  }
  return captured.host;
}

function row(id: string = ISSUE): GenericArtifact {
  const found = controller().artifacts.find((item) => item.id === id);
  if (!found) {
    throw new Error(`Expected row ${id}`);
  }
  return found;
}

beforeEach(() => {
  vi.clearAllMocks();
  captured.controller = undefined;
  captured.host = undefined;
  captured.enabledFlags = new Set();
  captured.sort = { sortBy: null, sortDir: "asc" };
});

describe("artifactListGroupPatch", () => {
  const handlers = {
    onUpdatePriority: vi.fn(),
    onUpdateAssignee: vi.fn(),
    onUpdateStatus: vi.fn(),
    teamMembers: [{ id: "u1", name: "Ada" }],
  };

  it("returns null without a document or a handler for the field", () => {
    expect(
      artifactListGroupPatch(undefined, "priority", Priority.High, handlers)
    ).toBeNull();
    expect(
      artifactListGroupPatch(issue(), "priority", Priority.High, {})
    ).toBeNull();
    expect(artifactListGroupPatch(issue(), "tags", "x", handlers)).toBeNull();
  });

  it("maps priority lanes, including the no-value lane and an unknown priority", () => {
    expect(
      artifactListGroupPatch(
        issue(),
        "priority",
        ARTIFACT_GROUP_NO_VALUE,
        handlers
      )
    ).toEqual({ priority: null });
    expect(
      artifactListGroupPatch(issue(), "priority", Priority.High, handlers)
    ).toEqual({ priority: Priority.High });
    expect(
      artifactListGroupPatch(issue(), "priority", "bogus", handlers)
    ).toBeNull();
  });

  it("maps a band the row already sits in to the empty patch, for priority and owner", () => {
    expect(
      artifactListGroupPatch(
        issue({ priority: Priority.Low }),
        "priority",
        Priority.Low,
        handlers
      )
    ).toEqual({});
    expect(
      artifactListGroupPatch(
        issue({ priority: null }),
        "priority",
        ARTIFACT_GROUP_NO_VALUE,
        handlers
      )
    ).toEqual({});
    expect(
      artifactListGroupPatch(
        issue({ assigneeId: "u1" }),
        "owner",
        "u1",
        handlers
      )
    ).toEqual({});
    expect(
      artifactListGroupPatch(
        issue({ assigneeId: null }),
        "owner",
        ARTIFACT_GROUP_NO_VALUE,
        handlers
      )
    ).toEqual({});
  });

  it("maps owner lanes only to known team members", () => {
    expect(
      artifactListGroupPatch(
        issue({ assigneeId: "u1" }),
        "owner",
        ARTIFACT_GROUP_NO_VALUE,
        handlers
      )
    ).toEqual({ assigneeId: null });
    expect(artifactListGroupPatch(issue(), "owner", "u1", handlers)).toEqual({
      assigneeId: "u1",
    });
    expect(
      artifactListGroupPatch(issue(), "owner", "stranger", handlers)
    ).toBeNull();
  });

  it("maps a status root to an allowed raw status, and the current root to no change", () => {
    expect(
      artifactListGroupPatch(
        issue(),
        "status",
        ARTIFACT_STATUS_ROOT.Done,
        handlers
      )
    ).toEqual({ status: IssueStatus.Done });
    expect(
      artifactListGroupPatch(
        issue(),
        "status",
        ARTIFACT_STATUS_ROOT.Todo,
        handlers
      )
    ).toEqual({});
    expect(
      artifactListGroupPatch(issue(), "status", "nowhere", handlers)
    ).toBeNull();
  });
});

describe("ArtifactList host actions", () => {
  it("ISS-13634 gives Documents a wider default while Issues keep the shared width; ISS-14032 AC-1 both titles take the free width", () => {
    const documents = mount({
      artifactKind: ArtifactKind.Document,
      documents: [createMockDocument()],
    });
    expect(controller().artifactColumnWidth).toBe(512);
    expect(controller().columnLayout.gridTemplateColumns).toContain(
      "minmax(512px, 1fr)"
    );
    documents.unmount();

    mount();
    expect(controller().artifactColumnWidth).toBe(280);
    expect(controller().columnLayout.gridTemplateColumns).toContain(
      "minmax(280px, 1fr)"
    );
  });

  // ISS-14032 AC-1 (Daveth Oakhurst's ticket; team-lead ruling 2026-11-26, the
  // Documents precedent for Issues). jsdom has no layout, so the case pins the
  // class contract that sets where a wide row's title ellipsizes; it does not
  // depend on grouping or on the window width above the narrow list.
  it("ISS-13634 and ISS-14032 AC-1 reserve the same smaller trailing title space for Documents and Issues rows", () => {
    const documentsMount = mount({
      artifactKind: ArtifactKind.Document,
      documents: [createMockDocument({ id: ISSUE, type: DocumentType.Doc })],
    });
    const documentLead = render(
      <div>{host().renderLead?.(row(), { isNarrowList: false })}</div>,
      { wrapper: AppCoreStoryProviders }
    );
    expect(screen.getByRole("link")).toHaveClass("max-w-[calc(100%-3rem)]");
    expect(document.querySelector("[data-row-selection-surface]")).toHaveClass(
      "min-w-4"
    );
    documentLead.unmount();
    documentsMount.unmount();

    const issuesMount = mount();
    const issueLead = render(
      <div>{host().renderLead?.(row(), { isNarrowList: false })}</div>,
      { wrapper: AppCoreStoryProviders }
    );
    expect(screen.getByRole("link")).toHaveClass("max-w-[calc(100%-3rem)]");
    expect(document.querySelector("[data-row-selection-surface]")).toHaveClass(
      "min-w-4"
    );
    issueLead.unmount();
    issuesMount.unmount();
  });

  it("ISS-13634 keeps a saved Documents width across a production-key remount", () => {
    const storageKey = "iss13634-documents-width";
    const otherStorageKey = "iss13634-other-documents-width";
    const documents = [createMockDocument()];
    const props = {
      artifactKind: ArtifactKind.Document,
      documents,
      storageKey,
    };
    try {
      const first = mount(props);
      expect(controller().artifactColumnWidth).toBe(512);
      act(() => controller().setArtifactColumnWidth(333));
      expect(controller().artifactColumnWidth).toBe(333);
      expect(controller().columnLayout.gridTemplateColumns).toContain("333px");
      expect(controller().columnLayout.gridTemplateColumns).not.toContain(
        "minmax(333px, 1fr)"
      );
      first.unmount();

      const restored = mount(props);
      expect(controller().artifactColumnWidth).toBe(333);
      restored.unmount();

      mount({ ...props, storageKey: otherStorageKey });
      expect(controller().artifactColumnWidth).toBe(512);
    } finally {
      globalThis.localStorage.removeItem(
        `${storageKey}:prototype:leading-width`
      );
      globalThis.localStorage.removeItem(
        `${otherStorageKey}:prototype:leading-width`
      );
    }
  });

  it("navigates in the app to the row's org-scoped document route", () => {
    mount({ documents: [issue({ slug: "ISS-1" })] });
    const route = `/org${getDocumentRoute({ slug: "ISS-1", type: DocumentType.Feature })}`;
    expect(controller().onOpenArtifactHref?.(row())).toBe(route);
    act(() => controller().onOpenArtifact(row()));
    expect(captured.navigate).toHaveBeenCalledWith(route);
  });

  it("has no href and does not navigate for an unknown artifact", () => {
    mount();
    const ghost = { ...row(), id: "ghost" };
    expect(controller().onOpenArtifactHref?.(ghost)).toBeUndefined();
    act(() => controller().onOpenArtifact(ghost));
    expect(captured.navigate).not.toHaveBeenCalled();
  });

  it("writes the allowed raw status for a root, and skips unknown rows", () => {
    const onUpdateStatus = vi.fn();
    mount({ editHandlers: { onUpdateStatus } });
    act(() =>
      controller().changeArtifactStatus("ghost", GenericArtifactStatus.Done)
    );
    expect(onUpdateStatus).not.toHaveBeenCalled();
    act(() =>
      controller().changeArtifactStatus(ISSUE, GenericArtifactStatus.Done)
    );
    expect(onUpdateStatus).toHaveBeenCalledWith(
      ISSUE,
      IssueStatus.Done,
      ArtifactStatusEditSurface.InlineCell
    );
  });

  it("routes a patch's title and status through rename and status writes", () => {
    const onUpdateStatus = vi.fn();
    mount({ editHandlers: { onUpdateStatus } });
    act(() =>
      controller().updateArtifact(ISSUE, {
        title: "Renamed",
        status: GenericArtifactStatus.Done,
      })
    );
    expect(captured.update).toHaveBeenCalledWith({
      id: ISSUE,
      title: "Renamed",
      surface: ArtifactStatusEditSurface.InlineCell,
    });
    expect(onUpdateStatus).toHaveBeenCalledTimes(1);
  });

  it("inverts the current favorite state on toggle", () => {
    mount();
    act(() => controller().setArtifactFavorite(ISSUE, true));
    expect(captured.toggleFavorite).toHaveBeenCalledWith({
      artifactId: ISSUE,
      isFavorite: false,
    });
  });

  it("requests creation on open and on a board-lane add", () => {
    const onRequestCreate = vi.fn();
    mount({ onRequestCreate });
    act(() => controller().setAddArtifactOpen(false));
    expect(onRequestCreate).not.toHaveBeenCalled();
    act(() => controller().setAddArtifactOpen(true));
    expect(onRequestCreate).toHaveBeenCalledTimes(1);
    act(() => host().onRequestBoardCreate?.(GenericArtifactStatus.Done));
    expect(onRequestCreate).toHaveBeenLastCalledWith(
      GenericArtifactStatus.Done
    );
  });
});

describe("ArtifactList group drop", () => {
  const handlers = {
    onUpdatePriority: vi.fn(),
    onUpdateStatus: vi.fn(),
    onUpdateAssignee: vi.fn(),
    teamMembers: [{ id: "u1", name: "Ada" }],
  };

  it("writes a primary patch with the drop surface", () => {
    mount({ editHandlers: handlers });
    act(() =>
      controller().applyGroupDrop(
        ISSUE,
        "priority",
        Priority.High,
        undefined,
        undefined,
        undefined,
        ArtifactStatusEditSurface.Board
      )
    );
    expect(captured.updateAsync).toHaveBeenCalledWith({
      id: ISSUE,
      priority: Priority.High,
      recoverableErrorOwner: expect.any(Function),
      surface: ArtifactStatusEditSurface.Board,
    });
  });

  it("merges a secondary patch, and refuses when the secondary is invalid", () => {
    mount({ editHandlers: handlers });
    act(() =>
      controller().applyGroupDrop(
        ISSUE,
        "priority",
        Priority.High,
        "owner",
        "u1"
      )
    );
    expect(captured.updateAsync).toHaveBeenCalledWith({
      id: ISSUE,
      priority: Priority.High,
      assigneeId: "u1",
      recoverableErrorOwner: expect.any(Function),
      surface: ArtifactStatusEditSurface.InlineCell,
    });
    captured.updateAsync.mockClear();
    act(() =>
      controller().applyGroupDrop(
        ISSUE,
        "priority",
        Priority.High,
        "owner",
        "stranger"
      )
    );
    expect(captured.updateAsync).not.toHaveBeenCalled();
  });

  it("sends no request for a priority drop into the row's own band", () => {
    mount({
      documents: [issue({ priority: Priority.Low })],
      editHandlers: handlers,
    });
    act(() => controller().applyGroupDrop(ISSUE, "priority", Priority.Low));
    expect(captured.updateAsync).not.toHaveBeenCalled();
    act(() => controller().applyGroupDrop(ISSUE, "priority", Priority.High));
    expect(captured.updateAsync).toHaveBeenCalledTimes(1);
  });

  it("skips writes that change nothing or have no valid primary", () => {
    mount({ editHandlers: handlers });
    act(() =>
      controller().applyGroupDrop(ISSUE, "status", ARTIFACT_STATUS_ROOT.Todo)
    );
    act(() =>
      controller().applyGroupDrop(
        ISSUE,
        "status",
        ARTIFACT_STATUS_ROOT.Todo,
        "status",
        ARTIFACT_STATUS_ROOT.Todo
      )
    );
    act(() => controller().applyGroupDrop(ISSUE, "priority", "bogus"));
    expect(captured.updateAsync).not.toHaveBeenCalled();
  });

  it("writes every selected row when the dropped row is selected, and only the dropped row when it is not", () => {
    const ids = [ISSUE, "issue-2", "issue-3"];
    mount({
      documents: ids.map((id) => issue({ id })),
      editHandlers: handlers,
    });
    act(() => controller().setSelectedArtifactIds(new Set([ISSUE, "issue-2"])));

    act(() => controller().applyGroupDrop(ISSUE, "priority", Priority.High));
    expect(
      captured.updateAsync.mock.calls.map(([input]) => input.id).sort()
    ).toEqual([ISSUE, "issue-2"]);

    captured.updateAsync.mockClear();
    act(() => controller().applyGroupDrop("issue-3", "priority", Priority.Low));
    expect(captured.updateAsync.mock.calls.map(([input]) => input.id)).toEqual([
      "issue-3",
    ]);
  });

  it("writes only the given row for a board drop, even when it is selected with others", () => {
    const ids = [ISSUE, "issue-2", "issue-3"];
    mount({
      documents: ids.map((id) => issue({ id })),
      editHandlers: handlers,
    });
    act(() => controller().setSelectedArtifactIds(new Set(ids)));

    for (const id of ids) {
      act(() =>
        controller().applyGroupDrop(
          id,
          "priority",
          Priority.High,
          undefined,
          undefined,
          undefined,
          ArtifactStatusEditSurface.Board
        )
      );
    }

    expect(
      captured.updateAsync.mock.calls.map(([input]) => input.id).sort()
    ).toEqual([...ids].sort());
  });

  it("answers the two-field drop check for the one card, not for the selection", () => {
    const unrecognized = "issue-unrecognized";
    mount({
      documents: [
        issue(),
        issue({ id: unrecognized, status: "NOT_A_STATUS" as IssueStatus }),
      ],
      editHandlers: handlers,
    });
    act(() =>
      controller().setSelectedArtifactIds(new Set([ISSUE, unrecognized]))
    );
    const target = [
      "status",
      ARTIFACT_STATUS_ROOT.Done,
      "priority",
      Priority.High,
    ] as const;

    expect(host().canGroupDrop?.(row(), ...target)).toBe(true);
    expect(host().canGroupDrop?.(row(unrecognized), ...target)).toBe(false);
  });

  it("reports one failure for a drop whose rows fail, and still writes every row", async () => {
    const ids = [ISSUE, "issue-2", "issue-3"];
    const error = vi.spyOn(toast, "error").mockReturnValue("error");
    captured.updateAsync.mockImplementation(({ id }) =>
      id === ISSUE
        ? Promise.resolve()
        : Promise.reject(new Error("TEST ONLY: write failed"))
    );
    try {
      mount({
        documents: ids.map((id) => issue({ id })),
        editHandlers: handlers,
      });
      act(() => controller().setSelectedArtifactIds(new Set(ids)));

      await act(async () => {
        controller().applyGroupDrop(ISSUE, "priority", Priority.High);
        await Promise.resolve();
      });

      await waitFor(() => expect(error).toHaveBeenCalledTimes(1));
      expect(captured.updateAsync).toHaveBeenCalledTimes(3);
    } finally {
      error.mockRestore();
      captured.updateAsync.mockImplementation(() => Promise.resolve());
    }
  });

  it("neither drags nor writes a row whose stored status is unrecognized, while a recognized row still moves", () => {
    const unrecognized = "issue-unrecognized";
    mount({
      documents: [
        issue(),
        issue({ id: unrecognized, status: "NOT_A_STATUS" as IssueStatus }),
      ],
      editHandlers: handlers,
    });

    expect(genericArtifactStatusCapability(row(unrecognized)).editable).toBe(
      false
    );
    expect(genericArtifactStatusCapability(row()).editable).toBe(true);
    expect(
      host().canGroupDrop?.(
        row(unrecognized),
        "status",
        ARTIFACT_STATUS_ROOT.Done
      )
    ).toBe(false);
    act(() =>
      controller().applyGroupDrop(
        unrecognized,
        "status",
        ARTIFACT_STATUS_ROOT.Done
      )
    );
    expect(captured.updateAsync).not.toHaveBeenCalled();

    act(() =>
      controller().applyGroupDrop(ISSUE, "status", ARTIFACT_STATUS_ROOT.Done)
    );
    expect(captured.updateAsync).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: ISSUE, status: IssueStatus.Done })
    );
  });

  it("renders the mixed-selection dialog for a drop that carries a row the band cannot take", () => {
    const unrecognized = "issue-unrecognized";
    mount({
      documents: [
        issue(),
        issue({ id: unrecognized, status: "NOT_A_STATUS" as IssueStatus }),
      ],
      editHandlers: handlers,
    });
    act(() =>
      controller().setSelectedArtifactIds(new Set([ISSUE, unrecognized]))
    );
    expect(
      host().canGroupDrop?.(row(), "status", ARTIFACT_STATUS_ROOT.Done)
    ).toBe(true);

    act(() =>
      controller().applyGroupDrop(ISSUE, "status", ARTIFACT_STATUS_ROOT.Done)
    );

    expect(screen.getByRole("dialog")).toBeVisible();
    expect(captured.updateAsync).not.toHaveBeenCalled();
  });

  it("checks a secondary target only when both field and value are given", () => {
    mount({ editHandlers: handlers });
    const canDrop = host().canGroupDrop;
    expect(canDrop?.(row(), "priority", Priority.High)).toBe(true);
    expect(canDrop?.(row(), "priority", Priority.High, "owner")).toBe(true);
    expect(
      canDrop?.(row(), "priority", Priority.High, "owner", "stranger")
    ).toBe(false);
    expect(canDrop?.(row(), "priority", "bogus")).toBe(false);
  });
});

describe("ArtifactList placement permission on load", () => {
  const FIRST_PROJECT = "11111111-1111-4111-8111-111111111111";
  const SECOND_PROJECT = "22222222-2222-4222-8222-222222222222";

  function mountWithPermission(
    canPlaceArtifacts: boolean,
    documents = [
      issue({ id: "first", projectId: FIRST_PROJECT }),
      issue({ id: "second", projectId: SECOND_PROJECT }),
      issue({ id: "no-project", projectId: null }),
    ]
  ) {
    const asked: string[] = [];
    const navigation = createMemoryNavigation({
      initialPath: "/org/artifacts",
      orgSlug: "org",
    });
    render(
      <AppCoreStoryProviders
        apiRoutes={[
          {
            method: "GET",
            path: "/projects/*",
            respond: ({ pathname }) => {
              asked.push(pathname);
              return {
                projectId: FIRST_PROJECT,
                projectVersion: "version-1",
                canPlaceArtifacts,
              };
            },
          },
        ]}
      >
        <NavigationProvider adapter={navigation.adapter}>
          <ArtifactList
            artifactKind={ArtifactKind.Issue}
            documents={documents}
            editHandlers={{}}
            isError={false}
            isFetching={false}
            isLoading={false}
            refetch={vi.fn()}
            searchParams={{}}
            setScrollContainer={vi.fn()}
            sortPersistenceKey={null}
            storageKey={null}
          />
        </NavigationProvider>
      </AppCoreStoryProviders>
    );
    return asked;
  }

  it("offers a handle on every row in a project once its one permission read says yes", async () => {
    const asked = mountWithPermission(true);

    await waitFor(() =>
      expect(host().rowPlacement?.canPlaceRow?.(row("first"))).toBe(true)
    );
    expect(host().rowPlacement?.canPlaceRow?.(row("second"))).toBe(true);
    expect(host().rowPlacement?.canPlaceRow?.(row("no-project"))).toBe(false);
    expect(asked).toEqual([`/projects/${FIRST_PROJECT}/artifacts/placement`]);
  });

  it("makes no placement request when every row carries its own answer, and follows each row's", async () => {
    const asked = mountWithPermission(false, [
      issue({ id: "first", projectId: FIRST_PROJECT, viewerCanPlace: true }),
      issue({ id: "second", projectId: SECOND_PROJECT, viewerCanPlace: false }),
    ]);

    await waitFor(() =>
      expect(host().rowPlacement?.canPlaceRow?.(row("first"))).toBe(true)
    );
    expect(host().rowPlacement?.canPlaceRow?.(row("second"))).toBe(false);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(asked).toEqual([]);
  });

  it("asks once, for the rows that carry no answer, and leaves the others to their own", async () => {
    const asked = mountWithPermission(true, [
      issue({ id: "first", projectId: FIRST_PROJECT, viewerCanPlace: false }),
      issue({ id: "second", projectId: SECOND_PROJECT }),
    ]);

    await waitFor(() =>
      expect(host().rowPlacement?.canPlaceRow?.(row("second"))).toBe(true)
    );
    expect(host().rowPlacement?.canPlaceRow?.(row("first"))).toBe(false);
    expect(asked).toEqual([`/projects/${SECOND_PROJECT}/artifacts/placement`]);
  });

  it("offers no handle on any row when the read says the viewer may not place", async () => {
    const asked = mountWithPermission(false);

    await waitFor(() => expect(asked).toHaveLength(1));
    expect(host().rowPlacement?.canPlaceRow?.(row("first"))).toBe(false);
    expect(host().rowPlacement?.canPlaceRow?.(row("second"))).toBe(false);
  });
});

describe("ArtifactList sort wiring", () => {
  it("writes through to the persisted sort only while sorting is active", () => {
    mount();
    act(() => controller().setSortBy("title"));
    act(() => controller().setSortDir("desc"));
    expect(captured.setSort).not.toHaveBeenCalled();
    act(() => controller().setSortActive(true));
    act(() => controller().setSortBy(() => "slug"));
    act(() => controller().setSortDir(() => "asc"));
    expect(captured.setSort).toHaveBeenCalledTimes(2);
    act(() => controller().setSortActive(() => false));
    expect(captured.clearSort).toHaveBeenCalledTimes(1);
  });
});

describe("ArtifactList host rendering", () => {
  it("renders Unavailable for a cell whose document is gone and a relative time for updated", () => {
    mount();
    const ghost = { ...row(), id: "ghost" };
    render(host().renderCell?.("title", ghost));
    expect(screen.getByTitle("Unavailable")).toBeTruthy();
    const { container } = render(host().renderCell?.("updated", row()));
    expect(container.textContent).not.toBe("");
  });

  it("has no board status menu for an unknown artifact", () => {
    mount();
    expect(
      host().renderBoardStatusMenu?.({ ...row(), id: "ghost" })
    ).toBeNull();
  });

  it("draws the shared toolbar unconditionally", () => {
    mount();
    expect(host().renderSharedToolbar).toBeDefined();
  });

  it("hands bulk actions the selected documents and selection callbacks", () => {
    const renderBulkActions = vi.fn<
      NonNullable<ArtifactListProps["renderBulkActions"]>
    >(() => null);
    mount({ renderBulkActions });
    act(() => controller().setSelectedArtifactIds(new Set([ISSUE, "ghost"])));
    const [documents, onClear, onRetain] =
      renderBulkActions.mock.lastCall ?? [];
    expect(
      documents?.map((document: DocumentWithProject) => document.id)
    ).toEqual([ISSUE]);
    act(() => onRetain?.([ISSUE]));
    expect([...controller().selectedArtifactIds]).toEqual([ISSUE]);
    act(() => onClear?.());
    expect(controller().selectedArtifactIds.size).toBe(0);
  });

  it("shows the loading state and drops pagination while loading", () => {
    mount({ isLoading: true, pagination: <span>pages</span> });
    expect(host().pagination).toBeNull();
    expect(host().loadingRowsLabel).toContain("Loading issues");
  });
});

describe("artifactListGroupFieldWritable", () => {
  it("writes priority, owner and status only with their handlers", () => {
    const noop = vi.fn();
    const handlers = {
      onUpdateAssignee: noop,
      onUpdatePriority: noop,
      onUpdateStatus: noop,
    };
    for (const field of ["priority", "owner", "status"]) {
      expect(artifactListGroupFieldWritable(field, handlers)).toBe(true);
      expect(artifactListGroupFieldWritable(field, {})).toBe(false);
    }
    expect(artifactListGroupFieldWritable("tags", handlers)).toBe(false);
    expect(artifactListGroupFieldWritable("kind", handlers)).toBe(false);
  });
});
