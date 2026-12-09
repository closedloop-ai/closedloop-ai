"use client";

import type { ReactNode, Ref } from "react";
import { ARTIFACT_DETAIL_CONTENT_WIDTH_CLASS } from "./artifact-detail-shell";
import { ArtifactTab } from "./artifact-tab";

export function ArtifactCanvasPanel({
  children,
  fill = false,
  label,
  scrollRef,
}: {
  children: ReactNode;
  fill?: boolean;
  label: string;
  scrollRef?: Ref<HTMLElement>;
}) {
  return (
    <div
      className={`flex min-h-0 w-full ${ARTIFACT_DETAIL_CONTENT_WIDTH_CLASS} flex-1 flex-col`}
    >
      <ArtifactTab
        canvas={
          <div
            className={fill ? "flex min-h-0 flex-1 flex-col" : "px-5 pt-4 pb-6"}
          >
            {children}
          </div>
        }
        label={label}
        scrollRef={scrollRef}
      />
    </div>
  );
}
