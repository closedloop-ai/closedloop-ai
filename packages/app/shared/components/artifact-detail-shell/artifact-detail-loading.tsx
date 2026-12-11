"use client";

import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import type { ReactNode } from "react";
import { TabHistoryMode, useTabParam } from "../../hooks/use-tab-param";
import type { ArtifactDetailTab } from "../../lib/artifact-detail-tab";
import { DEFAULT_COMMENTS_WIDTH } from "../comments/use-comments-pane-state";
import "../paged-list-loading.css";
import { ArtifactCanvasPanel } from "./artifact-canvas-panel";
import {
  ArtifactDetailLoadingBody,
  CommentsLoadingRows,
} from "./artifact-detail-loading-body";
import { ArtifactDetailShell } from "./artifact-detail-shell";
import type { ArtifactDetailRouteConfig } from "./use-artifact-detail-tab-route";

export function ArtifactDetailLoading<Tab extends ArtifactDetailTab>({
  header,
  label,
  route,
  tabLabels,
}: {
  header?: ReactNode;
  label: string;
  route: ArtifactDetailRouteConfig<Tab>;
  tabLabels?: Readonly<Partial<Record<Tab, string>>>;
}) {
  const { tabs } = route;
  const { activeTab, setActiveTab } = useTabParam<Tab>({
    defaultTab: tabs[0],
    historyMode: TabHistoryMode.Push,
    tabAliases: route.aliases,
    validTabs: tabs,
  });
  const panel = (
    <ArtifactCanvasPanel label={label}>
      <ArtifactDetailLoadingBody />
    </ArtifactCanvasPanel>
  );
  const panels: Partial<Record<Tab, ReactNode>> = {};
  for (const tab of tabs) {
    panels[tab] = panel;
  }
  return (
    <div
      aria-busy="true"
      className="flex min-h-0 flex-1 list-loading-shimmer flex-col"
      data-slot="artifact-detail-loading"
    >
      <span aria-label={label} className="sr-only" role="status">
        {label}
      </span>
      {header === undefined ? <ArtifactDetailLoadingHeader /> : header}
      <ArtifactDetailShell
        activeTab={activeTab}
        comments={<ArtifactDetailLoadingComments />}
        onActiveTabChange={setActiveTab}
        panels={panels as Readonly<Record<Tab, ReactNode>>}
        tabLabels={tabLabels}
        tabs={tabs}
      />
    </div>
  );
}

function ArtifactDetailLoadingHeader() {
  return (
    <div
      aria-hidden="true"
      className="flex h-12 shrink-0 items-center gap-3 border-b px-4"
    >
      <Skeleton className="h-3 w-20" />
      <Skeleton className="h-3 w-48" />
    </div>
  );
}

function ArtifactDetailLoadingComments() {
  return (
    <aside
      aria-hidden="true"
      className="flex shrink-0 flex-col gap-4 border-l bg-background p-4 max-lg:hidden"
      style={{ width: DEFAULT_COMMENTS_WIDTH }}
    >
      <Skeleton className="h-3 w-24" />
      <CommentsLoadingRows />
      <Skeleton className="mt-auto h-20 w-full" />
    </aside>
  );
}
