"use client";

import { COMMENTS_RAIL_MIN_WIDTH } from "@repo/app/shared/components/comments/comments-pane-model";
import { CommentsRailShell } from "@repo/app/shared/components/comments/comments-rail-shell";
import type { ReactNode, RefObject } from "react";
import { BranchCommentsTab } from "./branch-comments-model";

export const BRANCH_COMMENTS_MIN_WIDTH = COMMENTS_RAIL_MIN_WIDTH;

export function BranchCommentsRail({
  activeTab,
  children,
  onClose,
  onWidthChange,
  open,
  returnFocusRef,
  width,
}: Readonly<{
  activeTab: BranchCommentsTab;
  children: ReactNode;
  onClose: () => void;
  onWidthChange: (width: number) => void;
  open: boolean;
  returnFocusRef: RefObject<HTMLElement | null>;
  width: number;
}>) {
  return (
    <CommentsRailShell
      description={
        activeTab === BranchCommentsTab.Details
          ? "Comments for the Branch details view."
          : "Comments for the Sessions and timeline view."
      }
      onClose={onClose}
      onWidthChange={onWidthChange}
      open={open}
      returnFocusRef={returnFocusRef}
      width={width}
    >
      {children}
    </CommentsRailShell>
  );
}
