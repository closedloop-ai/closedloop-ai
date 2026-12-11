import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ArtifactDetailContentOnly } from "../../../shared/components/artifact-detail-shell/artifact-detail-content-only";
import type { UnifiedCommentSourceContextValue } from "../feed-sidebar/sources/unified-comment-source-provider";

type CapturedHostProps = {
  scrollMode?: string;
  value?: string;
  commentMarkExtension?: unknown;
  onEditorReady?: (editor: unknown) => void;
};

const mockRichTextEditorHost = vi.fn((_props: CapturedHostProps) => null);

type EditorUnifiedComments = Pick<
  UnifiedCommentSourceContextValue,
  | "openThreadIds"
  | "attachEditor"
  | "commentOnSelection"
  | "selectThreadFromEditor"
>;

const unifiedProbe = vi.hoisted(() => ({
  value: null as EditorUnifiedComments | null,
}));

const hostProbe = vi.hoisted(() => ({ editor: null as unknown }));

vi.mock("../feed-sidebar/sources/unified-comment-source-provider", () => ({
  useOptionalUnifiedCommentSourceContext: () => unifiedProbe.value,
}));

const markSetters = vi.hoisted(() => ({
  setOpenCommentThreads: vi.fn(),
  setCommentThreadSelectHandler: vi.fn(),
}));

vi.mock(
  "@repo/collaboration/client/comment-mark-interaction",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@repo/collaboration/client/comment-mark-interaction")
    >()),
    ...markSetters,
  })
);

type DocSyncToolbarProps = { editor: unknown; onAddComment?: () => void };
const mockDocSyncFloatingToolbar = vi.fn((_props: DocSyncToolbarProps) => null);

vi.mock("@repo/collaboration/client/doc-sync-floating-toolbar", () => ({
  DocSyncFloatingToolbar: (props: DocSyncToolbarProps) =>
    mockDocSyncFloatingToolbar(props),
}));

const mockRichTextToolbar = vi.fn(
  (_props: { onAddComment?: () => void }) => null
);

vi.mock("@repo/rich-text/rich-text-toolbar", () => ({
  RichTextToolbar: (props: { onAddComment?: () => void }) =>
    mockRichTextToolbar(props),
}));

vi.mock("../rich-text-editor-host", async () => {
  const { useEffect } = await import("react");
  return {
    RichTextEditorHost: (props: CapturedHostProps) => {
      const { onEditorReady } = props;
      useEffect(() => {
        if (hostProbe.editor) {
          onEditorReady?.(hostProbe.editor);
        }
      }, [onEditorReady]);
      return mockRichTextEditorHost(props);
    },
  };
});

import { CommentMarkInteraction } from "@repo/collaboration/client/comment-mark-interaction";
import { EditorWithAnchoredComments } from "../editor-with-anchored-comments";

const SCROLL_CONTAINER_SELECTOR =
  "[class*='overflow-y-auto'],[class*='overflow-y-scroll']";

function countScrollContainers(container: HTMLElement): number {
  return container.querySelectorAll(SCROLL_CONTAINER_SELECTOR).length;
}

const HIDE_LEADING_TITLE_HEADING_CLASS =
  "[&_.ProseMirror>h1:first-child]:hidden";

function renderEditor(readOnly: boolean, hideLeadingTitleHeading = false) {
  return render(
    <EditorWithAnchoredComments
      editorUsesRoomContent={false}
      hideLeadingTitleHeading={hideLeadingTitleHeading}
      onChange={() => undefined}
      readOnly={readOnly}
      value="Body copy."
    />
  );
}

function hasHideRule(container: HTMLElement): boolean {
  return Array.from(container.querySelectorAll("[class]")).some((node) =>
    node.classList.contains(HIDE_LEADING_TITLE_HEADING_CLASS)
  );
}

describe("EditorWithAnchoredComments scroll ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("declares no scroll container in read mode", () => {
    const { container } = renderEditor(true);

    expect(countScrollContainers(container)).toBe(0);
  });

  it("declares no scroll container in edit mode", () => {
    const { container } = renderEditor(false);

    expect(countScrollContainers(container)).toBe(0);
  });

  it("tells the editor host the page scrolls, so Tiptap adds no scroller of its own", () => {
    renderEditor(true);

    const props = mockRichTextEditorHost.mock.calls.at(-1)?.[0];
    expect(props?.scrollMode).toBe("outer");
  });
});

describe("EditorWithAnchoredComments leading title heading", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("hides the body's leading heading when the host says it repeats the title", () => {
    const { container } = renderEditor(true, true);

    expect(hasHideRule(container)).toBe(true);
  });

  it("hides nothing by default", () => {
    const { container } = renderEditor(true);

    expect(hasHideRule(container)).toBe(false);
  });

  it("passes the content through to the editor untouched either way", () => {
    renderEditor(true, true);

    const props = mockRichTextEditorHost.mock.calls.at(-1)?.[0];
    expect(props?.value).toBe("Body copy.");
  });
});

function editorWithRoom(editorUsesRoomContent: boolean) {
  return (
    <EditorWithAnchoredComments
      editorUsesRoomContent={editorUsesRoomContent}
      onChange={() => undefined}
      readOnly={false}
      value="Body copy."
    />
  );
}

function renderWithRoom(editorUsesRoomContent: boolean) {
  return render(editorWithRoom(editorUsesRoomContent));
}

describe("EditorWithAnchoredComments selection toolbar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("mounts the doc-sync selection toolbar for an editor bound to the room's draft", () => {
    renderWithRoom(true);

    expect(mockDocSyncFloatingToolbar).toHaveBeenCalled();
  });

  it("mounts no doc-sync selection toolbar for a plain editor", () => {
    renderWithRoom(false);

    expect(mockDocSyncFloatingToolbar).not.toHaveBeenCalled();
  });
});

const FAKE_EDITOR = { isDestroyed: false };

function unifiedComments(
  openThreadIds: ReadonlySet<string>
): EditorUnifiedComments {
  return {
    openThreadIds,
    attachEditor: vi.fn(),
    commentOnSelection: vi.fn(),
    selectThreadFromEditor: vi.fn(),
  };
}

describe("EditorWithAnchoredComments on the unified comments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    unifiedProbe.value = null;
    hostProbe.editor = null;
  });

  it("gives the editor the comment-mark interaction", () => {
    unifiedProbe.value = unifiedComments(new Set());
    renderWithRoom(true);

    expect(
      mockRichTextEditorHost.mock.calls.at(-1)?.[0].commentMarkExtension
    ).toBe(CommentMarkInteraction);
  });

  it("gives the editor no comment-mark interaction off the unified comments", () => {
    renderWithRoom(true);

    expect(
      mockRichTextEditorHost.mock.calls.at(-1)?.[0].commentMarkExtension
    ).toBeUndefined();
  });

  it("attaches the editor and keeps its open threads and click handler current", () => {
    hostProbe.editor = FAKE_EDITOR;
    const first = unifiedComments(new Set(["thread-a"]));
    unifiedProbe.value = first;

    const { rerender, unmount } = renderWithRoom(true);

    expect(first.attachEditor).toHaveBeenLastCalledWith(FAKE_EDITOR);
    expect(markSetters.setOpenCommentThreads).toHaveBeenLastCalledWith(
      FAKE_EDITOR,
      new Set(["thread-a"])
    );
    expect(markSetters.setCommentThreadSelectHandler).toHaveBeenLastCalledWith(
      FAKE_EDITOR,
      first.selectThreadFromEditor
    );

    unifiedProbe.value = { ...first, openThreadIds: new Set<string>() };
    rerender(editorWithRoom(true));
    expect(markSetters.setOpenCommentThreads).toHaveBeenLastCalledWith(
      FAKE_EDITOR,
      new Set()
    );

    unmount();
    expect(first.attachEditor).toHaveBeenLastCalledWith(null);
  });

  it("routes the toolbar's Add Comment to the unified composer", () => {
    const value = unifiedComments(new Set());
    unifiedProbe.value = value;
    renderWithRoom(true);

    expect(mockRichTextToolbar.mock.calls.at(-1)?.[0]).toMatchObject({
      onAddComment: value.commentOnSelection,
    });
  });

  it("routes the doc-sync selection toolbar's Comment control to the unified composer", () => {
    const value = unifiedComments(new Set());
    unifiedProbe.value = value;
    renderWithRoom(true);

    expect(mockDocSyncFloatingToolbar.mock.calls.at(-1)?.[0]).toMatchObject({
      onAddComment: value.commentOnSelection,
    });
  });

  it("gives the doc-sync selection toolbar no Comment control off the unified comments", () => {
    renderWithRoom(true);

    expect(
      mockDocSyncFloatingToolbar.mock.calls.at(-1)?.[0].onAddComment
    ).toBeUndefined();
  });

  it("gives the selection toolbar no Comment control inside the Inbox embed", () => {
    unifiedProbe.value = unifiedComments(new Set());
    render(
      <ArtifactDetailContentOnly>
        {editorWithRoom(true)}
      </ArtifactDetailContentOnly>
    );

    expect(
      mockDocSyncFloatingToolbar.mock.calls.at(-1)?.[0].onAddComment
    ).toBeUndefined();
  });
});
