import {
  COMMENT_MARK_ORPHAN_ATTRIBUTE,
  COMMENT_MARK_THREAD_ID_ATTRIBUTE,
  LiveblocksSchemaName,
} from "@repo/document-schema/liveblocks";
import { type Editor, Extension } from "@tiptap/core";
import { DOMSerializer, type Mark } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey } from "@tiptap/pm/state";
import type { EditorView, MarkView, ViewMutationRecord } from "@tiptap/pm/view";

export type CommentMarkInteractionOptions = {
  onSelectThread: (threadId: string) => void;
  openThreadIds: ReadonlySet<string>;
};

export const CommentMarkInteraction =
  Extension.create<CommentMarkInteractionOptions>({
    name: "commentMarkInteraction",

    addOptions() {
      return { onSelectThread: () => undefined, openThreadIds: new Set() };
    },

    addProseMirrorPlugins() {
      const { onSelectThread, openThreadIds } = this.options;
      return [
        new Plugin<CommentMarkInteractionOptions>({
          key: commentMarkInteractionKey,
          state: {
            init: () => ({ onSelectThread, openThreadIds }),
            apply: (tr, current) => {
              const replaced: Partial<CommentMarkInteractionOptions> | null =
                tr.getMeta(commentMarkInteractionKey) ?? null;
              return replaced === null ? current : { ...current, ...replaced };
            },
          },
          view: () => ({
            update: (view, prevState) => {
              const open = openThreads(view.state);
              if (open !== openThreads(prevState)) {
                syncHiddenMarks(view, open);
              }
            },
          }),
          props: {
            markViews: {
              [LiveblocksSchemaName.CommentMark]: hideableCommentMarkView,
            },
            handleDOMEvents: {
              click: (view, event) => {
                const threadId = clickedThreadId(view, event.target);
                if (threadId !== null) {
                  commentMarkInteractionKey
                    .getState(view.state)
                    ?.onSelectThread(threadId);
                }
                return false;
              },
            },
          },
        }),
      ];
    },
  });

export function setOpenCommentThreads(
  editor: Editor,
  openThreadIds: ReadonlySet<string>
): void {
  replaceInteraction(editor, { openThreadIds });
}

export function setCommentThreadSelectHandler(
  editor: Editor,
  onSelectThread: (threadId: string) => void
): void {
  replaceInteraction(editor, { onSelectThread });
}

const commentMarkInteractionKey = new PluginKey<CommentMarkInteractionOptions>(
  "commentMarkInteraction"
);

function replaceInteraction(
  editor: Editor,
  replaced: Partial<CommentMarkInteractionOptions>
): void {
  editor.view.dispatch(
    editor.state.tr.setMeta(commentMarkInteractionKey, replaced)
  );
}

function openThreads(state: EditorState): ReadonlySet<string> {
  return commentMarkInteractionKey.getState(state)?.openThreadIds ?? new Set();
}

function hideableCommentMarkView(
  mark: Mark,
  view: EditorView,
  inline: boolean
): MarkView {
  const toDOM = DOMSerializer.fromSchema(view.state.schema).marks[
    mark.type.name
  ];
  if (toDOM === undefined) {
    throw new Error("the comment mark's schema does not render it");
  }
  const { dom, contentDOM } = DOMSerializer.renderSpec(
    view.dom.ownerDocument,
    toDOM(mark, inline)
  );
  applyHidden(dom, openThreads(view.state));
  return {
    dom,
    contentDOM,
    ignoreMutation: (mutation: ViewMutationRecord) =>
      mutation.type === "attributes" &&
      mutation.target === dom &&
      mutation.attributeName === "data-hidden",
  };
}

function syncHiddenMarks(view: EditorView, open: ReadonlySet<string>): void {
  for (const mark of view.dom.querySelectorAll(
    `[${COMMENT_MARK_THREAD_ID_ATTRIBUTE}]`
  )) {
    applyHidden(mark, open);
  }
}

function applyHidden(mark: Element, open: ReadonlySet<string>): void {
  const threadId = mark.getAttribute(COMMENT_MARK_THREAD_ID_ATTRIBUTE);
  mark.toggleAttribute("data-hidden", !(threadId && open.has(threadId)));
}

function clickedThreadId(
  view: EditorView,
  target: EventTarget | null
): string | null {
  const open = openThreads(view.state);
  let element = target instanceof Element ? target : null;
  while (element !== null && element !== view.dom) {
    const threadId = element.getAttribute(COMMENT_MARK_THREAD_ID_ATTRIBUTE);
    if (
      threadId &&
      open.has(threadId) &&
      element.getAttribute(COMMENT_MARK_ORPHAN_ATTRIBUTE) !== "true"
    ) {
      return threadId;
    }
    element = element.parentElement;
  }
  return null;
}
