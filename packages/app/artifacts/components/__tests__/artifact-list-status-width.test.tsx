import { DocumentType } from "@repo/api/src/types/document";
import { ArtifactList } from "@repo/app/artifacts/components/artifact-list";
import { artifactListPersistenceKey } from "@repo/app/artifacts/components/artifact-list-model";
import type * as documentHooks from "@repo/app/documents/hooks/use-documents";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import { createMockDocument } from "@repo/app/shared/test-fixtures/documents";
import { withPageUrlNavigation } from "@repo/app/shared/test-fixtures/page-url-navigation";
import { splitGridTracks } from "@repo/design-system/lib/column-fold";
import { MIN_COLUMN_WIDTH_PX } from "@repo/design-system/lib/column-order";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const MEASURED_STATUS_WIDTH_PX = 180;
const NARROW_STATUS_WIDTH_PX = 100;
const WIDE_STATUS_WIDTH_PX = 400;
const PRE_CHANGE_SAVED_STATUS_WIDTH_PX = 304;
const WIDER_ROW_STATUS_WIDTH_PX = 260;
const NESTED_CHILD_ID = "doc-child";
const DOCUMENTS_NAME_TRACK = "minmax(512px, 1fr)";
const STATUS_RESIZE_HANDLE = /^Resize Status column,/;
const STORAGE_KEY = "iss-14350-documents";
const POINTER_CAPTURE_KEYS = [
  "setPointerCapture",
  "releasePointerCapture",
] as const;
const POINTER_CAPTURE_DESCRIPTORS = Object.getOwnPropertyDescriptors(
  Element.prototype
);
const DOCUMENTS = ["doc-1", "doc-2", "doc-3"].map((id) =>
  createMockDocument({
    id,
    title: `ISS-14350 ${id}`,
    type: DocumentType.Prd,
    updatedAt: new Date(),
  })
);

vi.mock("@repo/app/documents/hooks/use-documents", async (importOriginal) => ({
  ...(await importOriginal<typeof documentHooks>()),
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

let measuredStatusWidthPx = MEASURED_STATUS_WIDTH_PX;

beforeEach(() => {
  measuredStatusWidthPx = MEASURED_STATUS_WIDTH_PX;
  window.history.replaceState({}, "", "/org/documents");
  localStorage.clear();
  for (const key of POINTER_CAPTURE_KEYS) {
    Object.defineProperty(Element.prototype, key, {
      configurable: true,
      value: vi.fn(),
    });
  }
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const cell = this.parentElement;
      if (
        cell?.getAttribute("data-column-id") !== "status" ||
        cell.getAttribute("role") !== "gridcell"
      ) {
        return new DOMRect(0, 0, 0, 20);
      }
      const width = this.closest(`[data-grid-row-id="${NESTED_CHILD_ID}"]`)
        ? WIDER_ROW_STATUS_WIDTH_PX
        : measuredStatusWidthPx;
      return new DOMRect(0, 0, width, 20);
    }
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of POINTER_CAPTURE_KEYS) {
    const descriptor = POINTER_CAPTURE_DESCRIPTORS[key];
    if (descriptor) {
      Object.defineProperty(Element.prototype, key, descriptor);
    } else {
      Reflect.deleteProperty(Element.prototype, key);
    }
  }
});

function documentsList(documents = DOCUMENTS.slice(0, 2), nestedRows = false) {
  return (
    <ArtifactList
      artifactKind={ArtifactKind.Document}
      documents={documents}
      editHandlers={{}}
      isError={false}
      isFetching={false}
      isLoading={false}
      nestedRows={nestedRows}
      refetch={vi.fn()}
      searchParams={{}}
      setScrollContainer={vi.fn()}
      sortPersistenceKey="iss-14350-sort"
      storageKey={STORAGE_KEY}
    />
  );
}

async function mountDocumentsList() {
  const view = render(documentsList(), {
    wrapper: withPageUrlNavigation(AppCoreStoryProviders),
  });
  await screen.findByText("ISS-14350 doc-1");
  return view;
}

function columnTrack(columnId: string): string {
  const header = document.querySelector<HTMLElement>(
    `[role="columnheader"][data-column-id="${columnId}"]`
  );
  const headerRow = header?.closest<HTMLElement>(
    "[style*='grid-template-columns']"
  );
  if (!(header && headerRow)) {
    throw new Error(`Expected a painted ${columnId} header`);
  }
  const headers = [...headerRow.children];
  const tracks = splitGridTracks(headerRow.style.gridTemplateColumns);
  return tracks[headers.indexOf(header)] ?? "";
}

function statusTrack(): string {
  return columnTrack("status");
}

function dragStatusBy(deltaPx: number) {
  const handle = screen.getByLabelText(STATUS_RESIZE_HANDLE);
  fireEvent.pointerDown(handle, { button: 0, clientX: 500, pointerId: 1 });
  fireEvent.pointerMove(handle, { clientX: 500 + deltaPx, pointerId: 1 });
  fireEvent.pointerUp(handle, { pointerId: 1 });
}

describe("Documents list Status width (ISS-14350)", () => {
  it("SR-1 AC-7 defaults Status to its content-fitted width", async () => {
    await mountDocumentsList();

    await waitFor(() =>
      expect(statusTrack()).toBe(`${MEASURED_STATUS_WIDTH_PX}px`)
    );
  });

  it("refits Status when a Documents row reveals a wider child", async () => {
    const parent = createMockDocument({
      id: "doc-parent",
      title: "ISS-14350 nested parent",
      type: DocumentType.Prd,
      updatedAt: new Date(),
    });
    const child = createMockDocument({
      id: NESTED_CHILD_ID,
      parentArtifactId: parent.id,
      title: "ISS-14350 nested child",
      type: DocumentType.Prd,
      updatedAt: new Date(),
    });
    render(documentsList([parent, child], true), {
      wrapper: withPageUrlNavigation(AppCoreStoryProviders),
    });
    const parentTitle = await screen.findByText(parent.title);
    const disclosure = parentTitle
      .closest("[data-grid-row]")
      ?.querySelector("[data-grid-tree-disclosure]");
    if (!disclosure) {
      throw new Error("Missing the parent row disclosure");
    }
    expect(screen.queryByText(child.title)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(statusTrack()).toBe(`${MEASURED_STATUS_WIDTH_PX}px`)
    );

    fireEvent.click(disclosure);

    await screen.findByText(child.title);
    await waitFor(() =>
      expect(statusTrack()).toBe(`${WIDER_ROW_STATUS_WIDTH_PX}px`)
    );
  });

  it("SR-2 AC-6 holds a resize below the old 304px floor and below its content", async () => {
    await mountDocumentsList();
    await waitFor(() =>
      expect(statusTrack()).toBe(`${MEASURED_STATUS_WIDTH_PX}px`)
    );

    dragStatusBy(NARROW_STATUS_WIDTH_PX - MEASURED_STATUS_WIDTH_PX);

    await waitFor(() =>
      expect(statusTrack()).toBe(`${NARROW_STATUS_WIDTH_PX}px`)
    );
  });

  it("SR-3 AC-4 AC-8 restores a saved narrow Status width", async () => {
    const first = await mountDocumentsList();
    await waitFor(() =>
      expect(statusTrack()).toBe(`${MEASURED_STATUS_WIDTH_PX}px`)
    );
    dragStatusBy(NARROW_STATUS_WIDTH_PX - MEASURED_STATUS_WIDTH_PX);
    await waitFor(() =>
      expect(statusTrack()).toBe(`${NARROW_STATUS_WIDTH_PX}px`)
    );
    first.unmount();

    await mountDocumentsList();

    await waitFor(() =>
      expect(statusTrack()).toBe(`${NARROW_STATUS_WIDTH_PX}px`)
    );
  });

  it("SR-4 restores a saved Status width wider than its content", async () => {
    const first = await mountDocumentsList();
    await waitFor(() =>
      expect(statusTrack()).toBe(`${MEASURED_STATUS_WIDTH_PX}px`)
    );
    dragStatusBy(WIDE_STATUS_WIDTH_PX - MEASURED_STATUS_WIDTH_PX);
    await waitFor(() =>
      expect(statusTrack()).toBe(`${WIDE_STATUS_WIDTH_PX}px`)
    );
    first.unmount();

    await mountDocumentsList();

    await waitFor(() =>
      expect(statusTrack()).toBe(`${WIDE_STATUS_WIDTH_PX}px`)
    );
  });

  it("SR-8 AC-4 restores a 304px width saved before the change instead of re-fitting it to content", async () => {
    localStorage.setItem(
      `${artifactListPersistenceKey(STORAGE_KEY)}:column-widths`,
      JSON.stringify({
        data: { status: PRE_CHANGE_SAVED_STATUS_WIDTH_PX },
        savedAt: Date.UTC(2026, 9, 1),
      })
    );

    await mountDocumentsList();

    await waitFor(() =>
      expect(statusTrack()).toBe(`${PRE_CHANGE_SAVED_STATUS_WIDTH_PX}px`)
    );
  });

  it("keeps fitting Status if the reader presses the handle without resizing", async () => {
    const view = await mountDocumentsList();
    await waitFor(() =>
      expect(statusTrack()).toBe(`${MEASURED_STATUS_WIDTH_PX}px`)
    );
    const handle = screen.getByLabelText(STATUS_RESIZE_HANDLE);
    fireEvent.pointerDown(handle, { button: 0, clientX: 500, pointerId: 1 });
    fireEvent.pointerUp(handle, { clientX: 500, pointerId: 1 });

    measuredStatusWidthPx = WIDER_ROW_STATUS_WIDTH_PX;
    view.rerender(documentsList(DOCUMENTS));
    await screen.findByText("ISS-14350 doc-3");
    await waitFor(() =>
      expect(statusTrack()).toBe(`${WIDER_ROW_STATUS_WIDTH_PX}px`)
    );
  });

  it("SR-5 keeps a reader's narrow width when a row with wider status loads", async () => {
    const view = await mountDocumentsList();
    await waitFor(() =>
      expect(statusTrack()).toBe(`${MEASURED_STATUS_WIDTH_PX}px`)
    );
    dragStatusBy(NARROW_STATUS_WIDTH_PX - MEASURED_STATUS_WIDTH_PX);
    await waitFor(() =>
      expect(statusTrack()).toBe(`${NARROW_STATUS_WIDTH_PX}px`)
    );

    measuredStatusWidthPx = WIDER_ROW_STATUS_WIDTH_PX;
    view.rerender(documentsList(DOCUMENTS));
    await screen.findByText("ISS-14350 doc-3");

    expect(statusTrack()).toBe(`${NARROW_STATUS_WIDTH_PX}px`);
  });

  it("clamps a drag at the shared minimum", async () => {
    await mountDocumentsList();
    await waitFor(() =>
      expect(statusTrack()).toBe(`${MEASURED_STATUS_WIDTH_PX}px`)
    );

    dragStatusBy(-MEASURED_STATUS_WIDTH_PX);

    await waitFor(() => expect(statusTrack()).toBe(`${MIN_COLUMN_WIDTH_PX}px`));
  });

  it("SR-7 keeps the ISS-13634 Documents Name default on the grouped view", async () => {
    window.history.replaceState({}, "", "/org/documents?group=status");
    await mountDocumentsList();
    expect(
      screen.getByRole("button", { name: "Clear groups" })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(statusTrack()).toBe(`${MEASURED_STATUS_WIDTH_PX}px`)
    );
    expect(columnTrack("__leading__")).toBe(DOCUMENTS_NAME_TRACK);

    dragStatusBy(NARROW_STATUS_WIDTH_PX - MEASURED_STATUS_WIDTH_PX);
    await waitFor(() =>
      expect(statusTrack()).toBe(`${NARROW_STATUS_WIDTH_PX}px`)
    );

    expect(columnTrack("__leading__")).toBe(DOCUMENTS_NAME_TRACK);
  });
});
