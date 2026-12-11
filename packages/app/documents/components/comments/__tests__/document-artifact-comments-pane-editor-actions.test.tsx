// @vitest-environment jsdom
import type { CommentAnchorText } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import {
  CommentReactionEmoji,
  type CommentThreadDto,
} from "@repo/api/src/types/comment-thread-dto";
import type { ArtifactComments } from "@repo/app/shared/comments/use-artifact-comments";
import {
  reactionDescription,
  reactionListDescription,
} from "@repo/app/shared/components/comments/comment-control-labels";
import {
  capabilitiesFor,
  makeComment,
  makeThread,
} from "@repo/app/shared/components/comments/comments-pane.fixtures";
import type { CommentsPaneComposerRenderProps } from "@repo/app/shared/components/comments/comments-pane-composer";
import { CommentsPaneLoadStatus } from "@repo/app/shared/components/comments/comments-pane-model";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Editor, Node } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  comments: null as ArtifactComments | null,
  reactorName: undefined as ((userId: string) => string) | undefined,
  selection: null as Pick<CommentAnchorText, "quote" | "position"> | null,
}));

vi.mock("@repo/app/users/hooks/use-reactor-name", () => ({
  useReactorName: () => mocks.reactorName,
}));

vi.mock("@repo/app/users/hooks/use-users", () => ({
  useOrganizationUsers: () => ({ data: undefined }),
}));

vi.mock(
  "@repo/app/shared/comments/use-artifact-comments",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/app/shared/comments/use-artifact-comments")
    >()),
    useHttpCommentsDataSource: () => ({}),
    useArtifactComments: () => mocks.comments,
  })
);

vi.mock("@repo/collaboration/client/comment-anchor-selection", () => ({
  selectionTextSelector: () => mocks.selection,
}));

vi.mock("@repo/app/users/components/org-mention-composer", () => ({
  renderOrgMentionPaneComposer: (props: CommentsPaneComposerRenderProps) => (
    <div>
      <textarea aria-label={props.ariaLabel} readOnly value={props.value} />
      {props.onCancel ? (
        <button onClick={props.onCancel} type="button">
          {`cancel ${props.ariaLabel}`}
        </button>
      ) : null}
    </div>
  ),
}));

import {
  type UnifiedCommentSourceContextValue,
  UnifiedCommentSourceProvider,
  useUnifiedCommentSourceContext,
} from "../../feed-sidebar/sources/unified-comment-source-provider";
import { DocumentArtifactCommentsPane } from "../document-artifact-comments-pane";

const SELECTION = {
  quote: { exact: "quoted", prefix: "before ", suffix: " after" },
  position: { start: 7, end: 13 },
};
const probe: { context: UnifiedCommentSourceContextValue | null } = {
  context: null,
};
const editors: Editor[] = [];

function Probe() {
  probe.context = useUnifiedCommentSourceContext();
  return null;
}

function context(): UnifiedCommentSourceContextValue {
  if (!probe.context) {
    throw new Error("the provider has not rendered");
  }
  return probe.context;
}

function commentsWith(threads: CommentThreadDto[]): ArtifactComments {
  const write = vi.fn(() => Promise.resolve());
  return {
    artifactId: "doc-1",
    capabilities: capabilitiesFor(CommentPolicyKey.NativeDocument),
    threads,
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
}

function mountedEditor(): Editor {
  const element = document.createElement("div");
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      Node.create({ name: "doc", topNode: true, content: "block+" }),
      Node.create({
        name: "paragraph",
        group: "block",
        content: "inline*",
        parseHTML: () => [{ tag: "p" }],
        renderHTML: () => ["p", 0],
      }),
      Node.create({ name: "text", group: "inline" }),
    ],
    content: "<p>before quoted after</p>",
  });
  editors.push(editor);
  return editor;
}

function renderRail() {
  return render(railTree());
}

function railTree() {
  return (
    <NavigationProvider adapter={RAIL_NAVIGATION.adapter}>
      <UnifiedCommentSourceProvider
        documentId="doc-1"
        latestVersion={3}
        onShowComments={vi.fn()}
        organizationId="org-1"
        permalinkThreadId={undefined}
        revealInEditor={vi.fn()}
      >
        <Probe />
        <DocumentArtifactCommentsPane
          currentVersion={3}
          document={{ id: "doc-1", latestVersion: 3 }}
        />
      </UnifiedCommentSourceProvider>
    </NavigationProvider>
  );
}

const RAIL_NAVIGATION = createMemoryNavigation({
  initialPath: "/documents/doc-1",
});

const scrolled: Element[] = [];
const nativeScrollIntoView = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "scrollIntoView"
);

const artifactThread = (id: string) =>
  makeThread({ id, anchor: { kind: CommentAnchorKind.Artifact } });

beforeEach(() => {
  probe.context = null;
  mocks.reactorName = undefined;
  mocks.selection = null;
  mocks.comments = commentsWith([
    artifactThread("thread-a"),
    artifactThread("thread-b"),
  ]);
  scrolled.length = 0;
  Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
    scrolled.push(this);
  });
});

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }
  if (nativeScrollIntoView) {
    Object.defineProperty(
      Element.prototype,
      "scrollIntoView",
      nativeScrollIntoView
    );
  } else {
    Reflect.deleteProperty(Element.prototype, "scrollIntoView");
  }
});

const cardOf = (threadId: string) =>
  document.querySelector(`[data-thread-id="${threadId}"]`);

describe("the Artifact-tab comments rail, driven from the editor (C15 follow-ups, PLN-2250 T-4.2)", () => {
  it("scrolls a clicked mark's card into view again on a repeat click", () => {
    renderRail();
    act(() => context().selectThreadFromEditor("thread-b"));
    scrolled.length = 0;

    act(() => context().selectThreadFromEditor("thread-b"));

    expect(scrolled).toHaveLength(1);
    expect(scrolled[0]?.contains(cardOf("thread-b"))).toBe(true);
  });

  it("focuses the composer on Add Comment, and its Cancel returns the composer to the document", () => {
    renderRail();
    act(() => context().attachEditor(mountedEditor()));
    mocks.selection = SELECTION;

    act(() => context().commentOnSelection());

    const field = screen.getByRole("textbox", { name: "Comment on quoted" });
    expect(field).toHaveFocus();

    fireEvent.click(
      screen.getByRole("button", { name: "cancel Comment on quoted" })
    );

    expect(context().composerTarget).toEqual({
      anchor: { kind: CommentAnchorKind.Artifact },
    });
    expect(
      screen.getByRole("textbox", { name: "Add a comment" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "cancel Add a comment" })
    ).not.toBeInTheDocument();
  });

  it("hands the store's reaction and file writes to the cards", () => {
    renderRail();

    expect(context().callbacks.onToggleReaction).toBe(
      mocks.comments?.onToggleReaction
    );
    expect(context().callbacks.onOpenAttachment).toBe(
      mocks.comments?.onOpenAttachment
    );
    expect(context().callbacks.attachmentPreviewUrl).toBe(
      mocks.comments?.attachmentPreviewUrl
    );
  });

  it("names a reaction's people on its card from the users slice", async () => {
    const emoji = CommentReactionEmoji.ThumbsUp;
    mocks.reactorName = (userId) => (userId === "me" ? "you" : "Sam Park");
    mocks.comments = commentsWith([
      makeThread({
        id: "thread-r",
        anchor: { kind: CommentAnchorKind.Artifact },
        comments: [
          makeComment({
            body: "Root",
            reactions: [{ emoji, userIds: ["me", "sam"], viewerReacted: true }],
            threadId: "thread-r",
          }),
        ],
      }),
    ]);
    renderRail();

    fireEvent.focus(
      screen.getByRole("button", { name: reactionDescription(emoji, 2) })
    );

    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      reactionListDescription(["you", "Sam Park"], emoji)
    );
  });
});
