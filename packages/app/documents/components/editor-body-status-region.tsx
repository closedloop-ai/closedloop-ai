"use client";

import { EditorBodyLoadFailure } from "@repo/app/documents/components/editor-body-load-failure";
import { useFeatureFlagGateOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { DOCUMENT_EDITOR_STABLE_LOADING_REGION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { useDocSyncRoom } from "@repo/collaboration/client/doc-sync-room";
import { Loader2Icon } from "lucide-react";
import { useRef } from "react";

export const EDITOR_LOADING_LABEL = "Loading editor";

type EditorBodyStatusRegionProps = {
  isEditorReady: boolean;
  hasTimedOut: boolean;
};

export function EditorBodyStatusRegion({
  isEditorReady,
  hasTimedOut,
}: Readonly<EditorBodyStatusRegionProps>) {
  const { enabled: gateEnabled, isReady: gateSettled } =
    useFeatureFlagGateOptional(
      DOCUMENT_EDITOR_STABLE_LOADING_REGION_FEATURE_FLAG_KEY
    );
  const latchedGate = useRef<boolean | null>(null);
  if (latchedGate.current === null && gateSettled) {
    latchedGate.current = gateEnabled;
  }
  const reservesContentHeight = latchedGate.current ?? false;
  const docSyncRoomFailed = useDocSyncRoom()?.failed ?? false;
  const hasGivenUpWaiting =
    !isEditorReady && (hasTimedOut || docSyncRoomFailed);
  return (
    <>
      <div
        aria-label={EDITOR_LOADING_LABEL}
        className={editorLoaderClassName(
          isEditorReady,
          hasGivenUpWaiting,
          reservesContentHeight
        )}
        role="status"
      >
        <Loader2Icon className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
      {hasGivenUpWaiting ? (
        <EditorBodyLoadFailure onRetry={reloadSurface} />
      ) : null}
    </>
  );
}

function reloadSurface(): void {
  globalThis.location.reload();
}

export function editorLoaderClassName(
  isEditorReady: boolean,
  hasGivenUpWaiting = false,
  reservesContentHeight = false
): string {
  if (isEditorReady || hasGivenUpWaiting) {
    return "hidden";
  }
  const heightClass = reservesContentHeight
    ? EDITOR_LOADER_RESERVED_HEIGHT_CLASS
    : EDITOR_LOADER_INERT_HEIGHT_CLASS;
  return `flex ${heightClass} items-center justify-center py-24`;
}

export function editorBodyClassName(
  isEditorReady: boolean
): string | undefined {
  if (!isEditorReady) {
    return "invisible h-0 overflow-hidden";
  }
  return undefined;
}

const EDITOR_LOADER_INERT_HEIGHT_CLASS = "flex-1";

const EDITOR_LOADER_RESERVED_HEIGHT_CLASS = "min-h-full";
