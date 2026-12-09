import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { ArtifactBulkKind } from "@repo/api/src/types/artifact-bulk-action";
import {
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import type { ProjectTreeResponse } from "@repo/api/src/types/project-tree";
import { projectTreeKeys } from "@repo/app/projects/hooks/project-tree-keys";
import { useArtifactRowPlacement } from "@repo/app/projects/hooks/use-artifact-row-placement";
import {
  ArtifactKind,
  genericArtifacts,
} from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { makeRawArtifact } from "@repo/app/shared/test-fixtures/documents";
import { createWrapperWithClient } from "@repo/app/shared/test-utils";
import { QueryClient } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(() => true),
  permission: vi.fn(),
  capability: vi.fn(),
  get: vi.fn(),
  mutate: vi.fn((_intent: unknown) => Promise.resolve()),
  version: vi.fn(),
}));

vi.mock("@repo/app/projects/hooks/use-artifact-placement", () => ({
  cachedArtifactPlacementVersion: mocks.version,
  readArtifactPlacementCapability: mocks.capability,
  useArtifactPlacementPermission: mocks.permission,
  useArtifactPlacement: () => ({ mutateAsync: mocks.mutate }),
}));
vi.mock("@repo/app/shared/api/use-api-client-optional", () => ({
  useApiClientOptional: () => ({ get: mocks.get }),
}));

const [FIRST, SECOND, THIRD] = genericArtifacts;
if (!(FIRST && SECOND && THIRD)) {
  throw new Error("Expected three fixture artifacts");
}
const DOCUMENT_ROWS = genericArtifacts.filter(
  (artifact) => artifact.kind === ArtifactKind.Document
);
const ISSUE_ROWS = genericArtifacts.filter(
  (artifact) => artifact.kind === ArtifactKind.Issue
);
const PROJECT_A = "11111111-1111-4111-8111-111111111111";
const PROJECT_VERSION = "version-1";
const PROJECT_B = "22222222-2222-4222-8222-222222222222";

function renderPort(
  projects: Record<string, string | null>,
  sortActive = false,
  onNested?: (targetArtifactId: string) => void
) {
  return renderHook(() =>
    useArtifactRowPlacement({
      mixedSelection: { confirm: mocks.confirm, toBulkRow: bulkRowOf },
      onNested,
      sortActive,
      projectIdOf: (artifactId) => projects[artifactId],
      projectIds: [
        ...new Set(Object.values(projects).filter((id) => id !== null)),
      ],
    })
  ).result.current;
}

function bulkRowOf(id: string) {
  return { id, kind: ArtifactBulkKind.Document, label: id };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.capability.mockReturnValue(true);
  mocks.permission.mockReturnValue(true);
  mocks.get.mockRejectedValue(new Error("no tree in this case"));
  mocks.version.mockReturnValue(PROJECT_VERSION);
});

describe("ISS-13479 row placement port for lists that span projects", () => {
  describe.each([
    ["Documents", DOCUMENT_ROWS],
    ["Issues", ISSUE_ROWS],
  ] as const)("%s", (_kind, [source, target]) => {
    it.each(["before", "after"] as const)(
      "refuses a drop %s a row and sends no placement write",
      (placement) => {
        const port = renderPort({
          [source.id]: PROJECT_A,
          [target.id]: PROJECT_A,
        });

        expect(port.canDrop(source, target, placement, new Set())).toBe(false);
        port.onDrop(source, target, placement, new Set());

        expect(mocks.mutate).not.toHaveBeenCalled();
      }
    );

    it("nests a row onto a row of the same project through the placement endpoint", () => {
      const port = renderPort({
        [source.id]: PROJECT_A,
        [target.id]: PROJECT_A,
      });

      expect(port.canDrop(source, target, "inside", new Set())).toBe(true);
      port.onDrop(source, target, "inside", new Set());

      expect(mocks.mutate).toHaveBeenCalledTimes(1);
      expect(mocks.mutate).toHaveBeenCalledWith({
        expectedProjectVersions: { [PROJECT_A]: PROJECT_VERSION },
        sourceArtifactIds: [source.id],
        destinationProjectId: PROJECT_A,
        position: ProjectArtifactPlacementPosition.Inside,
        targetArtifactId: target.id,
        source: ProjectArtifactPlacementSource.Pointer,
      });
    });
  });

  it("moves every selected row when the dragged row is selected", () => {
    const port = renderPort({
      [FIRST.id]: PROJECT_A,
      [SECOND.id]: PROJECT_A,
      [THIRD.id]: PROJECT_A,
    });

    port.onDrop(FIRST, THIRD, "inside", new Set([FIRST.id, SECOND.id]));

    expect(mocks.mutate).toHaveBeenCalledWith(
      expect.objectContaining({ sourceArtifactIds: [FIRST.id, SECOND.id] })
    );
  });

  it("sends no request when no placement version was read for the project", () => {
    mocks.version.mockReturnValue(undefined);
    const port = renderPort({ [FIRST.id]: PROJECT_A, [SECOND.id]: PROJECT_A });

    port.onDrop(FIRST, SECOND, "inside", new Set());

    expect(mocks.version).toHaveBeenCalledWith(expect.anything(), PROJECT_A);
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("rejects a drop across projects and sends no request", () => {
    const port = renderPort({ [FIRST.id]: PROJECT_A, [SECOND.id]: PROJECT_B });

    expect(port.canDrop(FIRST, SECOND, "inside", new Set())).toBe(false);
    port.onDrop(FIRST, SECOND, "inside", new Set());

    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it.each([
    ["the dragged row", { [FIRST.id]: null, [SECOND.id]: PROJECT_A }],
    ["the target", { [FIRST.id]: PROJECT_A, [SECOND.id]: null }],
    ["both rows", { [FIRST.id]: null, [SECOND.id]: null }],
  ])("rejects a drop when %s is in no project", (_name, projects) => {
    const port = renderPort(projects);

    expect(port.canDrop(FIRST, SECOND, "inside", new Set())).toBe(false);
    port.onDrop(FIRST, SECOND, "inside", new Set());

    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("rejects when the project's placement permission is not granted", () => {
    mocks.capability.mockReturnValue(false);
    const port = renderPort({ [FIRST.id]: PROJECT_A, [SECOND.id]: PROJECT_A });

    expect(port.canDrop(FIRST, SECOND, "inside", new Set())).toBe(false);
    expect(mocks.capability).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      PROJECT_A
    );
  });

  it("does not read the permission for a drop that is already invalid", () => {
    const port = renderPort({ [FIRST.id]: PROJECT_A, [SECOND.id]: PROJECT_B });

    port.canDrop(FIRST, SECOND, "inside", new Set());

    expect(mocks.capability).not.toHaveBeenCalled();
  });

  it("stays on under a sort, and waits for the project's tree before a nest writes", () => {
    const port = renderPort(
      { [FIRST.id]: PROJECT_A, [SECOND.id]: PROJECT_A },
      true
    );

    expect(port.enabled).toBe(true);
    expect(port.canDrop(FIRST, SECOND, "inside", new Set())).toBe(false);
    port.onDrop(FIRST, SECOND, "inside", new Set());
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("N1 a press on a row starts the project's permission read", () => {
    let started = false;
    mocks.capability.mockImplementation(() => {
      const answer = started;
      started = true;
      return answer;
    });
    const port = renderPort({ [FIRST.id]: PROJECT_A, [SECOND.id]: PROJECT_A });

    port.onRowPointerDown?.(FIRST.id);

    expect(mocks.capability).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      PROJECT_A
    );
    expect(port.canDrop(FIRST, SECOND, "inside", new Set())).toBe(true);
  });

  it("N1 a press on a row in no project starts no read", () => {
    const projectLess = renderPort({ [FIRST.id]: null });
    projectLess.onRowPointerDown?.(FIRST.id);

    expect(mocks.capability).not.toHaveBeenCalled();
  });

  it("N1 a press under a sort still starts the project's reads", () => {
    const port = renderPort({ [FIRST.id]: PROJECT_A }, true);
    port.onRowPointerDown?.(FIRST.id);

    expect(mocks.capability).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      PROJECT_A
    );
  });

  it("reports a row in no project as unplaceable, and a row in a project as placeable", () => {
    const port = renderPort({ [FIRST.id]: PROJECT_A, [SECOND.id]: null });

    expect(port.canPlaceRow?.(FIRST)).toBe(true);
    expect(port.canPlaceRow?.(SECOND)).toBe(false);
    expect(port.canPlaceRow?.(THIRD)).toBe(false);
    expect(mocks.capability).not.toHaveBeenCalled();
  });

  it("reports no row as placeable while the list's permission read does not say yes", () => {
    mocks.permission.mockReturnValue(false);
    const port = renderPort({ [FIRST.id]: PROJECT_A, [SECOND.id]: null });

    expect(port.canPlaceRow?.(FIRST)).toBe(false);
    expect(port.canPlaceRow?.(SECOND)).toBe(false);
  });

  it("takes each row's own answer over the list's read, in both directions, and treats absent as unanswered", () => {
    const own: Record<string, boolean | undefined> = {
      [FIRST.id]: true,
      [SECOND.id]: false,
      [THIRD.id]: undefined,
    };
    const render = (fallback: boolean) => {
      mocks.permission.mockReturnValue(fallback);
      return renderHook(() =>
        useArtifactRowPlacement({
          mixedSelection: { confirm: mocks.confirm, toBulkRow: bulkRowOf },
          sortActive: false,
          projectIdOf: () => PROJECT_A,
          projectIds: [PROJECT_A],
          viewerCanPlaceOf: (artifactId) => own[artifactId],
        })
      ).result.current;
    };

    const whileReadSaysNo = render(false);
    expect(whileReadSaysNo.canPlaceRow?.(FIRST)).toBe(true);
    expect(whileReadSaysNo.canPlaceRow?.(SECOND)).toBe(false);
    expect(whileReadSaysNo.canPlaceRow?.(THIRD)).toBe(false);

    const whileReadSaysYes = render(true);
    expect(whileReadSaysYes.canPlaceRow?.(FIRST)).toBe(true);
    expect(whileReadSaysYes.canPlaceRow?.(SECOND)).toBe(false);
    expect(whileReadSaysYes.canPlaceRow?.(THIRD)).toBe(true);
  });

  it("hands the projects the list shows to the permission read", () => {
    renderPort({
      [FIRST.id]: PROJECT_A,
      [SECOND.id]: PROJECT_A,
      [THIRD.id]: PROJECT_B,
    });

    expect(mocks.permission.mock.calls.at(-1)?.[0]).toEqual([
      PROJECT_A,
      PROJECT_B,
    ]);
  });

  it("never drops a row onto itself", () => {
    const port = renderPort({ [FIRST.id]: PROJECT_A });

    expect(port.canDrop(FIRST, FIRST, "inside", new Set())).toBe(false);
  });
});

describe("ISS-13164 F3 a cycle or over-depth nest is refused before any request", () => {
  const tree: ProjectTreeResponse = {
    externalParents: [],
    nodes: [
      {
        root: makeRawArtifact(ArtifactType.Document, { id: FIRST.id }),
        children: [
          {
            ...makeRawArtifact(ArtifactType.Document, { id: SECOND.id }),
            depth: 1,
            linkType: LinkType.Produces,
            parentId: FIRST.id,
          },
        ],
      },
      {
        root: makeRawArtifact(ArtifactType.Document, { id: THIRD.id }),
        children: [],
      },
    ],
  };
  const projects = {
    [FIRST.id]: PROJECT_A,
    [SECOND.id]: PROJECT_A,
    [THIRD.id]: PROJECT_A,
  };

  function renderPortWithClient(client: QueryClient, sortActive = false) {
    return renderHook(
      () =>
        useArtifactRowPlacement({
          mixedSelection: { confirm: mocks.confirm, toBulkRow: bulkRowOf },
          sortActive,
          projectIdOf: (artifactId) => projects[artifactId],
          projectIds: [PROJECT_A],
        }),
      { wrapper: createWrapperWithClient(client) }
    ).result.current;
  }

  it("a press reads the pressed row's project tree once, and the nest check uses it", async () => {
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
    });
    mocks.get.mockResolvedValue(tree);
    const port = renderPortWithClient(client);

    expect(port.canDrop(FIRST, SECOND, "inside", new Set())).toBe(true);

    port.onRowPointerDown?.(FIRST.id);
    port.onRowPointerDown?.(FIRST.id);
    await waitFor(() =>
      expect(
        client.getQueryData(projectTreeKeys.detail(PROJECT_A))
      ).toBeDefined()
    );

    expect(mocks.get).toHaveBeenCalledTimes(1);
    expect(mocks.get).toHaveBeenCalledWith(`/projects/${PROJECT_A}/tree`);
    expect(port.canDrop(FIRST, SECOND, "inside", new Set())).toBe(false);
    port.onDrop(FIRST, SECOND, "inside", new Set());
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("still nests a row the cached tree allows", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
    });
    client.setQueryData(projectTreeKeys.detail(PROJECT_A), tree);
    const port = renderPortWithClient(client);

    expect(port.canDrop(THIRD, SECOND, "inside", new Set())).toBe(true);
    port.onDrop(THIRD, SECOND, "inside", new Set());

    expect(mocks.mutate).toHaveBeenCalledTimes(1);
  });

  it("asks first about a selected row that is the target's ancestor, and places nothing yet", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
    });
    client.setQueryData(projectTreeKeys.detail(PROJECT_A), tree);
    const port = renderPortWithClient(client);
    const selected = new Set([THIRD.id, FIRST.id]);

    expect(port.canDrop(THIRD, SECOND, "inside", selected)).toBe(true);
    port.onDrop(THIRD, SECOND, "inside", selected);

    expect(mocks.confirm).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        applicableRows: [bulkRowOf(THIRD.id)],
        inapplicableRows: [bulkRowOf(FIRST.id)],
      })
    );
    expect(mocks.mutate).not.toHaveBeenCalled();
  });

  it("under a sort nests a row after the target's last child", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
    });
    client.setQueryData(projectTreeKeys.detail(PROJECT_A), tree);
    const port = renderPortWithClient(client, true);

    expect(port.canDrop(THIRD, FIRST, "inside", new Set())).toBe(true);
    port.onDrop(THIRD, FIRST, "inside", new Set());

    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        sourceArtifactIds: [THIRD.id],
        position: ProjectArtifactPlacementPosition.After,
        targetArtifactId: SECOND.id,
      })
    );
  });

  it("under a sort nests a row onto a target with no children", () => {
    const client = new QueryClient({
      defaultOptions: { queries: { gcTime: Number.POSITIVE_INFINITY } },
    });
    client.setQueryData(projectTreeKeys.detail(PROJECT_A), tree);
    const port = renderPortWithClient(client, true);

    port.onDrop(SECOND, THIRD, "inside", new Set());

    expect(mocks.mutate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        sourceArtifactIds: [SECOND.id],
        position: ProjectArtifactPlacementPosition.Inside,
        targetArtifactId: THIRD.id,
      })
    );
  });
});

describe("ISS-14196 opening a nested row's target", () => {
  it("opens each target once its own nest commits, with two nests in flight", async () => {
    const settle: Array<() => void> = [];
    mocks.mutate.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          settle.push(resolve);
        })
    );
    const onNested = vi.fn();
    const port = renderPort(
      {
        [FIRST.id]: PROJECT_A,
        [SECOND.id]: PROJECT_A,
        [THIRD.id]: PROJECT_A,
      },
      false,
      onNested
    );

    port.onDrop(FIRST, SECOND, "inside", new Set());
    port.onDrop(THIRD, FIRST, "inside", new Set());
    expect(settle).toHaveLength(2);
    expect(onNested).not.toHaveBeenCalled();

    for (const release of settle) {
      release();
    }
    await waitFor(() => expect(onNested).toHaveBeenCalledTimes(2));
    expect(onNested).toHaveBeenCalledWith(SECOND.id);
    expect(onNested).toHaveBeenCalledWith(FIRST.id);
  });

  it("opens no target when the nest fails", async () => {
    mocks.mutate.mockImplementation(() => Promise.reject(new Error("refused")));
    const onNested = vi.fn();
    const port = renderPort(
      { [FIRST.id]: PROJECT_A, [SECOND.id]: PROJECT_A },
      false,
      onNested
    );

    port.onDrop(FIRST, SECOND, "inside", new Set());

    await waitFor(() => expect(mocks.mutate).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(onNested).not.toHaveBeenCalled();
  });
});
