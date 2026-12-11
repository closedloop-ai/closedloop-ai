// @vitest-environment jsdom
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import type { ArtifactComments } from "@repo/app/shared/comments/use-artifact-comments";
import { capabilitiesFor } from "@repo/app/shared/components/comments/comments-pane.fixtures";
import { CommentsPaneLoadStatus } from "@repo/app/shared/components/comments/comments-pane-model";
import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { DocumentEditorRooms } from "../document-editor-rooms";
import {
  type UnifiedCommentSourceContextValue,
  useUnifiedCommentSourceContext,
} from "../feed-sidebar/sources/unified-comment-source-provider";

vi.mock("@repo/collaboration/client/doc-sync-room", () => ({
  DocSyncRoom: ({ children }: { children: ReactNode }) => children,
}));

vi.mock(
  "@repo/app/shared/comments/use-artifact-comments",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/comments/use-artifact-comments")
    >()),
    useHttpCommentsDataSource: () => ({}),
    useArtifactComments: (): ArtifactComments => {
      const write = vi.fn(() => Promise.resolve());
      return {
        artifactId: "doc",
        capabilities: capabilitiesFor(CommentPolicyKey.NativeDocument),
        threads: [],
        loadState: { status: CommentsPaneLoadStatus.Ready },
        pendingDraftKeys: [],
        readFailed: false,
        onRetryLoad: vi.fn(),
        onCreateThread: write,
        onReply: write,
        onEdit: write,
        onDelete: write,
        onResolve: write,
        onReopen: write,
        onRetrySync: write,
        onToggleReaction: write,
        onOpenAttachment: write,
        attachmentPreviewUrl: vi.fn(),
      };
    },
  })
);

const probe: { context: UnifiedCommentSourceContextValue | null } = {
  context: null,
};

function Probe() {
  probe.context = useUnifiedCommentSourceContext();
  return null;
}

function rooms(documentId: string) {
  return (
    <DocumentEditorRooms
      readOnly={false}
      roomId={`room-${documentId}`}
      unifiedComments={{
        documentId,
        latestVersion: 1,
        onShowComments: vi.fn(),
        organizationId: "org-1",
        permalinkThreadId: undefined,
        revealInEditor: vi.fn(),
      }}
    >
      <Probe />
    </DocumentEditorRooms>
  );
}

describe("DocumentEditorRooms", () => {
  it("drops the selected thread when the document changes, and keeps it while it does not", () => {
    const view = render(rooms("doc-a"));
    act(() => probe.context?.selectThreadFromEditor("thread-a"));

    view.rerender(rooms("doc-a"));
    expect(probe.context?.selectedThreadId).toBe("thread-a");

    view.rerender(rooms("doc-b"));
    expect(probe.context?.selectedThreadId).toBeNull();
  });
});
