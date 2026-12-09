"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { toast } from "@repo/design-system/components/ui/sonner";
import { serializeEditorMarkdown } from "@repo/rich-text/serialize-editor-markdown";
import { useCallback, useEffect, useMemo, useState } from "react";
import { VERSION_PUBLISHED_TOAST } from "../lib/version-publish-copy";
import { useCreateDocumentVersion } from "./use-documents";
import { useResetLiveDraft } from "./use-reset-live-draft";

type UseArtifactContentConfig = {
  artifact: DocumentDetail;
  isLatestVersion: boolean;
  onVersionCreated?: (updatedArtifact: DocumentDetail) => void;
};

export function useDocumentContent(config: UseArtifactContentConfig) {
  const { artifact, isLatestVersion, onVersionCreated } = config;

  const createVersion = useCreateDocumentVersion(artifact.id);
  const resetLiveDraft = useResetLiveDraft(artifact.id);

  const [content, setContent] = useState(artifact.version.content ?? "");

  const isSaving = createVersion.isPending;
  const publishedContent = artifact.version.content;
  const editorCopyOfPublished = useMemo(
    () => lazyEditorCopy(publishedContent),
    [publishedContent]
  );
  const hasUnsavedChanges =
    content !== publishedContent &&
    (publishedContent == null || content !== editorCopyOfPublished());

  useEffect(
    function trackContentChanges() {
      setContent(artifact.version.content ?? "");
    },
    [artifact.version.content]
  );

  const saveContent = useCallback(
    (newContent?: string, resetRoom = false) => {
      if (newContent === undefined && !hasUnsavedChanges) {
        toast.info("No changes to publish");
        return;
      }

      createVersion.mutate(
        {
          content: newContent ?? content,
          resetRoom,
        },
        {
          onSuccess: (updatedArtifact) => {
            toast.success(VERSION_PUBLISHED_TOAST);
            onVersionCreated?.(updatedArtifact);
          },
        }
      );
    },
    [content, createVersion, hasUnsavedChanges, onVersionCreated]
  );

  const restoreVersion = useCallback(() => {
    const versionContent = artifact.version.content ?? "";
    if (!isLatestVersion) {
      saveContent(versionContent, true);
      return;
    }
    resetLiveDraft.mutate();
  }, [artifact.version.content, isLatestVersion, resetLiveDraft, saveContent]);

  return {
    content,
    updateContent: setContent,
    hasUnsavedChanges,

    saveContent,
    restoreVersion,
    isSaving,
  };
}

function lazyEditorCopy(markdown: string | null | undefined): () => string {
  let copy: string | undefined;
  return () => {
    copy ??= serializeEditorMarkdown(markdown ?? "");
    return copy;
  };
}
