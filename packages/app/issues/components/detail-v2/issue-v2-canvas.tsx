"use client";

import type { ArtifactLinkEndpoint } from "@repo/api/src/types/artifact";
import type { DocumentDetail } from "@repo/api/src/types/document";
import { useBranchDetailsRoute } from "@repo/app/branches/hooks/use-branch-details-route";
import { toArtifactActivityRows } from "@repo/app/documents/components/artifact-activity/artifact-activity-rows";
import { ArtifactCanvasToolbar } from "@repo/app/documents/components/artifact-canvas-toolbar";
import { useDocumentCommentHref } from "@repo/app/documents/components/comments/document-comments-model";
import type {
  ArtifactCanvasToolbarParts,
  ScaffoldSlotContext,
} from "@repo/app/documents/components/document-editor-scaffold-types";
import { DocumentDueDateValue } from "@repo/app/documents/components/document-shell-details-values";
import {
  artifactActivityFeedPagesRead,
  useArtifactActivityFeed,
} from "@repo/app/documents/hooks/use-artifact-activity-feed";
import {
  ISSUE_CANVAS_LINKS_READ,
  useResolvedArtifactLinks,
} from "@repo/app/documents/hooks/use-artifact-links";
import { getRouteForSlug } from "@repo/app/documents/lib/document-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo } from "react";
import { IssueParentLine } from "../issue-card/issue-parent-line";
import { IssueStatusStrip } from "../status-strip/issue-status-strip";
import {
  IssueActivitySummarySection,
  IssueBranchSection,
  IssueCanvasRegion,
  IssueSubIssuesSection,
} from "./issue-canvas-sections";
import {
  type IssueLinkHosts,
  issueLinkedWorkBranches,
  issueParent,
  issueSubIssueRows,
} from "./issue-v2-links";

export function IssueV2CanvasLead({
  ctx,
  toolbar,
}: Readonly<{
  ctx: ScaffoldSlotContext;
  toolbar: ArtifactCanvasToolbarParts;
}>) {
  const { document, metadata } = ctx;
  return (
    <ArtifactCanvasToolbar
      editBar={toolbar.editBar}
      editBarClassName={toolbar.editBarClassName}
      label={IssueCanvasRegion.Toolbar}
      left={
        <IssueStatusStrip
          dueDateEditor={<DocumentDueDateValue document={document} editable />}
          issueId={document.id}
          metadata={metadata}
          slug={document.slug}
        />
      }
      right={toolbar.right}
    />
  );
}

export function IssueV2CanvasParent({
  document,
}: Readonly<{ document: DocumentDetail }>) {
  const hosts = useIssueLinkHosts();
  const links = useIssueLinks(document.id);
  const parent = useMemo(
    () => issueParent(hosts, links.data ?? [], document.id),
    [hosts, links.data, document.id]
  );
  return parent ? <IssueParentLine parent={parent} /> : null;
}

export function IssueV2CanvasSections({
  document,
  onShowActivity,
}: Readonly<{ document: DocumentDetail; onShowActivity: () => void }>) {
  const hosts = useIssueLinkHosts();
  const links = useIssueLinks(document.id);
  const feed = useArtifactActivityFeed(document.id);
  const buildCommentHref = useDocumentCommentHref();
  const { fetchNextPage, hasNextPage, isFetchingNextPage, isError } = feed;
  const queryClient = useQueryClient();
  const pagesRead = artifactActivityFeedPagesRead(queryClient, document.id);
  const morePages = hasNextPage && pagesRead < MAX_ACTIVITY_SUMMARY_PAGES;
  useEffect(() => {
    if (
      hasNextPage &&
      pagesRead < MAX_ACTIVITY_SUMMARY_PAGES &&
      !isFetchingNextPage &&
      !isError
    ) {
      fetchNextPage().catch(() => undefined);
    }
  }, [fetchNextPage, hasNextPage, pagesRead, isFetchingNextPage, isError]);
  const subIssues = useMemo(
    () => issueSubIssueRows(hosts, links.data ?? [], document.id),
    [hosts, links.data, document.id]
  );
  const branches = useMemo(
    () => issueLinkedWorkBranches(hosts, links.data ?? [], document.id),
    [hosts, links.data, document.id]
  );
  const history = useMemo(
    () =>
      [
        ...toArtifactActivityRows({
          buildCommentHref,
          events: feed.data ?? [],
        }),
      ].reverse(),
    [buildCommentHref, feed.data]
  );
  return (
    <div className="mx-auto max-w-[900px] space-y-8 px-5 pt-6 pb-6">
      <IssueSubIssuesSection
        rows={subIssues}
        unavailable={links.isLoadingError}
      />
      {links.isSuccess || links.isError ? (
        <IssueBranchSection
          branches={branches}
          unavailable={links.isLoadingError}
        />
      ) : null}
      <IssueActivitySummarySection
        loading={!feed.isError && (feed.isPending || morePages)}
        onShowActivity={onShowActivity}
        rows={history}
        unavailable={feed.isLoadingError || feed.isFetchNextPageError}
      />
    </div>
  );
}

function useIssueLinks(issueId: string) {
  return useResolvedArtifactLinks(issueId, ISSUE_CANVAS_LINKS_READ);
}

function useIssueLinkHosts(): IssueLinkHosts {
  const orgPath = useOrgPath();
  const branchRoute = useBranchDetailsRoute();
  return useMemo(
    () => ({
      documentHref: (slug: string) => {
        const route = getRouteForSlug(slug);
        return route ? orgPath(route) : null;
      },
      branchHref: (endpoint: ArtifactLinkEndpoint) => {
        const route = branchRoute(endpoint);
        return route ? orgPath(route) : null;
      },
    }),
    [orgPath, branchRoute]
  );
}

const MAX_ACTIVITY_SUMMARY_PAGES = 20;
