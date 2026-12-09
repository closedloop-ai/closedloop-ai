"use client";

import type { DocumentDetail } from "@repo/api/src/types/document";
import { generateDocumentRoomId } from "@repo/collaboration/shared/room-utils";
import type { TiptapEditor } from "@repo/rich-text";
import { useCallback, useEffect, useRef, useState } from "react";

type UseEditorSessionConfig = {
  artifact: DocumentDetail;
  currentVersion: number;
  readinessArmed?: boolean;
};

export function useEditorSession(config: UseEditorSessionConfig) {
  const { artifact, currentVersion, readinessArmed = true } = config;

  const [isEditorReady, setIsEditorReady] = useState(false);
  const editorRef = useRef<TiptapEditor | null>(null);

  const [hasEditorReadyTimedOut, setHasEditorReadyTimedOut] = useState(false);
  useEffect(() => {
    if (isEditorReady || !readinessArmed) {
      setHasEditorReadyTimedOut(false);
      return;
    }
    const timer = setTimeout(
      () => setHasEditorReadyTimedOut(true),
      EDITOR_READY_TIMEOUT_MS
    );
    return () => clearTimeout(timer);
  }, [isEditorReady, readinessArmed]);

  const [readySessionVersion, setReadySessionVersion] =
    useState(currentVersion);
  if (readySessionVersion !== currentVersion) {
    setReadySessionVersion(currentVersion);
    setIsEditorReady(false);
    setHasEditorReadyTimedOut(false);
  }

  const isViewingHistorical = currentVersion !== artifact.latestVersion;

  const documentRoomId = artifact.slug
    ? generateDocumentRoomId(artifact.organizationId, artifact.slug)
    : null;

  const editorUsesRoomContent = !isViewingHistorical && !!documentRoomId;

  const handleEditorInstance = useCallback(
    (editor: TiptapEditor | null) => {
      editorRef.current = editor;

      if (editor !== null && !editorUsesRoomContent) {
        setIsEditorReady(true);
      }
    },
    [editorUsesRoomContent]
  );
  const handleEditorReady = useCallback(() => {
    setIsEditorReady(true);
  }, []);

  const setEditorContent = useCallback((content: string) => {
    editorRef.current?.resetContent(content);
  }, []);

  return {
    editor: editorRef.current,
    handleEditorInstance,
    isEditorReady,
    hasEditorReadyTimedOut,
    handleEditorReady,
    setEditorContent,
    isViewingHistorical,
    documentRoomId,
    editorUsesRoomContent,
  };
}

export const EDITOR_READY_TIMEOUT_MS = 20_000;
