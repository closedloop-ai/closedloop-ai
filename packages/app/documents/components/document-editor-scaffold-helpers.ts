import type { DocumentDetail } from "@repo/api/src/types/document";

export function getLatestContentForAttachmentWarnings({
  currentVersion,
  document,
  isEditorReady,
  latestDraftContent,
}: {
  currentVersion: number;
  document: Pick<
    DocumentDetail,
    "latestVersion" | "latestVersionContent" | "version"
  >;
  isEditorReady: boolean;
  latestDraftContent: string;
}): string {
  if (currentVersion === document.latestVersion && isEditorReady) {
    return latestDraftContent;
  }

  return document.latestVersionContent ?? "";
}

export function resolveActiveRoomId({
  documentRoomId,
  isUserLoading,
  hasCurrentUser,
}: {
  documentRoomId: string | null;
  isUserLoading: boolean;
  hasCurrentUser: boolean;
}): string | null {
  const collaborationReady = !isUserLoading && hasCurrentUser;
  return collaborationReady ? documentRoomId : null;
}

export function getSelectedContentForAttachmentVisibility({
  currentVersion,
  document,
  hasEditorFailed,
  isEditorReady,
  latestDraftContent,
}: {
  currentVersion: number;
  document: Pick<DocumentDetail, "latestVersion" | "version">;
  hasEditorFailed: boolean;
  isEditorReady: boolean;
  latestDraftContent: string;
}): string {
  if (!isEditorReady) {
    return hasEditorFailed ? "" : (document.version.content ?? "");
  }
  if (currentVersion === document.latestVersion) {
    return latestDraftContent;
  }

  return document.version.content ?? "";
}
