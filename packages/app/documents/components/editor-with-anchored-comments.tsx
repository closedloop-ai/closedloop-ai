"use client";

import { useArtifactDetailContentOnly } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-content-only";
import {
  CommentMarkInteraction,
  setCommentThreadSelectHandler,
  setOpenCommentThreads,
} from "@repo/collaboration/client/comment-mark-interaction";
import { DocSyncFloatingToolbar } from "@repo/collaboration/client/doc-sync-floating-toolbar";
import { cn } from "@repo/design-system/lib/utils";
import type { TiptapEditor } from "@repo/rich-text";
import { useEffect, useState } from "react";
import { DocumentRichTextToolbar } from "./document-rich-text-toolbar";
import {
  type UnifiedCommentSourceContextValue,
  useOptionalUnifiedCommentSourceContext,
} from "./feed-sidebar/sources/unified-comment-source-provider";
import { RichTextEditorHost } from "./rich-text-editor-host";

export type EditorWithAnchoredCommentsProps = {
  documentId?: string;
  value: string;
  onChange: (value: string) => void;
  externalToolbar?: boolean;
  headerContent?: React.ReactNode;
  editorUsesRoomContent: boolean;
  onEditorInstance?: (editor: TiptapEditor | null) => void;
  onContentReady?: () => void;
  placeholder?: string;
  readOnly?: boolean;
  hideLeadingTitleHeading?: boolean;
};

export function EditorWithAnchoredComments({
  documentId,
  value,
  onChange,
  externalToolbar = false,
  headerContent,
  editorUsesRoomContent,
  onEditorInstance,
  onContentReady,
  placeholder,
  readOnly,
  hideLeadingTitleHeading = false,
}: Readonly<EditorWithAnchoredCommentsProps>) {
  const [editor, setEditor] = useState<TiptapEditor | null>(null);
  const unifiedComments = useOptionalUnifiedCommentSourceContext();
  const contentOnly = useArtifactDetailContentOnly();
  useUnifiedCommentMarks(editor, unifiedComments);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {!(readOnly || externalToolbar) && (
        <DocumentRichTextToolbar
          editor={editor}
          onPasteMarkdown={(markdown) => editor?.resetContent(markdown)}
          readOnly={readOnly}
        />
      )}

      <div className="relative min-h-0 flex-1">
        <div className="relative flex min-w-0 items-stretch">
          <div className="relative mx-auto flex min-w-0 max-w-[900px] flex-1 flex-col">
            {headerContent}
            <div
              className={cn(
                "flex min-h-0 flex-1 flex-col",
                hideLeadingTitleHeading && HIDE_LEADING_TITLE_HEADING_CLASS
              )}
            >
              <RichTextEditorHost
                commentMarkExtension={
                  unifiedComments ? CommentMarkInteraction : undefined
                }
                documentId={documentId}
                editorUsesRoomContent={editorUsesRoomContent}
                externalToolbar
                onChange={onChange}
                onContentReady={onContentReady}
                onEditorReady={(editor) => {
                  setEditor(editor);
                  onEditorInstance?.(editor);
                }}
                placeholder={placeholder}
                readOnly={readOnly}
                scrollMode="outer"
                value={value}
              />
            </div>
          </div>

          {editorUsesRoomContent && (
            <DocSyncFloatingToolbar
              editor={editor}
              onAddComment={
                contentOnly ? undefined : unifiedComments?.commentOnSelection
              }
            />
          )}
        </div>
      </div>
    </div>
  );
}

const HIDE_LEADING_TITLE_HEADING_CLASS =
  "[&_.ProseMirror>h1:first-child]:hidden";

function useUnifiedCommentMarks(
  editor: TiptapEditor | null,
  unifiedComments: UnifiedCommentSourceContextValue | null
): void {
  const attachEditor = unifiedComments?.attachEditor;
  const openThreadIds = unifiedComments?.openThreadIds;
  const selectThread = unifiedComments?.selectThreadFromEditor;
  useEffect(() => {
    if (!attachEditor) {
      return;
    }
    attachEditor(editor);
    return () => attachEditor(null);
  }, [attachEditor, editor]);
  useEffect(() => {
    if (editor && !editor.isDestroyed && openThreadIds) {
      setOpenCommentThreads(editor, openThreadIds);
    }
  }, [editor, openThreadIds]);
  useEffect(() => {
    if (editor && !editor.isDestroyed && selectThread) {
      setCommentThreadSelectHandler(editor, selectThread);
    }
  }, [editor, selectThread]);
}
