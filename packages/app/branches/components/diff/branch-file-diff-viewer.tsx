"use client";

import type { BranchViewFileDiff } from "@repo/api/src/types/branch-view";
import { BRANCH_FILE_DIFF_CLASS } from "@repo/api/src/types/desktop-session-replay-pilot";
import { DetailLoadingSkeleton } from "@repo/app/shared/components/detail-state-shell";
import { ScrollArea } from "@repo/design-system/components/ui/scroll-area";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { useTheme } from "next-themes";
import { type ReactNode, useEffect, useState } from "react";
import ReactDiffViewer, {
  DiffMethod,
  type ReactDiffViewerProps,
} from "react-diff-viewer-continued";
import { BRANCH_FILE_DIFF_LOADING_LABEL } from "../../lib/branches-list-loading-labels";
import { branchDiffViewerStyles } from "./branch-diff-viewer-theme";

export type BranchFileDiffViewerProps = {
  diffData: BranchViewFileDiff | undefined;
  diffError: unknown;
  isDiffLoading: boolean;
  className?: string;
  binaryFallback?: ReactNode;
  errorFallback?: ReactNode;
  leadingContent?: ReactNode;
  loadingFallback?: ReactNode;
  scrollAreaClassName?: string;
  viewerProps?: Partial<ReactDiffViewerProps>;
};

export function BranchFileDiffViewer({
  binaryFallback,
  className,
  diffData,
  diffError,
  errorFallback,
  isDiffLoading,
  leadingContent,
  loadingFallback,
  scrollAreaClassName,
  viewerProps,
}: BranchFileDiffViewerProps) {
  const { resolvedTheme } = useTheme();
  const isDark = resolvedTheme === "dark";
  const responsiveSplitView = useResponsiveDiffSplitView();

  if (isDiffLoading) {
    if (loadingFallback) {
      return loadingFallback;
    }
    return (
      <DetailLoadingSkeleton
        className={className ?? "grid gap-2 p-3 sm:grid-cols-2"}
        label={BRANCH_FILE_DIFF_LOADING_LABEL}
      >
        {DIFF_SIDE_IDS.map((side) => (
          <div className="flex flex-col gap-2" key={side}>
            {DIFF_LINE_WIDTHS.map((width, index) => (
              <Skeleton
                className={`h-3 ${width}`}
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed placeholder list
                key={index}
              />
            ))}
          </div>
        ))}
      </DetailLoadingSkeleton>
    );
  }

  if (diffError) {
    if (errorFallback) {
      return errorFallback;
    }
    return (
      <p className="p-3 text-muted-foreground text-xs">
        Failed to load this file diff.
      </p>
    );
  }

  if (diffData?.isBinary) {
    if (binaryFallback) {
      return binaryFallback;
    }
    return (
      <p className="p-3 text-muted-foreground text-xs">
        Binary file diff not shown.
      </p>
    );
  }

  const {
    newValue: _newValue,
    oldValue: _oldValue,
    splitView: _splitView,
    useDarkTheme: _useDarkTheme,
    ...restViewerProps
  } = viewerProps ?? {};
  const splitView = viewerProps?.splitView ?? responsiveSplitView;

  return (
    <ScrollArea className={scrollAreaClassName ?? className ?? "max-h-[32rem]"}>
      {leadingContent}
      <div className={BRANCH_FILE_DIFF_CLASS}>
        <ReactDiffViewer
          compareMethod={DiffMethod.WORDS}
          hideLineNumbers={false}
          newValue={diffData?.newContent ?? ""}
          oldValue={diffData?.oldContent ?? ""}
          {...restViewerProps}
          splitView={splitView}
          styles={viewerProps?.styles ?? branchDiffViewerStyles}
          useDarkTheme={isDark}
        />
      </div>
    </ScrollArea>
  );
}

function useResponsiveDiffSplitView() {
  const [splitView, setSplitView] = useState(true);

  useEffect(() => {
    if (globalThis.window === undefined || !globalThis.window.matchMedia) {
      return;
    }
    const mediaQuery = globalThis.window.matchMedia(NARROW_DIFF_MEDIA_QUERY);
    const updateSplitView = () => setSplitView(!mediaQuery.matches);

    updateSplitView();
    mediaQuery.addEventListener("change", updateSplitView);
    return () => mediaQuery.removeEventListener("change", updateSplitView);
  }, []);

  return splitView;
}

const NARROW_DIFF_MEDIA_QUERY = "(max-width: 640px)";

const DIFF_SIDE_IDS = ["before", "after"];
const DIFF_LINE_WIDTHS = ["w-3/4", "w-1/2", "w-5/6", "w-2/3", "w-1/3"];
