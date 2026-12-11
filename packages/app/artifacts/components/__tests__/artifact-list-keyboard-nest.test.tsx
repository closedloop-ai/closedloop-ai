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
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gridRow, renderNestList } from "./artifact-list-nest-harness";

const TEST_TIMEOUT_MS = 20_000;
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_PROJECT_ID = "22222222-2222-4222-8222-222222222222";
const PLACEMENT_PATH = `/projects/${PROJECT_ID}/artifacts/placement`;
const OTHER_PLACEMENT_PATH = `/projects/${OTHER_PROJECT_ID}/artifacts/placement`;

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
  { label: "Documents", kind: ArtifactKind.Document, type: DocumentType.Doc },
  { label: "Issues", kind: ArtifactKind.Issue, type: DocumentType.Feature },
] as const;

describe.each(CASES)(
  "ISS-14422 $label keyboard nest",
  ({ kind, label, type }) => {
    const fixture = (id: string, projectId = PROJECT_ID) =>
      createMockDocument({
        id,
        projectId,
        title: `ISS-14422 ${label} ${id}`,
        type,
        updatedAt: new Date(),
      });

    it("nests the row under the row above from the keyboard, and Undo restores it", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const target = fixture("key-target");
      const source = fixture("key-source");
      const fixtureState = nestRoutes([target, source]);
      renderNestList({
        documents: fixtureState.served,
        kind,
        label,
        nestedRows: true,
        routes: fixtureState.routes,
      });
      expect(await screen.findByText(source.title)).toBeInTheDocument();

      pressNest(await focusHandle(source.id));

      await waitFor(() => expect(fixtureState.writes).toHaveLength(1));
      expect(fixtureState.writes[0]).toMatchObject({
        kind: ProjectArtifactPlacementKind.Place,
        sourceArtifactIds: [source.id],
        destinationProjectId: PROJECT_ID,
        position: ProjectArtifactPlacementPosition.Inside,
        targetArtifactId: target.id,
        source: ProjectArtifactPlacementSource.Keyboard,
      });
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
      expect(fixtureState.writes.map((write) => write.kind)).toEqual([
        ProjectArtifactPlacementKind.Place,
        ProjectArtifactPlacementKind.Undo,
      ]);
    });

    it("nests on the flat list too, and writes nothing for the reorder arrows", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const target = fixture("flat-target");
      const source = fixture("flat-source");
      const fixtureState = nestRoutes([target, source]);
      renderNestList({
        documents: fixtureState.served,
        kind,
        label,
        routes: fixtureState.routes,
      });
      expect(await screen.findByText(source.title)).toBeInTheDocument();
      const handle = await focusHandle(source.id);

      for (const key of ["ArrowUp", "ArrowDown", "ArrowLeft"]) {
        fireEvent.keyDown(handle, { key, ctrlKey: true });
      }
      fireEvent.keyDown(handle, { key: "ArrowRight", metaKey: true });

      await waitFor(() => expect(fixtureState.writes).toHaveLength(1));
      expect(fixtureState.writes[0]).toMatchObject({
        position: ProjectArtifactPlacementPosition.Inside,
        sourceArtifactIds: [source.id],
        targetArtifactId: target.id,
        source: ProjectArtifactPlacementSource.Keyboard,
      });
    });

    it("nests a selection under the row above it, not into one of its own rows", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const target = fixture("selection-target");
      const first = fixture("selection-first");
      const second = fixture("selection-second");
      const fixtureState = nestRoutes([target, first, second]);
      renderNestList({
        documents: fixtureState.served,
        kind,
        label,
        nestedRows: true,
        routes: fixtureState.routes,
      });
      expect(await screen.findByText(second.title)).toBeInTheDocument();
      fireEvent.click(gridRow(first.id), { ctrlKey: true });
      fireEvent.click(gridRow(second.id), { ctrlKey: true });
      await waitFor(() =>
        expect(gridRow(second.id)).toHaveAttribute("aria-selected", "true")
      );
      expect(gridRow(first.id)).toHaveAttribute("aria-selected", "true");

      pressNest(await focusHandle(second.id));

      await waitFor(() => expect(fixtureState.writes).toHaveLength(1));
      expect(fixtureState.writes[0]).toMatchObject({
        sourceArtifactIds: expect.arrayContaining([first.id, second.id]),
        targetArtifactId: target.id,
        source: ProjectArtifactPlacementSource.Keyboard,
      });
    });

    it("refuses a keyboard nest onto a row in another project", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const foreign = fixture("cross-foreign", OTHER_PROJECT_ID);
      const source = fixture("cross-source");
      const below = fixture("cross-below");
      const fixtureState = nestRoutes([foreign, source, below]);
      renderNestList({
        documents: fixtureState.served,
        kind,
        label,
        nestedRows: true,
        routes: fixtureState.routes,
      });
      expect(await screen.findByText(below.title)).toBeInTheDocument();

      pressNest(await focusHandle(source.id));
      pressNest(await focusHandle(below.id));

      await waitFor(() => expect(fixtureState.writes).toHaveLength(1));
      expect(fixtureState.writes[0]).toMatchObject({
        sourceArtifactIds: [below.id],
        targetArtifactId: source.id,
      });
      expect(gridRow(source.id)).toHaveAttribute("aria-level", "1");
    });

    it("acts once for a held key, not once per repeat", {
      timeout: TEST_TIMEOUT_MS,
    }, async () => {
      const above = fixture("held-above");
      const target = fixture("held-target");
      const source = fixture("held-source");
      const below = fixture("held-below");
      const fixtureState = nestRoutes([above, target, source, below]);
      renderNestList({
        documents: fixtureState.served,
        kind,
        label,
        nestedRows: true,
        routes: fixtureState.routes,
      });
      expect(await screen.findByText(below.title)).toBeInTheDocument();

      pressNest(await focusHandle(source.id));
      await waitFor(() => expect(fixtureState.writes).toHaveLength(1));
      fireEvent.keyDown(rowHandle(target.id), {
        key: "ArrowRight",
        ctrlKey: true,
        repeat: true,
      });
      pressNest(await focusHandle(below.id));

      await waitFor(() =>
        expect(fixtureState.writes.at(-1)?.sourceArtifactIds).toEqual([
          below.id,
        ])
      );
      expect(
        fixtureState.writes.map((write) => write.sourceArtifactIds)
      ).toEqual([[source.id], [below.id]]);
    });
  }
);

function pressNest(handle: HTMLElement) {
  fireEvent.keyDown(handle, { key: "ArrowRight", ctrlKey: true });
}

function rowHandle(artifactId: string): HTMLElement {
  return within(gridRow(artifactId)).getByRole("button", {
    name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
  });
}

async function focusHandle(artifactId: string): Promise<HTMLElement> {
  const handle = await within(gridRow(artifactId)).findByRole("button", {
    name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
  });
  act(() => handle.focus());
  return handle;
}

function nestRoutes(rows: DocumentWithProject[]) {
  let served = rows;
  const writes: {
    kind?: string;
    sourceArtifactIds?: string[];
    targetArtifactId?: string;
  }[] = [];
  let lastPlace: (typeof writes)[number] | undefined;
  const stateRoute = (path: string, projectId: string): FixtureRoute => ({
    method: "GET",
    path,
    respond: () => ({
      projectId,
      projectVersion: "version-1",
      canPlaceArtifacts: true,
    }),
  });
  const placeRoute = (path: string): FixtureRoute => ({
    method: "POST",
    path,
    respond: ({ body }) => {
      const write = body as (typeof writes)[number];
      writes.push(write);
      const undo = write.kind === ProjectArtifactPlacementKind.Undo;
      if (!undo) {
        lastPlace = write;
      }
      const moved = new Set(lastPlace?.sourceArtifactIds ?? []);
      served = undo
        ? rows
        : rows.map((row) =>
            moved.has(row.id)
              ? { ...row, parentArtifactId: write.targetArtifactId }
              : row
          );
      return {
        placed: true,
        transactionId: "transaction-1",
        affectedArtifactIds: [...moved],
        affectedProjectIds: [PROJECT_ID],
        projectVersions: { [PROJECT_ID]: "version-2" },
        placement: {
          artifactIds: [...moved],
          position: ProjectArtifactPlacementPosition.Inside,
          targetArtifactId: lastPlace?.targetArtifactId,
        },
        replayed: false,
        undoAvailable: true,
      };
    },
  });
  return {
    routes: [
      stateRoute(PLACEMENT_PATH, PROJECT_ID),
      stateRoute(OTHER_PLACEMENT_PATH, OTHER_PROJECT_ID),
      placeRoute(PLACEMENT_PATH),
      placeRoute(OTHER_PLACEMENT_PATH),
    ],
    served: () => served,
    writes,
  };
}
