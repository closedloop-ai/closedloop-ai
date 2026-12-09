import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import {
  ARTIFACT_STATUS_DETAIL,
  DISPLAYED_ARTIFACT_STATUS,
} from "@repo/api/src/types/artifact-status";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_DISPLAY_LABELS,
} from "@repo/api/src/types/artifact-status-display";
import { Priority } from "@repo/api/src/types/common";
import {
  DocumentStatus,
  DocumentType,
  IssueStatus,
} from "@repo/api/src/types/document";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import {
  type DocumentRowData,
  documentRowStatusEvidence,
} from "@repo/app/documents/lib/artifact-row-adapter";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  formatDateTime,
  formatMonthDay,
} from "@repo/app/shared/lib/date-utils";
import { UNASSIGNED_ASSIGNEE_LABEL } from "@repo/app/shared/lib/user-utils";
import { PRIORITY_LABEL_NONE } from "@repo/design-system/lib/priority-order";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { MyTasksKanban } from "../my-tasks-kanban";

const PAGE_QUERY_KEY = documentKeys.list({ assigneeId: "user-1" });

const RE_ASSIGNED_NAME = /Ada Lovelace/;
const RE_FALLBACK_INITIALS = /\bAL\b/;

const APPROVED_LANE =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.DocumentApproved];
const DONE_LANE =
  ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.Done];

const mutateMock = vi.fn();

let capturedDragEnd: ((event: DragEndEvent) => void) | undefined;
let capturedDragStart: ((event: DragStartEvent) => void) | undefined;

vi.mock("@dnd-kit/core", () => ({
  DndContext: ({
    children,
    onDragEnd,
    onDragStart,
  }: {
    children: React.ReactNode;
    onDragEnd: (event: DragEndEvent) => void;
    onDragStart: (event: DragStartEvent) => void;
  }) => {
    capturedDragEnd = onDragEnd;
    capturedDragStart = onDragStart;
    return <div>{children}</div>;
  },
  DragOverlay: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  MouseSensor: "MouseSensor",
  TouchSensor: "TouchSensor",
  useDraggable: () => ({
    attributes: {},
    isDragging: false,
    listeners: {},
    setNodeRef: () => {},
    transform: null,
  }),
  useDroppable: () => ({
    isOver: false,
    setNodeRef: () => {},
  }),
  useSensor: (sensor: unknown) => sensor,
  useSensors: (...sensors: unknown[]) => sensors,
}));

vi.mock("@repo/app/documents/hooks/use-documents", () => ({
  useUpdateDocument: () => ({ mutate: mutateMock }),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ orgSlug: "acme" }),
  usePathname: () => "/acme/my-artifacts",
  useRouter: () => ({
    back: vi.fn(),
    push: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
  useSearchParams: () => new URLSearchParams(),
}));

class MockResizeObserver {
  disconnect() {}
  observe() {}
  unobserve() {}
}

describe("MyTasksKanban", () => {
  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    mutateMock.mockReset();
    capturedDragEnd = undefined;
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test("places each artifact in the column its own status vocabulary maps to", () => {
    renderBoard([
      artifact({
        id: "a-draft",
        title: "Draft doc",
        status: DocumentStatus.Draft,
      }),
      artifact({
        id: "a-todo",
        title: "Todo issue",
        status: IssueStatus.Todo,
        type: DocumentType.Feature,
      }),
      artifact({
        id: "a-review-doc",
        title: "Doc in review",
        status: DocumentStatus.InReview,
      }),
      artifact({
        id: "a-blocked",
        title: "Blocked issue",
        status: IssueStatus.Blocked,
        type: DocumentType.Feature,
      }),
      artifact({
        id: "a-changes",
        title: "Changes requested doc",
        status: DocumentStatus.ChangesRequested,
      }),
      artifact({
        id: "a-approved",
        title: "Approved doc",
        status: DocumentStatus.Approved,
      }),
      artifact({
        id: "a-done",
        title: "Done issue",
        status: IssueStatus.Done,
        type: DocumentType.Feature,
      }),
    ]);

    expect(
      within(columnFor("Backlog")).getByText("Draft doc")
    ).toBeInTheDocument();
    expect(
      within(
        columnFor(
          ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.Todo]
        )
      ).getByText("Todo issue")
    ).toBeInTheDocument();
    expect(
      within(
        columnFor(
          ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.InReview]
        )
      ).getByText("Doc in review")
    ).toBeInTheDocument();
    expect(
      within(columnFor("Blocked / Changes")).getByText("Blocked issue")
    ).toBeInTheDocument();
    expect(
      within(columnFor("Blocked / Changes")).getByText("Changes requested doc")
    ).toBeInTheDocument();
    expect(
      within(columnFor(APPROVED_LANE)).getByText("Approved doc")
    ).toBeInTheDocument();
    expect(
      within(columnFor(DONE_LANE)).getByText("Done issue")
    ).toBeInTheDocument();
    expect(within(columnFor(DONE_LANE)).queryByText("Approved doc")).toBeNull();
  });

  test("writes a dropped Document the Document vocabulary's status for that column", () => {
    renderBoard([
      artifact({
        id: "a-1",
        title: "Doc in review",
        status: DocumentStatus.InReview,
      }),
    ]);

    capturedDragEnd?.(dragEvent("a-1", "backlog"));

    expect(mutateMock).toHaveBeenCalledTimes(1);
    expect(mutateMock.mock.calls[0][0]).toEqual({
      expectedStatus: DocumentStatus.InReview,
      id: "a-1",
      status: DocumentStatus.Draft,
      surface: ArtifactStatusEditSurface.Board,
    });
  });

  test("writes a dropped Feature the Issue vocabulary's status for the same column", () => {
    renderBoard([
      artifact({
        id: "a-1",
        title: "Todo issue",
        status: IssueStatus.Todo,
        type: DocumentType.Feature,
      }),
    ]);

    capturedDragEnd?.(dragEvent("a-1", "backlog"));

    expect(mutateMock).toHaveBeenCalledTimes(1);
    expect(mutateMock.mock.calls[0][0]).toEqual({
      expectedStatus: IssueStatus.Todo,
      id: "a-1",
      status: IssueStatus.Backlog,
      surface: ArtifactStatusEditSurface.Board,
    });
  });

  test("resolves a drop onto another card to that card's column", () => {
    renderBoard([
      artifact({ id: "a-1", title: "Draft doc", status: DocumentStatus.Draft }),
      artifact({
        id: "a-2",
        title: "Approved doc",
        status: DocumentStatus.Approved,
      }),
    ]);

    capturedDragEnd?.(dragEvent("a-1", "a-2"));

    expect(mutateMock.mock.calls[0][0]).toEqual({
      expectedStatus: DocumentStatus.Draft,
      id: "a-1",
      status: DocumentStatus.Approved,
      surface: ArtifactStatusEditSurface.Board,
    });
  });

  test("makes no write for a column with no target in the dragged type's vocabulary", () => {
    renderBoard([
      artifact({ id: "a-1", title: "Draft doc", status: DocumentStatus.Draft }),
    ]);

    capturedDragEnd?.(dragEvent("a-1", "done"));

    expect(mutateMock).not.toHaveBeenCalled();
  });

  test("makes no optimistic write when prior raw status evidence is blank", () => {
    renderBoard([
      artifact({
        id: "a-1",
        rawStatus: "",
        status: DocumentStatus.Draft,
        title: "Blank-evidence doc",
      }),
    ]);

    capturedDragEnd?.(dragEvent("a-1", "approved"));

    expect(mutateMock).not.toHaveBeenCalled();
  });

  test("updates retained status evidence before the optimistic write settles", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    queryClient.setQueryData(PAGE_QUERY_KEY, {
      items: [
        artifact({
          id: "a-1",
          rawStatus: DocumentStatus.Draft,
          title: "Draft doc",
          status: DocumentStatus.Draft,
        }),
      ],
      total: 7,
      limit: 50,
      offset: 0,
      hasMore: false,
    });

    renderBoard(
      [
        artifact({
          id: "a-1",
          rawStatus: DocumentStatus.Draft,
          title: "Draft doc",
          status: DocumentStatus.Draft,
        }),
      ],
      queryClient
    );

    capturedDragEnd?.(dragEvent("a-1", "approved"));

    const cached = queryClient.getQueryData(PAGE_QUERY_KEY) as {
      items: DocumentRowData[];
      total: number;
    };
    expect(cached.items[0].rawStatus).toBe(DocumentStatus.Approved);
    expect(cached.items[0].status).toBe(DocumentStatus.Approved);
    expect(documentRowStatusEvidence(cached.items[0])).toBe(
      DocumentStatus.Approved
    );
    expect(cached.total).toBe(7);
  });

  test("invalidates the list so a rejected move reverts instead of staying moved", () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");

    renderBoard(
      [
        artifact({
          id: "a-1",
          title: "Draft doc",
          status: DocumentStatus.Draft,
        }),
      ],
      queryClient
    );

    capturedDragEnd?.(dragEvent("a-1", "approved"));

    const onError = mutateMock.mock.calls[0][1]?.onError;
    expect(onError).toBeTypeOf("function");
    invalidateSpy.mockClear();
    onError(new Error("rejected"));
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: documentKeys.lists(),
    });
  });

  test("shows the signed-out prompt rather than an empty board when no assignee resolves", () => {
    renderBoard(
      [
        artifact({
          id: "a-1",
          title: "Draft doc",
          status: DocumentStatus.Draft,
        }),
      ],
      undefined,
      { assigneeId: null }
    );

    expect(
      screen.getByText("Sign in to see your assigned artifacts.")
    ).toBeInTheDocument();
    expect(screen.queryByText("Draft doc")).toBeNull();
  });

  test("names who each card is assigned to on its avatar", () => {
    renderBoard([
      artifact({
        assignee: {
          id: "user-1",
          email: "ada@example.com",
          firstName: "Ada",
          lastName: "Lovelace",
          avatarUrl: null,
        },
        assigneeId: "user-1",
        id: "a-assigned",
        status: DocumentStatus.Draft,
        title: "Assigned doc",
      }),
      artifact({
        id: "a-unassigned",
        status: DocumentStatus.Approved,
        title: "Unassigned doc",
      }),
    ]);

    const backlog = columnFor("Backlog");
    expect(
      within(backlog).getByRole("img", { name: "Ada Lovelace" })
    ).toBeInTheDocument();
    expect(within(backlog).queryByText("Ada Lovelace")).toBeNull();
    expect(
      within(backlog).getByRole("link", { name: RE_ASSIGNED_NAME })
    ).toBeInTheDocument();
    expect(
      within(backlog).queryByRole("link", { name: RE_FALLBACK_INITIALS })
    ).toBeNull();

    expect(
      within(columnFor("Approved")).getByRole("img", {
        name: UNASSIGNED_ASSIGNEE_LABEL,
      })
    ).toBeInTheDocument();
  });

  test("dates each card by month and day, with its exact time", () => {
    const updatedAt = new Date("2026-08-27T15:30:00.000Z");
    const { container } = renderBoard([
      artifact({ id: "dated", status: DocumentStatus.Draft, updatedAt }),
    ]);

    expect(container.querySelector("time")).toHaveAttribute(
      "datetime",
      updatedAt.toISOString()
    );
    expect(screen.getByText(formatMonthDay(updatedAt))).toBeInTheDocument();
    expect(screen.getByText(formatDateTime(updatedAt))).toHaveClass("sr-only");
  });

  describe("the priority chip", () => {
    test("stays absent for an artifact with no priority", () => {
      renderBoard([artifact({ id: "no-priority", priority: null })]);

      expect(screen.queryByText(PRIORITY_LABEL_NONE)).not.toBeInTheDocument();
    });

    test("labels a set priority", () => {
      renderBoard([artifact({ id: "urgent", priority: Priority.Urgent })]);

      expect(screen.getByText("Urgent")).toBeInTheDocument();
    });

    test("resolves the drag preview's priority chip too, not only the lane card", () => {
      renderBoard([
        artifact({
          id: "urgent",
          priority: Priority.Urgent,
          title: "Priority preview",
        }),
      ]);

      act(() => {
        capturedDragStart?.(dragStartEvent("urgent"));
      });

      expect(screen.getAllByText("Priority preview")).toHaveLength(2);
      expect(screen.getAllByText("Urgent")).toHaveLength(2);
      expect(screen.queryByText(Priority.Urgent)).toBeNull();
    });
  });
});

function columnFor(label: string): HTMLElement {
  const [heading] = screen.getAllByText(label);
  const column = heading?.closest("div.flex.min-h-0");
  if (!column) {
    throw new Error(`No column container found for "${label}"`);
  }
  return column as HTMLElement;
}

function dragEvent(activeId: string, overId: string): DragEndEvent {
  return {
    active: { id: activeId },
    over: { id: overId },
  } as unknown as DragEndEvent;
}

function dragStartEvent(activeId: string): DragStartEvent {
  return { active: { id: activeId } } as unknown as DragStartEvent;
}

function renderBoard(
  artifacts: DocumentRowData[],
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  }),
  overrides: { assigneeId?: string | null } = {}
) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <QueryClientProvider client={queryClient}>
        <MyTasksKanban
          artifacts={artifacts}
          assigneeId={
            overrides.assigneeId === undefined ? "user-1" : overrides.assigneeId
          }
          isLoading={false}
          isUserLoading={false}
          pageQueryKey={PAGE_QUERY_KEY}
        />
      </QueryClientProvider>
    </FeatureFlagAdapterProvider>
  );
}

function artifact(overrides: Partial<DocumentRowData>): DocumentRowData {
  return {
    id: "artifact-1",
    slug: "DOC-1",
    title: "Artifact",
    type: DocumentType.Doc,
    status: DocumentStatus.Draft,
    priority: null,
    assigneeId: null,
    assignee: null,
    createdAt: new Date("2026-01-01"),
    updatedAt: new Date("2026-01-02"),
    projectId: "project-1",
    sortOrder: 0,
    tags: [],
    project: null,
    ...overrides,
  } as DocumentRowData;
}
