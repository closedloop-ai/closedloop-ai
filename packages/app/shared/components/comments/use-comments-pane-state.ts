"use client";

import { useLocalStorageState } from "@repo/app/shared/hooks/use-local-storage-state";
import { booleanOrFallback } from "@repo/app/shared/lib/local-storage-validators";
import { useMediaQuery } from "@repo/design-system/hooks/use-media-query";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import {
  COMMENTS_NARROW_QUERY,
  clampCommentsRailWidth,
} from "./comments-pane-model";

export const CommentsPaneOpenKey = {
  Session: "sessions:comments-pane:open",
  BranchArtifact: "branches:comments-pane:artifact:open",
  BranchSessions: "branches:comments-pane:sessions:open",
  DocumentArtifact: "documents:comments-pane:artifact:open",
  DocumentSessions: "documents:comments-pane:sessions:open",
} as const;
export type CommentsPaneOpenKey =
  (typeof CommentsPaneOpenKey)[keyof typeof CommentsPaneOpenKey];

export const CommentsPaneWidthKey = {
  Session: "sessions:comments-pane:width",
  BranchArtifact: "branches:comments-pane:artifact:width",
  BranchSessions: "branches:comments-pane:sessions:width",
  DocumentArtifact: "documents:comments-pane:artifact:width",
  DocumentSessions: "documents:comments-pane:sessions:width",
} as const;
export type CommentsPaneWidthKey =
  (typeof CommentsPaneWidthKey)[keyof typeof CommentsPaneWidthKey];

export function commentsPaneWidthOrFallback(
  value: unknown,
  fallback: number
): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? clampCommentsRailWidth(value)
    : fallback;
}

const transientByKey = new Map<CommentsPaneOpenKey, boolean>();
const transientListeners = new Set<() => void>();

function writeTransient(key: CommentsPaneOpenKey, value: boolean | null) {
  if ((transientByKey.get(key) ?? null) === value) {
    return;
  }
  if (value === null) {
    transientByKey.delete(key);
  } else {
    transientByKey.set(key, value);
  }
  for (const listener of transientListeners) {
    listener();
  }
}

function subscribeTransient(listener: () => void) {
  transientListeners.add(listener);
  return () => {
    transientListeners.delete(listener);
  };
}

export function showCommentsPaneTransiently(key: CommentsPaneOpenKey) {
  writeTransient(key, true);
}

export function useCommentsPaneVisibility(key: CommentsPaneOpenKey) {
  const [saved, setSaved] = useLocalStorageState(key, true, booleanOrFallback);
  const transient = useSyncExternalStore(
    subscribeTransient,
    () => transientByKey.get(key) ?? null,
    () => null
  );
  const narrow = useMediaQuery(COMMENTS_NARROW_QUERY);
  const setOpen = useCallback(
    (open: boolean) => {
      setSaved(open);
      writeTransient(key, narrow || !isSavedAs(key, open) ? open : null);
    },
    [key, narrow, setSaved]
  );
  const showTransiently = useCallback(
    () => showCommentsPaneTransiently(key),
    [key]
  );
  const hideTransiently = useCallback(() => writeTransient(key, false), [key]);
  return {
    hideTransiently,
    open: transient ?? (saved && !narrow),
    setOpen,
    showTransiently,
  };
}

export function useEndCommentsPaneTransient(
  key: CommentsPaneOpenKey,
  identity: string | null
) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: `identity` is the trigger; a new entity ends the reveal.
  useEffect(() => () => writeTransient(key, null), [key, identity]);
}

export function useCommentsPaneWidth(
  key: CommentsPaneWidthKey,
  defaultWidth: number
) {
  const [saved, setSaved] = useLocalStorageState(
    key,
    defaultWidth,
    commentsPaneWidthOrFallback
  );
  const [live, setLiveWidth] = useState<number | null>(null);
  const commitWidth = useCallback(
    (width: number) => {
      setSaved(clampCommentsRailWidth(width));
      setLiveWidth(null);
    },
    [setSaved]
  );
  return { commitWidth, setLiveWidth, width: live ?? saved };
}

function isSavedAs(key: CommentsPaneOpenKey, open: boolean): boolean {
  try {
    return globalThis.localStorage.getItem(key) === JSON.stringify(open);
  } catch {
    return false;
  }
}

export const DEFAULT_COMMENTS_WIDTH = 340;
