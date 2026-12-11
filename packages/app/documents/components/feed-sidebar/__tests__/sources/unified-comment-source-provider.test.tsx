// @vitest-environment jsdom
import { CommentSurface, ThreadStatus } from "@repo/api/src/types/comment";
import type { CommentAnchorText } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import { CommentPolicyKey } from "@repo/api/src/types/comment-capabilities";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import type { ArtifactComments } from "@repo/app/shared/comments/use-artifact-comments";
import {
  capabilitiesFor,
  makeThread,
  traceAnchor,
} from "@repo/app/shared/components/comments/comments-pane.fixtures";
import {
  type CommentsPaneLoadState,
  CommentsPaneLoadStatus,
} from "@repo/app/shared/components/comments/comments-pane-model";
import { act, render } from "@testing-library/react";
import { Editor, Node } from "@tiptap/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  comments: null as ArtifactComments | null,
  selection: null as Pick<CommentAnchorText, "quote" | "position"> | null,
  scrollToAnchor: vi.fn(),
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

vi.mock("@repo/collaboration/client/scroll-to-anchor", () => ({
  scrollToAnchor: mocks.scrollToAnchor,
}));

import {
  type UnifiedCommentSourceContextValue,
  UnifiedCommentSourceProvider,
  useUnifiedCommentSourceContext,
} from "../../sources/unified-comment-source-provider";

const DOCUMENT_ID = "doc-1";
const LATEST_VERSION = 3;
const SELECTION = {
  quote: { exact: "quoted", prefix: "before ", suffix: " after" },
  position: { start: 7, end: 13 },
};
const TEXT_ANCHOR: CommentAnchorText = {
  kind: CommentAnchorKind.Text,
  documentVersion: LATEST_VERSION,
  ...SELECTION,
};
const editors: Editor[] = [];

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
    content: {
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [{ type: "text", text: "before quoted after" }],
        },
      ],
    },
  });
  editors.push(editor);
  return editor;
}

function commentsWith(
  threads: CommentThreadDto[],
  loadState: CommentsPaneLoadState = { status: CommentsPaneLoadStatus.Ready }
): ArtifactComments {
  const write = vi.fn(() => Promise.resolve());
  return {
    artifactId: DOCUMENT_ID,
    capabilities: capabilitiesFor(CommentPolicyKey.NativeDocument),
    threads,
    loadState,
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

const probe: { context: UnifiedCommentSourceContextValue | null } = {
  context: null,
};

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

const onShowComments = vi.fn();
const revealInEditor = vi.fn((reveal: () => void) => reveal());

function provider(
  permalinkThreadId?: string,
  latestVersion: number = LATEST_VERSION
) {
  return (
    <UnifiedCommentSourceProvider
      documentId={DOCUMENT_ID}
      latestVersion={latestVersion}
      onShowComments={onShowComments}
      organizationId="org-1"
      permalinkThreadId={permalinkThreadId}
      revealInEditor={revealInEditor}
    >
      <Probe />
    </UnifiedCommentSourceProvider>
  );
}

const textThread = (id: string, status: ThreadStatus = ThreadStatus.Open) =>
  makeThread({ id, anchor: TEXT_ANCHOR, status });

beforeEach(() => {
  vi.clearAllMocks();
  probe.context = null;
  mocks.comments = commentsWith([]);
  mocks.selection = null;
});

afterEach(() => {
  for (const editor of editors.splice(0)) {
    editor.destroy();
  }
  document.body.replaceChildren();
});

describe("UnifiedCommentSourceProvider, for the editor", () => {
  it("shows the marks of the open threads only", () => {
    mocks.comments = commentsWith([
      textThread("open"),
      textThread("resolved", ThreadStatus.Resolved),
    ]);
    render(provider());

    expect(context().openThreadIds).toEqual(new Set(["open"]));
  });

  it("Add Comment anchors the composer on the editor's selection, shows the rail, and the anchor is spent once its thread posts", async () => {
    mocks.selection = SELECTION;
    render(provider());
    act(() => context().attachEditor(mountedEditor()));

    act(() => context().commentOnSelection());

    expect(context().composerTarget).toEqual({
      anchor: TEXT_ANCHOR,
      label: "quoted",
    });
    expect(onShowComments).toHaveBeenCalledTimes(1);

    const anchor = context().composerTarget?.anchor;
    if (!anchor) {
      throw new Error("no composer target");
    }
    await act(() =>
      context().callbacks.onCreateThread?.({ anchor, body: "On this" })
    );

    expect(mocks.comments?.onCreateThread).toHaveBeenCalledWith({
      anchor: TEXT_ANCHOR,
      body: "On this",
    });
    expect(context().composerTarget).toEqual({
      anchor: { kind: CommentAnchorKind.Artifact },
    });
  });

  it("Add Comment without a selection, or without an editor, leaves the composer on the document", () => {
    render(provider());

    mocks.selection = SELECTION;
    act(() => context().commentOnSelection());
    mocks.selection = null;
    act(() => context().attachEditor(mountedEditor()));
    act(() => context().commentOnSelection());

    expect(context().composerTarget).toEqual({
      anchor: { kind: CommentAnchorKind.Artifact },
    });
    expect(onShowComments).not.toHaveBeenCalled();
  });

  it("Add Comment's anchor survives focus moving to the rail's composer and clears when the editor's selection collapses", () => {
    const editor = mountedEditor();
    render(provider());
    act(() => context().attachEditor(editor));
    act(() => {
      editor.commands.focus();
      editor.commands.setTextSelection({ from: 8, to: 14 });
    });
    mocks.selection = SELECTION;
    act(() => context().commentOnSelection());

    const composer = document.createElement("textarea");
    document.body.append(composer);
    act(() => composer.focus());

    expect(document.activeElement).toBe(composer);
    expect(editor.state.selection.empty).toBe(false);
    expect(context().composerTarget?.anchor).toEqual(TEXT_ANCHOR);

    act(() => {
      editor.commands.setTextSelection(3);
    });

    expect(context().composerTarget).toEqual({
      anchor: { kind: CommentAnchorKind.Artifact },
    });
  });

  it("a published version clears Add Comment's anchor", () => {
    const { rerender } = render(provider());
    act(() => context().attachEditor(mountedEditor()));
    mocks.selection = SELECTION;
    act(() => context().commentOnSelection());
    expect(context().composerTarget?.anchor).toEqual(TEXT_ANCHOR);

    rerender(provider(undefined, LATEST_VERSION + 1));

    expect(context().composerTarget).toEqual({
      anchor: { kind: CommentAnchorKind.Artifact },
    });
  });

  it("a clicked mark selects its thread and shows the rail", () => {
    render(provider());

    act(() => context().selectThreadFromEditor("thread-a"));

    expect(context().selectedThreadId).toBe("thread-a");
    expect(onShowComments).toHaveBeenCalledTimes(1);
  });

  it("gives each Add Comment a new focus key and a Cancel that drops its selection target", () => {
    render(provider());
    act(() => context().attachEditor(mountedEditor()));
    expect(context().composerFocusKey).toBeNull();
    expect(context().cancelTextTarget).toBeNull();

    mocks.selection = SELECTION;
    act(() => context().commentOnSelection());
    const first = context().composerFocusKey;
    act(() => context().commentOnSelection());

    expect(first).not.toBeNull();
    expect(context().composerFocusKey).not.toBeNull();
    expect(context().composerFocusKey).not.toBe(first);

    act(() => context().cancelTextTarget?.());

    expect(context().composerTarget).toEqual({
      anchor: { kind: CommentAnchorKind.Artifact },
    });
    expect(context().composerFocusKey).toBeNull();
    expect(context().cancelTextTarget).toBeNull();
  });

  it("a card's reveal selects the thread and reveals its mark through the registry, in the editor", () => {
    const thread = textThread("thread-a");
    mocks.comments = commentsWith([thread]);
    render(provider());

    act(() => context().callbacks.onRevealAnchor?.(thread));

    expect(context().selectedThreadId).toBe("thread-a");
    expect(revealInEditor).toHaveBeenCalledTimes(1);
    expect(mocks.scrollToAnchor).toHaveBeenCalledExactlyOnceWith("thread-a");
  });

  it("a document-level thread selects without a reveal in the editor", () => {
    const thread = makeThread({
      id: "thread-doc",
      anchor: { kind: CommentAnchorKind.Artifact },
    });
    mocks.comments = commentsWith([thread]);
    render(provider());

    act(() => context().callbacks.onRevealAnchor?.(thread));

    expect(context().selectedThreadId).toBe("thread-doc");
    expect(revealInEditor).not.toHaveBeenCalled();
  });
});

describe("UnifiedCommentSourceProvider, for a permalink", () => {
  it("selects and reveals the thread once the threads load, and only once", () => {
    mocks.comments = commentsWith([], {
      status: CommentsPaneLoadStatus.Loading,
    });
    const { rerender } = render(provider("thread-a"));
    expect(revealInEditor).not.toHaveBeenCalled();

    mocks.comments = commentsWith([textThread("thread-a")]);
    rerender(provider("thread-a"));
    expect(context().selectedThreadId).toBe("thread-a");
    expect(mocks.scrollToAnchor).toHaveBeenCalledExactlyOnceWith("thread-a");

    mocks.comments = commentsWith([
      textThread("thread-a"),
      textThread("thread-b"),
    ]);
    rerender(provider("thread-a"));
    expect(revealInEditor).toHaveBeenCalledTimes(1);
  });

  it("selects and reveals a thread that arrives after the threads loaded, once", () => {
    mocks.comments = commentsWith([textThread("thread-b")]);
    const { rerender } = render(provider("thread-a"));
    expect(context().selectedThreadId).toBeNull();
    expect(revealInEditor).not.toHaveBeenCalled();

    mocks.comments = commentsWith([
      textThread("thread-b"),
      textThread("thread-a"),
    ]);
    rerender(provider("thread-a"));
    expect(context().selectedThreadId).toBe("thread-a");
    expect(mocks.scrollToAnchor).toHaveBeenCalledExactlyOnceWith("thread-a");

    act(() => context().callbacks.onSelectThread?.("thread-b"));
    mocks.comments = commentsWith([
      textThread("thread-b"),
      textThread("thread-a"),
      textThread("thread-c"),
    ]);
    rerender(provider("thread-a"));
    expect(context().selectedThreadId).toBe("thread-b");
    expect(revealInEditor).toHaveBeenCalledTimes(1);
  });

  it("selects a timeline thread without a reveal in the editor", () => {
    mocks.comments = commentsWith([
      makeThread({
        id: "thread-t",
        anchor: traceAnchor("row text"),
        surface: CommentSurface.DocumentTimeline,
      }),
    ]);
    render(provider("thread-t"));

    expect(context().selectedThreadId).toBe("thread-t");
    expect(revealInEditor).not.toHaveBeenCalled();
  });

  it("leaves an id the unified store does not hold to the rail's missing-thread state", () => {
    mocks.comments = commentsWith([textThread("thread-a")]);
    const { rerender } = render(provider("th_liveblocks"));

    mocks.comments = commentsWith([
      textThread("thread-a"),
      textThread("thread-b"),
    ]);
    rerender(provider("th_liveblocks"));

    expect(context().selectedThreadId).toBeNull();
    expect(revealInEditor).not.toHaveBeenCalled();
  });
});
