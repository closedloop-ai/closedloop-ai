"use client";

import { CommentSurface, ThreadStatus } from "@repo/api/src/types/comment";
import type { CommentAnchorText } from "@repo/api/src/types/comment-anchor";
import { CommentAnchorKind } from "@repo/api/src/types/comment-anchor-kind";
import type { CollectionCapabilities } from "@repo/api/src/types/comment-capabilities";
import type { CommentThreadDto } from "@repo/api/src/types/comment-thread-dto";
import {
  createArtifactAnchorAdapter,
  createCommentAnchorRegistry,
  createTextCommentAnchorAdapter,
} from "@repo/app/shared/comments/comment-anchor-adapters";
import { useThreadSelectionBridge } from "@repo/app/shared/comments/thread-selection-bridge";
import {
  NO_COLLECTION_CAPABILITIES,
  useArtifactComments,
  useHttpCommentsDataSource,
} from "@repo/app/shared/comments/use-artifact-comments";
import type { CommentsPaneCallbacks } from "@repo/app/shared/components/comments/comments-pane-contract";
import {
  type CommentsPaneComposerTarget,
  type CommentsPaneDrafts,
  type CommentsPaneLoadState,
  CommentsPaneLoadStatus,
  isAnchorRevealable,
} from "@repo/app/shared/components/comments/comments-pane-model";
import { useCommentsPaneDrafts } from "@repo/app/shared/components/comments/use-comments-pane-drafts";
import type { Editor } from "@tiptap/react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

export type UnifiedCommentSourceContextValue = {
  threads: readonly CommentThreadDto[];
  loadState: CommentsPaneLoadState;
  capabilities: CollectionCapabilities;
  callbacks: CommentsPaneCallbacks;
  drafts: CommentsPaneDrafts;
  pendingDraftKeys: readonly string[];
  selectedThreadId: string | null;
  revealableAnchorKinds: readonly CommentAnchorKind[];
  composerTarget: CommentsPaneComposerTarget | null;
  composerFocusKey: string | null;
  cancelTextTarget: (() => void) | null;
  editorSelection: EditorThreadSelection | null;
  openThreadIds: ReadonlySet<string>;
  attachEditor: (editor: Editor | null) => void;
  commentOnSelection: () => void;
  selectThreadFromEditor: (threadId: string) => void;
};

const UnifiedCommentSourceContext =
  createContext<UnifiedCommentSourceContextValue | null>(null);

export type UnifiedCommentSourceProviderProps = {
  documentId: string;
  latestVersion: number;
  organizationId: string;
  onShowComments: () => void;
  revealInEditor: (reveal: () => void) => void;
  permalinkThreadId: string | undefined;
  children: ReactNode;
};

export function UnifiedCommentSourceProvider({
  documentId,
  latestVersion,
  organizationId,
  onShowComments,
  revealInEditor,
  permalinkThreadId,
  children,
}: Readonly<UnifiedCommentSourceProviderProps>) {
  const dataSource = useHttpCommentsDataSource();
  const comments = useArtifactComments(
    { id: documentId, surface: CommentSurface.DocumentDetail },
    { dataSource, organizationId }
  );
  const { drafts, onDraftChange } = useCommentsPaneDrafts(documentId);
  const [selectedThreadId, setSelectedThreadId] = useState<string | null>(null);
  const [textAnchor, setTextAnchor] = useState<CommentAnchorText | null>(null);
  const [captures, setCaptures] = useState(0);
  const [editorSelection, setEditorSelection] =
    useState<EditorThreadSelection | null>(null);
  if (textAnchor && textAnchor.documentVersion !== latestVersion) {
    setTextAnchor(null);
  }
  const editorRef = useRef<Editor | null>(null);
  const detachEditorRef = useRef<(() => void) | null>(null);
  const registry = useMemo(
    () =>
      createCommentAnchorRegistry([
        createArtifactAnchorAdapter(),
        createTextCommentAnchorAdapter({
          getEditor: () => editorRef.current,
          documentVersion: latestVersion,
        }),
      ]),
    [latestVersion]
  );
  const revealThread = useCallback(
    (thread: CommentThreadDto) => {
      setSelectedThreadId(thread.id);
      if (isAnchorRevealable(thread, registry.revealableAnchorKinds)) {
        revealInEditor(() => registry.reveal(thread));
      }
    },
    [registry, revealInEditor]
  );
  usePermalinkReveal(permalinkThreadId, comments, revealThread);
  const openThreadIds = useMemo(
    () =>
      new Set(
        comments.threads.flatMap((thread) =>
          thread.status === ThreadStatus.Open ? [thread.id] : []
        )
      ),
    [comments.threads]
  );
  const attachEditor = useCallback((editor: Editor | null) => {
    detachEditorRef.current?.();
    detachEditorRef.current = null;
    editorRef.current = editor;
    if (!editor) {
      return;
    }
    const clearOnCollapse = () => {
      if (editor.state.selection.empty) {
        setTextAnchor(null);
      }
    };
    editor.on("selectionUpdate", clearOnCollapse);
    detachEditorRef.current = () =>
      editor.off("selectionUpdate", clearOnCollapse);
  }, []);
  const commentOnSelection = useCallback(() => {
    const anchor = registry.capture(CommentAnchorKind.Text);
    if (anchor?.kind !== CommentAnchorKind.Text) {
      return;
    }
    setTextAnchor(anchor);
    setCaptures((count) => count + 1);
    onShowComments();
  }, [registry, onShowComments]);
  const reportThreadSelected = useThreadSelectionBridge();
  const selectThreadFromEditor = useCallback(
    (threadId: string) => {
      reportThreadSelected?.(threadId);
      setSelectedThreadId(threadId);
      setEditorSelection((previous) => ({
        threadId,
        sequence: (previous?.sequence ?? 0) + 1,
      }));
      onShowComments();
    },
    [onShowComments, reportThreadSelected]
  );
  const artifactAnchor = registry.capture(CommentAnchorKind.Artifact);
  let composerTarget: CommentsPaneComposerTarget | null = null;
  if (textAnchor) {
    composerTarget = { anchor: textAnchor, label: textAnchor.quote.exact };
  } else if (artifactAnchor) {
    composerTarget = { anchor: artifactAnchor };
  }

  const value: UnifiedCommentSourceContextValue = {
    threads: comments.threads,
    loadState: comments.loadState,
    capabilities: comments.capabilities ?? NO_COLLECTION_CAPABILITIES,
    callbacks: {
      onCreateThread: async (input) => {
        await comments.onCreateThread(input);
        setTextAnchor((current) => (current === input.anchor ? null : current));
      },
      onReply: comments.onReply,
      onEdit: comments.onEdit,
      onDelete: comments.onDelete,
      onResolve: comments.onResolve,
      onReopen: comments.onReopen,
      onRetrySync: comments.onRetrySync,
      onToggleReaction: comments.onToggleReaction,
      onOpenAttachment: comments.onOpenAttachment,
      attachmentPreviewUrl: comments.attachmentPreviewUrl,
      onRetryLoad: comments.onRetryLoad,
      onSelectThread: setSelectedThreadId,
      onRevealAnchor: revealThread,
      onDraftChange,
    },
    drafts,
    pendingDraftKeys: comments.pendingDraftKeys,
    selectedThreadId,
    revealableAnchorKinds: registry.revealableAnchorKinds,
    composerTarget,
    composerFocusKey: textAnchor ? `selection-${captures}` : null,
    cancelTextTarget: textAnchor ? () => setTextAnchor(null) : null,
    editorSelection,
    openThreadIds,
    attachEditor,
    commentOnSelection,
    selectThreadFromEditor,
  };

  return (
    <UnifiedCommentSourceContext.Provider value={value}>
      {children}
    </UnifiedCommentSourceContext.Provider>
  );
}

export function useUnifiedCommentSourceContext(): UnifiedCommentSourceContextValue {
  const value = useContext(UnifiedCommentSourceContext);
  if (!value) {
    throw new Error(
      "The unified comment source must be mounted inside UnifiedCommentSourceProvider."
    );
  }
  return value;
}

export function useOptionalUnifiedCommentSourceContext(): UnifiedCommentSourceContextValue | null {
  return useContext(UnifiedCommentSourceContext);
}

export type EditorThreadSelection = { threadId: string; sequence: number };

function usePermalinkReveal(
  permalinkThreadId: string | undefined,
  comments: {
    threads: readonly CommentThreadDto[];
    loadState: CommentsPaneLoadState;
  },
  revealThread: (thread: CommentThreadDto) => void
): void {
  const handledRef = useRef<string | null>(null);
  const { threads, loadState } = comments;
  useEffect(() => {
    if (!permalinkThreadId) {
      handledRef.current = null;
      return;
    }
    if (
      handledRef.current === permalinkThreadId ||
      loadState.status === CommentsPaneLoadStatus.Loading ||
      loadState.status === CommentsPaneLoadStatus.Error
    ) {
      return;
    }
    const thread = threads.find(({ id }) => id === permalinkThreadId);
    if (!thread) {
      return;
    }
    handledRef.current = permalinkThreadId;
    revealThread(thread);
  }, [permalinkThreadId, threads, loadState.status, revealThread]);
}
