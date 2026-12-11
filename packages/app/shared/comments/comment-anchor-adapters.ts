import type { TraceTextAnchor } from "@repo/api/src/types/comment";
import {
  type CommentAnchor,
  type CommentAnchorByKind,
  type CommentAnchorTrace,
  traceTextAnchorToCommentAnchor,
} from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import { selectionTextSelector } from "@repo/collaboration/client/comment-anchor-selection";
import { scrollToAnchor } from "@repo/collaboration/client/scroll-to-anchor";
import type { Editor } from "@tiptap/react";
import {
  anchorPreviewText,
  isAnchorRevealable,
} from "../components/comments/comments-pane-model";

export type ResolvedCommentAnchor = {
  label: string | null;
  linkOut: string | null;
};

export type CommentAnchorAdapter<
  Kind extends CommentAnchorKind = CommentAnchorKind,
> = {
  kind: Kind;
  capture: () => CommentAnchorByKind[Kind] | null;
  resolve: (
    anchor: CommentAnchorByKind[Kind],
    thread: CommentThreadDto
  ) => ResolvedCommentAnchor;
  reveal?: (
    anchor: CommentAnchorByKind[Kind],
    thread: CommentThreadDto
  ) => void;
};

export type AnyCommentAnchorAdapter = {
  [Kind in CommentAnchorKind]: CommentAnchorAdapter<Kind>;
}[CommentAnchorKind];

export type CommentAnchorRegistry = {
  revealableAnchorKinds: readonly CommentAnchorKind[];
  capture: (kind: CommentAnchorKind) => CommentAnchor | null;
  resolve: (thread: CommentThreadDto) => ResolvedCommentAnchor | null;
  reveal: (thread: CommentThreadDto) => boolean;
};

export function createCommentAnchorRegistry(
  adapters: readonly AnyCommentAnchorAdapter[]
): CommentAnchorRegistry {
  const byKind = new Map<CommentAnchorKind, AnyCommentAnchorAdapter>(
    adapters.map((adapter) => [adapter.kind, adapter])
  );
  const revealableAnchorKinds = adapters.flatMap((adapter) =>
    adapter.reveal ? [adapter.kind] : []
  );
  return {
    revealableAnchorKinds,
    capture: (kind) => byKind.get(kind)?.capture() ?? null,
    resolve: (thread) => {
      const anchor = thread.anchor;
      if (!anchor) {
        return null;
      }
      return withAdapter(byKind, anchor, (adapter, typed) =>
        adapter.resolve(typed, thread)
      );
    },
    reveal: (thread) => {
      const anchor = thread.anchor;
      if (!(anchor && isAnchorRevealable(thread, revealableAnchorKinds))) {
        return false;
      }
      return (
        withAdapter(byKind, anchor, (adapter, typed) => {
          adapter.reveal?.(typed, thread);
          return true;
        }) ?? false
      );
    },
  };
}

export function createArtifactAnchorAdapter(): CommentAnchorAdapter<
  typeof CommentAnchorKind.Artifact
> {
  return {
    kind: CommentAnchorKind.Artifact,
    capture: () => ({ kind: CommentAnchorKind.Artifact }),
    resolve: () => ({ label: null, linkOut: null }),
  };
}

export function createTraceAnchorAdapter({
  captureSelection,
  jumpToRow,
}: {
  captureSelection: () => TraceTextAnchor | null;
  jumpToRow: (row: number, anchor: CommentAnchorTrace) => void;
}): CommentAnchorAdapter<typeof CommentAnchorKind.Trace> {
  return {
    kind: CommentAnchorKind.Trace,
    capture: () => {
      const selection = captureSelection();
      return selection ? traceTextAnchorToCommentAnchor(selection) : null;
    },
    resolve: (anchor) => ({
      label: anchorPreviewText(anchor),
      linkOut: null,
    }),
    reveal: (anchor) => jumpToRow(anchor.row, anchor),
  };
}

export function createCodeAnchorAdapter(): CommentAnchorAdapter<
  typeof CommentAnchorKind.Code
> {
  return {
    kind: CommentAnchorKind.Code,
    capture: () => null,
    resolve: (anchor, thread) => ({
      label: anchorPreviewText(anchor),
      linkOut: thread.provider.linkOut ?? null,
    }),
  };
}

function withAdapter<Result>(
  byKind: ReadonlyMap<CommentAnchorKind, AnyCommentAnchorAdapter>,
  anchor: CommentAnchor,
  use: (adapter: CommentAnchorAdapter, anchor: CommentAnchor) => Result
): Result | null {
  const adapter = byKind.get(anchor.kind);
  return adapter ? use(adapter as CommentAnchorAdapter, anchor) : null;
}

export function createTextCommentAnchorAdapter({
  getEditor,
  documentVersion,
}: {
  getEditor: () => Editor | null;
  documentVersion: number;
}): CommentAnchorAdapter<typeof CommentAnchorKind.Text> {
  return {
    kind: CommentAnchorKind.Text,
    capture: () => {
      const editor = getEditor();
      const selector = editor ? selectionTextSelector(editor.state) : null;
      return selector
        ? { kind: CommentAnchorKind.Text, documentVersion, ...selector }
        : null;
    },
    resolve: (anchor) => ({ label: anchor.quote.exact, linkOut: null }),
    reveal: (_anchor, thread) => scrollToAnchor(thread.id),
  };
}
