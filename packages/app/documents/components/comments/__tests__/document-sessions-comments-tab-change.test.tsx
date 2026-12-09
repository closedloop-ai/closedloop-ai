import {
  CommentTargetType,
  type TraceTextAnchor,
} from "@repo/api/src/types/comment";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeThread } from "../../../../shared/components/comments/comments-pane.fixtures";
import type { CommentsPaneComposerRenderProps } from "../../../../shared/components/comments/comments-pane-composer";
import type { TraceCommentDraftTarget } from "../../../../shared/components/comments/sessions/comments-scope-model";
import { CommentsPaneOpenKey } from "../../../../shared/components/comments/use-comments-pane-state";
import { ArtifactDetailTab } from "../../../../shared/lib/artifact-detail-tab";
import type { DocumentSessionsTimelineComments } from "../use-document-sessions-comments";
import {
  DOCUMENT_ID,
  type DocumentCommentsSource,
  mentionComposer,
  renderDocumentPage,
  selectTab,
  TIMELINE_SESSION_ID,
} from "./document-comments-pane-harness";

const mocks = vi.hoisted(() => ({
  source: null as unknown,
  sessionsSelection: null as TraceCommentDraftTarget | null,
}));

vi.mock(
  "@repo/app/shared/comments/use-artifact-comments",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/comments/use-artifact-comments")
    >()),
    useHttpCommentsDataSource: () => mocks.source,
  })
);
vi.mock("@repo/app/users/components/org-mention-composer", () => ({
  renderOrgMentionPaneComposer: (props: CommentsPaneComposerRenderProps) =>
    mentionComposer(props),
}));
vi.mock("@repo/app/users/hooks/use-users", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/app/users/hooks/use-users")>()),
  useCurrentUser: () => ({
    data: { id: "user-1", organizationId: "org-1" },
    isLoading: false,
  }),
  useOrganizationUsers: () => ({ data: [] }),
}));
vi.mock("@repo/app/shared/hooks/use-artifact-collaborators", () => ({
  useArtifactCollaborators: () => ({ isPending: true }),
}));
vi.mock("@repo/collaboration/client/doc-sync-room", () => ({
  DocSyncRoom: ({ children }: { children: ReactNode }) => children,
  useDocSyncRoom: () => ({ room: null, failed: false }),
}));
vi.mock("@repo/collaboration/client/presence", () => ({
  InlinePresence: () => null,
}));
vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: () => null,
}));
vi.mock("../../collaborative-editor-body", () => ({
  CollaborativeEditorBody: () => null,
}));
vi.mock("../../editor/editable-document-title", () => ({
  EditableDocumentTitle: () => null,
}));
vi.mock("../../../hooks/use-document-version-signals", () => ({
  useDocumentVersionSignals: () => undefined,
}));
vi.mock("../../document-sessions-tab", () => ({
  DocumentSessionsTab: (props: {
    timelineComments?: DocumentSessionsTimelineComments;
  }) => <SessionsTimelineStandIn timelineComments={props.timelineComments} />,
}));
vi.mock("../../document-shell-activity", () => ({
  DocumentShellActivity: () => null,
}));

function renderDocument() {
  return renderDocumentPage((source) => {
    mocks.source = source;
  });
}

beforeEach(() => {
  mocks.sessionsSelection = null;
});

afterEach(() => {
  globalThis.localStorage.clear();
});

describe("a Sessions-rail write across a tab change (PLN-2250 D-5)", () => {
  it("stays pending through a visit to Details, so its draft is created once", async () => {
    mocks.sessionsSelection = selectionOn(DOCUMENT_TARGET);
    const { source } = renderDocument();

    await sendThenResendAcrossDetails(source);

    expect(source.createThread).toHaveBeenCalledOnce();
  });

  it("keeps a Session-thread write pending when the rail was open for this visit only", async () => {
    globalThis.localStorage.setItem(
      CommentsPaneOpenKey.DocumentSessions,
      "false"
    );
    mocks.sessionsSelection = selectionOn(SESSION_TARGET);
    const { source } = renderDocument();

    await sendThenResendAcrossDetails(source);

    expect(source.createThread).toHaveBeenCalledExactlyOnceWith(
      TIMELINE_SESSION_ID,
      expect.objectContaining({ body: DRAFT })
    );
  });
});

async function sendThenResendAcrossDetails(source: DocumentCommentsSource) {
  const held: Array<() => void> = [];
  source.createThread.mockImplementation(
    (artifactId, request) =>
      new Promise<CommentThreadDto>((resolve) => {
        held.push(() =>
          resolve(
            makeThread({ anchor: request.anchor, artifactId, id: "created" })
          )
        );
      })
  );
  await selectTab(ArtifactDetailTab.Sessions);
  await userEvent.type(
    await screen.findByRole("textbox", { name: SESSIONS_COMPOSER }),
    DRAFT
  );
  await userEvent.click(
    screen.getByRole("button", { name: `Send ${SESSIONS_COMPOSER}` })
  );
  await waitFor(() => expect(source.createThread).toHaveBeenCalledOnce());

  await selectTab(ArtifactDetailTab.Details);
  await selectTab(ArtifactDetailTab.Sessions);
  await screen.findByDisplayValue(DRAFT);
  await userEvent.click(
    screen.getByRole("button", { name: `Send ${SESSIONS_COMPOSER}` })
  );
  act(() => {
    for (const land of held) {
      land();
    }
  });

  await waitFor(() =>
    expect(
      screen.getByRole("textbox", { name: SESSIONS_COMPOSER })
    ).toHaveValue("")
  );
}

function SessionsTimelineStandIn({
  timelineComments,
}: {
  timelineComments?: DocumentSessionsTimelineComments;
}) {
  const onRenderedSessionsChange = timelineComments?.onRenderedSessionsChange;
  const onComposerTargetChange = timelineComments?.onComposerTargetChange;
  useEffect(() => {
    onRenderedSessionsChange?.({
      coverageNote: null,
      sessionIds: [TIMELINE_SESSION_ID],
    });
  }, [onRenderedSessionsChange]);
  useEffect(() => {
    if (mocks.sessionsSelection) {
      onComposerTargetChange?.(mocks.sessionsSelection);
    }
  }, [onComposerTargetChange]);
  return null;
}

function selectionOn(
  target: TraceCommentDraftTarget["target"]
): TraceCommentDraftTarget {
  return {
    anchor: { id: "selection", label: "Ran", trace: SELECTION },
    target,
  };
}

const SELECTION: TraceTextAnchor = {
  endOffset: 3,
  row: 7,
  selectedText: "Ran",
  sessionId: TIMELINE_SESSION_ID,
  sourceText: "Ran",
  startOffset: 0,
  traceId: "trace-1",
  turnId: "turn-7",
};
const DOCUMENT_TARGET: TraceCommentDraftTarget["target"] = {
  id: DOCUMENT_ID,
  type: CommentTargetType.Document,
};
const SESSION_TARGET: TraceCommentDraftTarget["target"] = {
  id: TIMELINE_SESSION_ID,
  type: CommentTargetType.Session,
};
const SESSIONS_COMPOSER = "Comment on Ran";
const DRAFT = "Once";
