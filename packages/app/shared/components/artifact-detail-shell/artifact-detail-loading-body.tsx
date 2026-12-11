"use client";

import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import "../paged-list-loading.css";

export function ArtifactDetailLoadingBody() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-2">
        {TOOLBAR_CHIP_WIDTHS.map((width) => (
          <Skeleton className={`h-7 ${width}`} key={width} />
        ))}
      </div>
      <Skeleton className="h-6 w-1/2" />
      <div className="flex flex-col gap-3">
        {BODY_LINE_WIDTHS.map((width, index) => (
          <Skeleton
            className={`h-3 ${width}`}
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed placeholder list
            key={index}
          />
        ))}
      </div>
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

const TOOLBAR_CHIP_WIDTHS = ["w-20", "w-28", "w-16", "w-24"];
const BODY_LINE_WIDTHS = ["w-full", "w-11/12", "w-4/5", "w-full", "w-2/3"];

export function CommentsLoadingRows() {
  return (
    <>
      {COMMENT_IDS.map((id) => (
        <div className="flex gap-3" key={id}>
          <Skeleton className="size-7 shrink-0 rounded-full" />
          <div className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
      ))}
    </>
  );
}

const COMMENT_IDS = ["comment-a", "comment-b"];
