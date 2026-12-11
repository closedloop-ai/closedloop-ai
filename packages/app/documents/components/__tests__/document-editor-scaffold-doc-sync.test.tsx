import type { DocumentDetail } from "@repo/api/src/types/document";
import { DocumentType } from "@repo/api/src/types/document";
import { generateDocumentRoomId } from "@repo/realtime-contract/document-room";
import { act, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import { EDITOR_READY_TIMEOUT_MS } from "../../hooks/use-editor-session";
import { DocumentEditorScaffold } from "../document-editor-scaffold";
import { EDITOR_LOAD_TIMEOUT_TITLE } from "../editor-body-load-failure";
import {
  EDITOR_LOADING_LABEL,
  editorLoaderClassName,
} from "../editor-body-status-region";

vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ isPending: true }),
}));

vi.mock(
  "@repo/app/shared/comments/use-artifact-comments",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@repo/app/shared/comments/use-artifact-comments")
      >();
    const { CommentsPaneLoadStatus } = await import(
      "@repo/app/shared/components/comments/comments-pane-model"
    );
    return {
      ...actual,
      useHttpCommentsDataSource: () => ({}),
      useArtifactComments: () => ({
        artifactId: "document-1",
        capabilities: null,
        threads: [],
        loadState: { status: CommentsPaneLoadStatus.Loading },
        pendingDraftKeys: [],
        onRetryLoad: () => undefined,
      }),
    };
  }
);

vi.mock("@repo/collaboration/client/doc-sync-room", async () => {
  const { createContext, useContext } = await import("react");
  const OnDocSyncContext = createContext(false);
  return {
    DocSyncRoom: ({
      children,
      roomId,
      readOnly,
    }: {
      children: ReactNode;
      roomId: string;
      readOnly: boolean;
    }) => (
      <OnDocSyncContext.Provider value={true}>
        <div
          data-read-only={String(readOnly)}
          data-room-id={roomId}
          data-testid="doc-sync-room"
        >
          {children}
        </div>
      </OnDocSyncContext.Provider>
    ),
    useDocSyncRoom: () =>
      useContext(OnDocSyncContext) ? { room: null, failed: false } : undefined,
  };
});
const mockInlinePresence = vi.fn(() => null);
vi.mock("@repo/collaboration/client/presence", () => ({
  InlinePresence: () => mockInlinePresence(),
}));
vi.mock("@repo/collaboration/client/scroll-to-anchor", () => ({
  scrollToAnchor: vi.fn(),
}));

type ToolbarProps = { onAddComment?: () => void };
const mockRichTextToolbar = vi.fn((_props: ToolbarProps) => null);

vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: (props: ToolbarProps) => mockRichTextToolbar(props),
}));
vi.mock("../collaborative-editor-body", () => ({
  CollaborativeEditorBody: () => <div data-testid="editor-body" />,
}));
vi.mock("../move-entity-dialog", () => ({
  MoveEntityDialog: () => null,
}));
vi.mock("../comments/document-artifact-comments-pane", () => ({
  DocumentArtifactCommentsPane: () => <div data-testid="comments-pane" />,
}));
vi.mock("../editor/editable-document-title", () => ({
  EditableDocumentTitle: () => null,
}));

const mockUseDocumentVersionSignals = vi.fn();

vi.mock("../../hooks/use-document-version-signals", () => ({
  useDocumentVersionSignals: (config: unknown) =>
    mockUseDocumentVersionSignals(config),
}));

const SIGNED_IN = {
  data: { id: "user-1", organizationId: "org-1" },
  isLoading: false,
};
const mockCurrentUser = vi.hoisted(() => ({
  value: undefined as
    | {
        data: { id: string; organizationId: string } | undefined;
        isLoading: boolean;
        isError?: boolean;
      }
    | undefined,
}));
vi.mock("../../../users/hooks/use-users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../users/hooks/use-users")>()),
  useCurrentUser: () => mockCurrentUser.value,
}));

const ROOM_ID = generateDocumentRoomId("org-1", "PRD-1");

describe("DocumentEditorScaffold on doc-sync", () => {
  beforeEach(() => {
    mockRichTextToolbar.mockClear();
    mockUseDocumentVersionSignals.mockClear();
    mockInlinePresence.mockClear();
    mockCurrentUser.value = SIGNED_IN;
  });

  test("listens for version signals on the document", () => {
    renderScaffold();

    expect(mockUseDocumentVersionSignals).toHaveBeenCalledWith({
      document: expect.objectContaining({
        id: "document-1",
        organizationId: "org-1",
      }),
      onRemoteVersionPublished: expect.any(Function),
    });
  });

  test("mounts a DocSyncRoom on the active room around the editor", () => {
    renderScaffold();

    const docSyncRoom = screen.getByTestId("doc-sync-room");
    expect(docSyncRoom).toHaveAttribute("data-room-id", ROOM_ID);
    expect(docSyncRoom).toHaveAttribute("data-read-only", "false");
    expect(docSyncRoom).toContainElement(screen.getByTestId("editor-body"));
    expect(screen.getByTestId("comments-pane")).toBeInTheDocument();
  });

  test("the toolbar adds a comment through the unified composer", () => {
    renderScaffold();

    expect(mockRichTextToolbar).toHaveBeenLastCalledWith(
      expect.objectContaining({ onAddComment: expect.any(Function) })
    );
  });

  test("mounts no room, no editor and nothing that reads one while the user is read", () => {
    mockCurrentUser.value = { data: undefined, isLoading: true };
    renderScaffold();

    expect(screen.queryByTestId("doc-sync-room")).toBeNull();
    expect(screen.queryByTestId("editor-body")).toBeNull();
    expect(mockInlinePresence).not.toHaveBeenCalled();
  });
});

describe("DocumentEditorScaffold readiness window while the user is read", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-10-15T00:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("shows the load failure at once and mounts no editor when the user cannot be read", () => {
    mockCurrentUser.value = {
      data: undefined,
      isLoading: false,
      isError: true,
    };
    renderScaffold();

    expect(screen.getByText(EDITOR_LOAD_TIMEOUT_TITLE)).toBeInTheDocument();
    expect(screen.queryByTestId("doc-sync-room")).toBeNull();
    expect(screen.queryByTestId("editor-body")).toBeNull();
  });

  test("stays loading past the window while the user is read, then opens the window once it settles", async () => {
    mockCurrentUser.value = { data: undefined, isLoading: true };
    const { rerender } = renderScaffold();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EDITOR_READY_TIMEOUT_MS + 5000);
    });
    expect(screen.queryByText(EDITOR_LOAD_TIMEOUT_TITLE)).toBeNull();
    expect(readLoaderClassName()).toBe(editorLoaderClassName(false));

    mockCurrentUser.value = SIGNED_IN;
    rerender(
      <AppCoreStoryProviders>{scaffoldElement()}</AppCoreStoryProviders>
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(EDITOR_READY_TIMEOUT_MS - 1000);
    });
    expect(screen.queryByText(EDITOR_LOAD_TIMEOUT_TITLE)).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(screen.getByText(EDITOR_LOAD_TIMEOUT_TITLE)).toBeInTheDocument();
  });
});

function readLoaderClassName(): string {
  return screen.getByRole("status", {
    hidden: true,
    name: EDITOR_LOADING_LABEL,
  }).className;
}

function renderScaffold() {
  return render(
    <AppCoreStoryProviders>{scaffoldElement()}</AppCoreStoryProviders>
  );
}

function scaffoldElement() {
  return (
    <DocumentEditorScaffold
      currentVersion={2}
      deleteDialogTitle="PRD"
      document={createDocumentDetail("# Body")}
      onVersionChange={vi.fn()}
    />
  );
}

function createDocumentDetail(content: string): DocumentDetail {
  const now = new Date("2026-10-15T00:00:00.000Z");
  return {
    id: "document-1",
    organizationId: "org-1",
    projectId: "project-1",
    type: DocumentType.Prd,
    title: "Doc-sync doc",
    slug: "PRD-1",
    fileName: null,
    status: "DRAFT",
    priority: "MEDIUM",
    latestVersion: 2,
    latestVersionContent: content,
    createdById: "user-1",
    createdBy: null,
    assigneeId: null,
    assignee: null,
    approverId: null,
    approver: null,
    repositorySnapshot: {
      createdAt: now.toISOString(),
      repositories: [],
      source: "none",
    },
    templateForType: null,
    sortOrder: null,
    createdAt: now,
    updatedAt: now,
    version: {
      id: "version-2",
      documentId: "document-1",
      version: 2,
      content,
      createdById: "user-1",
      createdAt: now,
    },
  };
}
