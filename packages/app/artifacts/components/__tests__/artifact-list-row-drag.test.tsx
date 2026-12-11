// @vitest-environment jsdom

import {
  DocumentType,
  type DocumentWithProject,
} from "@repo/api/src/types/document";
import {
  ProjectArtifactPlacementKind,
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import { ARTIFACT_PLACEMENT_UNDO_LABEL } from "@repo/app/projects/lib/artifact-placement-copy";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gridRow, renderNestList } from "./artifact-list-nest-harness";

const TEST_TIMEOUT_MS = 20_000;
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const PLACEMENT_PATH = `/projects/${PROJECT_ID}/artifacts/placement`;
const TREE_PATH = `/projects/${PROJECT_ID}/tree`;
const ROW_HEIGHT = 40;
const EXPAND_ROW_NAME = /Expand row/;
const NARROW_VIEWPORT_WIDTH = 600;

const toastSuccess = vi.hoisted(() => vi.fn());

vi.mock("@repo/design-system/components/ui/sonner", () => ({
  toast: Object.assign(vi.fn(), {
    success: toastSuccess,
    error: vi.fn(),
    info: vi.fn(),
    warning: vi.fn(),
    dismiss: vi.fn(),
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
  useUpdateDocument: () => ({ mutate: vi.fn(), mutateAsync: vi.fn() }),
}));
vi.mock("@repo/app/artifacts/components/artifact-summary", () => ({
  ArtifactSummary: () => null,
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn(), replace: vi.fn() }),
}));

let restoreWidth: (() => void) | undefined;

beforeEach(() => {
  window.history.replaceState({}, "", "/org/documents");
  localStorage.clear();
  toastSuccess.mockReset();
  restoreWidth = stubContainerWidthPx(1200);
});

afterEach(() => {
  cleanup();
  restoreWidth?.();
  restoreWidth = undefined;
});

const CASES = [
  {
    label: "Documents",
    kind: ArtifactKind.Document,
    type: DocumentType.Doc,
  },
  {
    label: "Issues",
    kind: ArtifactKind.Issue,
    type: DocumentType.Feature,
  },
] as const;

describe.each(CASES)(
  "ISS-13479 ungrouped $label row drag",
  ({ kind, label, type }) => {
    it(`a handle drag onto a ${label} row nests it, and a drop above a row writes nothing`, {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const [source, target] = ["row-source", "row-target"].map((id) =>
        createMockDocument({
          id,
          projectId: PROJECT_ID,
          title: `ISS-13479 ${label} ${id}`,
          type,
          updatedAt: new Date(),
        })
      );
      if (!(source && target)) {
        throw new Error("expected two fixture documents");
      }
      const placementWrites: unknown[] = [];
      let stateReads = 0;
      const routes: FixtureRoute[] = [
        {
          method: "GET",
          path: PLACEMENT_PATH,
          respond: () => {
            stateReads += 1;
            return {
              projectId: PROJECT_ID,
              projectVersion: "version-1",
              canPlaceArtifacts: true,
            };
          },
        },
        {
          method: "POST",
          path: PLACEMENT_PATH,
          respond: ({ body }) => {
            placementWrites.push(body);
            return {
              placed: true,
              transactionId: "transaction-1",
              affectedArtifactIds: [source.id],
              affectedProjectIds: [PROJECT_ID],
              projectVersions: { [PROJECT_ID]: "version-2" },
              placement: {
                artifactIds: [source.id],
                position: ProjectArtifactPlacementPosition.Inside,
                targetArtifactId: target.id,
              },
              replayed: false,
              undoAvailable: false,
            };
          },
        },
      ];
      renderNestList({ documents: [source, target], kind, label, routes });
      expect(await screen.findByText(source.title)).toBeInTheDocument();
      const sourceRow = gridRow(source.id);
      const targetRow = gridRow(target.id);

      expect(sourceRow).not.toHaveAttribute("draggable", "true");
      const handle = await within(sourceRow).findByRole("button", {
        name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
      });

      stubRowBox(targetRow, ROW_HEIGHT);
      const dataTransfer = createDataTransfer();
      fireEvent.pointerDown(sourceRow, { button: 0, pointerType: "mouse" });
      fireDragEvent("dragStart", sourceRow, dataTransfer, 0, 0);
      fireDragEvent(
        "drop",
        targetRow,
        dataTransfer,
        100,
        ROW_HEIGHT + ROW_HEIGHT / 2
      );
      fireDragEvent("dragEnd", sourceRow, dataTransfer, 100, ROW_HEIGHT + 2);

      fireEvent.pointerDown(handle, { button: 0, pointerType: "mouse" });
      await waitFor(() => expect(stateReads).toBeGreaterThan(0));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      fireDragEvent("dragStart", handle, dataTransfer, 0, 0);
      fireDragEvent("dragOver", targetRow, dataTransfer, 100, ROW_HEIGHT + 2);
      fireDragEvent("drop", targetRow, dataTransfer, 100, ROW_HEIGHT + 2);
      fireDragEvent("dragEnd", handle, dataTransfer, 100, ROW_HEIGHT + 2);

      fireEvent.pointerDown(handle, { button: 0, pointerType: "mouse" });
      fireDragEvent("dragStart", handle, dataTransfer, 0, 0);
      fireDragEvent(
        "dragOver",
        targetRow,
        dataTransfer,
        100,
        ROW_HEIGHT + ROW_HEIGHT / 2
      );
      fireDragEvent(
        "drop",
        targetRow,
        dataTransfer,
        100,
        ROW_HEIGHT + ROW_HEIGHT / 2
      );

      await waitFor(() => expect(placementWrites).toHaveLength(1));
      expect(placementWrites[0]).toMatchObject({
        sourceArtifactIds: [source.id],
        destinationProjectId: PROJECT_ID,
        position: ProjectArtifactPlacementPosition.Inside,
        targetArtifactId: target.id,
        source: ProjectArtifactPlacementSource.Pointer,
      });
    });
  }
);

describe("ISS-13164 consecutive nests in one project", () => {
  it("sends the second nest with the version the first one left", {
    timeout: TEST_TIMEOUT_MS,
  }, async () => {
    const [first, second, target] = [
      "nest-first",
      "nest-second",
      "nest-target",
    ].map((id) =>
      createMockDocument({
        id,
        projectId: PROJECT_ID,
        title: `ISS-13164 ${id}`,
        type: DocumentType.Doc,
        updatedAt: new Date(),
      })
    );
    if (!(first && second && target)) {
      throw new Error("expected three fixture documents");
    }
    let version = 1;
    let stateReads = 0;
    const placementWrites: { expectedProjectVersions?: unknown }[] = [];
    const routes: FixtureRoute[] = [
      {
        method: "GET",
        path: PLACEMENT_PATH,
        respond: () => {
          stateReads += 1;
          return {
            projectId: PROJECT_ID,
            projectVersion: `version-${version}`,
            canPlaceArtifacts: true,
          };
        },
      },
      {
        method: "POST",
        path: PLACEMENT_PATH,
        respond: ({ body }) => {
          placementWrites.push(body as { expectedProjectVersions?: unknown });
          version += 1;
          return {
            placed: true,
            transactionId: `transaction-${version}`,
            affectedArtifactIds: [first.id],
            affectedProjectIds: [PROJECT_ID],
            projectVersions: { [PROJECT_ID]: `version-${version}` },
            placement: {
              artifactIds: [first.id],
              position: ProjectArtifactPlacementPosition.Inside,
              targetArtifactId: target.id,
            },
            replayed: false,
            undoAvailable: false,
          };
        },
      },
    ];
    renderNestList({
      documents: [first, second, target],
      kind: ArtifactKind.Document,
      label: "Documents",
      routes,
    });
    expect(await screen.findByText(first.title)).toBeInTheDocument();
    const targetRow = gridRow(target.id);
    stubRowBox(targetRow, ROW_HEIGHT);

    await nestByHandle(gridRow(first.id), targetRow, () =>
      waitFor(() => expect(stateReads).toBe(1))
    );
    await waitFor(() => expect(placementWrites).toHaveLength(1));
    await waitFor(() => expect(stateReads).toBe(2));
    await nestByHandle(gridRow(second.id), targetRow, () => Promise.resolve());
    await waitFor(() => expect(placementWrites).toHaveLength(2));

    expect(placementWrites[0]?.expectedProjectVersions).toEqual({
      [PROJECT_ID]: "version-1",
    });
    expect(placementWrites[1]?.expectedProjectVersions).toEqual({
      [PROJECT_ID]: "version-2",
    });
  });

  it("sends a second nest made before the refresh read lands with the version the first write returned", {
    timeout: TEST_TIMEOUT_MS,
  }, async () => {
    const [first, second, target] = [
      "quick-first",
      "quick-second",
      "quick-target",
    ].map((id) =>
      createMockDocument({
        id,
        projectId: PROJECT_ID,
        title: `ISS-13164 ${id}`,
        type: DocumentType.Doc,
        updatedAt: new Date(),
      })
    );
    if (!(first && second && target)) {
      throw new Error("expected three fixture documents");
    }
    let version = 1;
    let stateReads = 0;
    const placementWrites: { expectedProjectVersions?: unknown }[] = [];
    const routes: FixtureRoute[] = [
      {
        method: "GET",
        path: PLACEMENT_PATH,
        respond: () => {
          stateReads += 1;
          return stateReads === 1
            ? {
                projectId: PROJECT_ID,
                projectVersion: "version-1",
                canPlaceArtifacts: true,
              }
            : new Promise(() => undefined);
        },
      },
      {
        method: "POST",
        path: PLACEMENT_PATH,
        respond: ({ body }) => {
          const write = body as { expectedProjectVersions?: unknown };
          placementWrites.push(write);
          const acted = (
            write.expectedProjectVersions as Record<string, string> | undefined
          )?.[PROJECT_ID];
          if (acted !== `version-${version}`) {
            throw new Error("409: stale project version");
          }
          version += 1;
          return {
            placed: true,
            transactionId: `transaction-${version}`,
            affectedArtifactIds: [first.id],
            affectedProjectIds: [PROJECT_ID],
            projectVersions: { [PROJECT_ID]: `version-${version}` },
            placement: {
              artifactIds: [first.id],
              position: ProjectArtifactPlacementPosition.Inside,
              targetArtifactId: target.id,
            },
            replayed: false,
            undoAvailable: false,
          };
        },
      },
    ];
    renderNestList({
      documents: [first, second, target],
      kind: ArtifactKind.Document,
      label: "Documents",
      routes,
    });
    expect(await screen.findByText(first.title)).toBeInTheDocument();
    const targetRow = gridRow(target.id);
    stubRowBox(targetRow, ROW_HEIGHT);

    await nestByHandle(gridRow(first.id), targetRow, () =>
      waitFor(() => expect(stateReads).toBe(1))
    );
    await waitFor(() => expect(version).toBe(2));
    await nestByHandle(gridRow(second.id), targetRow, () => Promise.resolve());
    await waitFor(() => expect(placementWrites).toHaveLength(2));

    expect(placementWrites[1]?.expectedProjectVersions).toEqual({
      [PROJECT_ID]: "version-2",
    });
    await waitFor(() => expect(version).toBe(3));
  });
});

describe("ISS-13164 a row press reads the project tree only from the handle", () => {
  it("starts no project tree read for a plain click on the row, and one for a press on the handle", {
    timeout: TEST_TIMEOUT_MS,
  }, async () => {
    const [source, target] = ["press-source", "press-target"].map((id) =>
      createMockDocument({
        id,
        projectId: PROJECT_ID,
        title: `ISS-13164 ${id}`,
        type: DocumentType.Doc,
        updatedAt: new Date(),
      })
    );
    if (!(source && target)) {
      throw new Error("expected two fixture documents");
    }
    let treeReads = 0;
    const routes: FixtureRoute[] = [
      {
        method: "GET",
        path: PLACEMENT_PATH,
        respond: () => ({
          projectId: PROJECT_ID,
          projectVersion: "version-1",
          canPlaceArtifacts: true,
        }),
      },
      {
        method: "GET",
        path: TREE_PATH,
        respond: () => {
          treeReads += 1;
          return {
            nodes: [],
            externalParents: [],
            projectVersion: "version-1",
          };
        },
      },
    ];
    renderNestList({
      documents: [source, target],
      kind: ArtifactKind.Document,
      label: "Documents",
      routes,
    });
    expect(await screen.findByText(source.title)).toBeInTheDocument();
    const sourceRow = gridRow(source.id);
    const handle = await within(sourceRow).findByRole("button", {
      name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
    });
    const cell = within(sourceRow).getAllByRole("gridcell").at(-1);
    if (!cell) {
      throw new Error("expected a cell on the row");
    }

    fireEvent.pointerDown(cell, { button: 0, pointerType: "mouse" });
    fireEvent.click(cell);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(treeReads).toBe(0);

    fireEvent.pointerDown(handle, { button: 0, pointerType: "mouse" });
    await waitFor(() => expect(treeReads).toBe(1));
  });
});

describe.each(CASES)(
  "ISS-14196 $label nested rows",
  ({ kind, label, type }) => {
    const fixture = (id: string, parentArtifactId?: string) =>
      createMockDocument({
        id,
        projectId: PROJECT_ID,
        title: `ISS-14196 ${label} ${id}`,
        type,
        updatedAt: new Date(),
        ...(parentArtifactId ? { parentArtifactId } : {}),
      });

    it("renders a child whose parent is loaded beneath it, and a child of an unloaded parent as a root", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const parent = fixture("tree-parent");
      const child = fixture("tree-child", parent.id);
      const orphan = fixture("tree-orphan", "not-loaded-parent");
      renderNestList({
        documents: [parent, child, orphan],
        kind,
        label,
        nestedRows: true,
        routes: [],
      });
      expect(await screen.findByText(parent.title)).toBeInTheDocument();

      expect(gridRow(orphan.id)).toHaveAttribute("aria-level", "1");
      expect(gridRow(parent.id)).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByText(child.title)).not.toBeInTheDocument();

      fireEvent.click(
        within(gridRow(parent.id)).getByRole("button", {
          name: EXPAND_ROW_NAME,
        })
      );

      expect(await screen.findByText(child.title)).toBeInTheDocument();
      expect(gridRow(child.id)).toHaveAttribute("aria-level", "2");
    });

    it("keeps the nest handle below 768px, where only the Project tree drops it (ISS-13431)", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const originalInnerWidth = Object.getOwnPropertyDescriptor(
        globalThis.window,
        "innerWidth"
      );
      Object.defineProperty(globalThis.window, "innerWidth", {
        configurable: true,
        value: NARROW_VIEWPORT_WIDTH,
      });
      restoreWidth?.();
      restoreWidth = stubContainerWidthPx(NARROW_VIEWPORT_WIDTH);
      try {
        const parent = fixture("narrow-parent");
        const child = fixture("narrow-child", parent.id);
        renderNestList({
          documents: [parent, child],
          kind,
          label,
          enabledFlags: [],
          nestedRows: true,
          routes: [
            {
              method: "GET",
              path: PLACEMENT_PATH,
              respond: () => ({
                projectId: PROJECT_ID,
                projectVersion: "version-1",
                canPlaceArtifacts: true,
              }),
            },
          ],
        });
        expect(await screen.findByText(parent.title)).toBeInTheDocument();
        expect(gridRow(parent.id)).toHaveAttribute("aria-expanded", "false");
        expect(
          await within(gridRow(parent.id)).findByRole("button", {
            name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
          })
        ).toBeInTheDocument();
      } finally {
        if (originalInnerWidth) {
          Object.defineProperty(
            globalThis.window,
            "innerWidth",
            originalInnerWidth
          );
        } else {
          Reflect.deleteProperty(globalThis.window, "innerWidth");
        }
      }
    });

    it("keeps the list flat for a host that does not opt in", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const parent = fixture("flat-parent");
      const child = fixture("flat-child", parent.id);
      renderNestList({ documents: [parent, child], kind, label, routes: [] });

      expect(await screen.findByText(child.title)).toBeInTheDocument();
      expect(gridRow(parent.id)).not.toHaveAttribute("aria-expanded");
    });

    it("shows a committed nest beneath its target after the refetch, and Undo restores the flat row", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const source = fixture("nest-source");
      const target = fixture("nest-target");
      let served: DocumentWithProject[] = [source, target];
      const placementWrites: { kind?: string }[] = [];
      const response = {
        placed: true,
        transactionId: "transaction-1",
        affectedArtifactIds: [source.id],
        affectedProjectIds: [PROJECT_ID],
        projectVersions: { [PROJECT_ID]: "version-2" },
        placement: {
          artifactIds: [source.id],
          position: ProjectArtifactPlacementPosition.Inside,
          targetArtifactId: target.id,
        },
        replayed: false,
        undoAvailable: true,
      };
      const routes: FixtureRoute[] = [
        {
          method: "GET",
          path: PLACEMENT_PATH,
          respond: () => ({
            projectId: PROJECT_ID,
            projectVersion: "version-1",
            canPlaceArtifacts: true,
          }),
        },
        {
          method: "POST",
          path: PLACEMENT_PATH,
          respond: ({ body }) => {
            const write = body as { kind?: string };
            placementWrites.push(write);
            served =
              write.kind === ProjectArtifactPlacementKind.Undo
                ? [source, target]
                : [{ ...source, parentArtifactId: target.id }, target];
            return response;
          },
        },
      ];
      renderNestList({
        documents: () => served,
        kind,
        label,
        nestedRows: true,
        routes,
      });
      expect(await screen.findByText(source.title)).toBeInTheDocument();
      const targetRow = gridRow(target.id);
      stubRowBox(targetRow, ROW_HEIGHT);

      await nestByHandle(gridRow(source.id), targetRow, () =>
        Promise.resolve()
      );

      await waitFor(() =>
        expect(gridRow(source.id)).toHaveAttribute("aria-level", "2")
      );
      expect(gridRow(target.id)).toHaveAttribute("aria-expanded", "true");
      expect(toastSuccess).toHaveBeenCalledTimes(1);
      const undo = toastSuccess.mock.calls[0]?.[1]?.action;
      expect(undo?.label).toBe(ARTIFACT_PLACEMENT_UNDO_LABEL);

      act(() => undo.onClick());

      await waitFor(() =>
        expect(gridRow(source.id)).toHaveAttribute("aria-level", "1")
      );
      expect(placementWrites.map((write) => write.kind)).toEqual([
        ProjectArtifactPlacementKind.Place,
        ProjectArtifactPlacementKind.Undo,
      ]);
    });
  }
);

describe.each(CASES)(
  "ISS-14200 narrow $label list",
  ({ kind, label, type }) => {
    it("pins Name beside the checked columns", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const originalInnerWidth = Object.getOwnPropertyDescriptor(
        globalThis.window,
        "innerWidth"
      );
      Object.defineProperty(globalThis.window, "innerWidth", {
        configurable: true,
        value: NARROW_VIEWPORT_WIDTH,
      });
      restoreWidth?.();
      restoreWidth = stubContainerWidthPx(NARROW_VIEWPORT_WIDTH);
      try {
        const row = createMockDocument({
          id: "pinned-row",
          projectId: PROJECT_ID,
          title: `ISS-14200 ${label} pinned-row`,
          type,
          updatedAt: new Date(),
        });
        renderNestList({
          documents: [row],
          enabledFlags: [],
          kind,
          label,
          routes: [],
        });
        expect(await screen.findByText(row.title)).toBeInTheDocument();
        expect(screen.getAllByRole("columnheader").length).toBeGreaterThan(1);
        expect(
          gridRow(row.id).querySelector<HTMLElement>('[aria-colindex="1"]')
        ).toHaveClass("sticky");
      } finally {
        if (originalInnerWidth) {
          Object.defineProperty(
            globalThis.window,
            "innerWidth",
            originalInnerWidth
          );
        } else {
          Reflect.deleteProperty(globalThis.window, "innerWidth");
        }
      }
    });
  }
);

async function nestByHandle(
  sourceRow: HTMLElement,
  targetRow: HTMLElement,
  placementRead: () => Promise<unknown>
) {
  const handle = await within(sourceRow).findByRole("button", {
    name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
  });
  fireEvent.pointerDown(handle, { button: 0, pointerType: "mouse" });
  await placementRead();
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  const dataTransfer = createDataTransfer();
  const middle = ROW_HEIGHT + ROW_HEIGHT / 2;
  fireDragEvent("dragStart", handle, dataTransfer, 0, 0);
  fireDragEvent("dragOver", targetRow, dataTransfer, 100, middle);
  fireDragEvent("drop", targetRow, dataTransfer, 100, middle);
  fireDragEvent("dragEnd", handle, dataTransfer, 100, middle);
}

function stubRowBox(row: HTMLElement, height: number) {
  row.getBoundingClientRect = () =>
    ({
      bottom: height * 2,
      height,
      left: 0,
      right: 600,
      top: height,
      width: 600,
      x: 0,
      y: height,
      toJSON: () => ({}),
    }) as DOMRect;
}

function createDataTransfer() {
  const values = new Map<string, string>();
  return {
    dropEffect: "none",
    effectAllowed: "none",
    getData: (type: string) => values.get(type) ?? "",
    setData: (type: string, value: string) => {
      values.set(type, value);
    },
    setDragImage: vi.fn(),
    types: [] as string[],
  };
}

function fireDragEvent(
  type: "dragStart" | "dragOver" | "drop" | "dragEnd",
  target: Element,
  dataTransfer: unknown,
  clientX: number,
  clientY: number
) {
  const event = createEvent[type](target, { dataTransfer });
  Object.defineProperties(event, {
    clientX: { value: clientX },
    clientY: { value: clientY },
  });
  fireEvent(target, event);
}
