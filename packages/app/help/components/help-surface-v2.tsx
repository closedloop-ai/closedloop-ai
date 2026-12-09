"use client";

import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { cn } from "@repo/design-system/lib/utils";
import { BookOpenIcon } from "lucide-react";
import { readNavGroups, readReaderPage } from "../lib/docs-help-payload-guard";
import { DocsHelpBundleStatus } from "../lib/docs-help-source";
import {
  HELP_SURFACE_V2_TEST_ID,
  HELP_SURFACE_V2_UNAVAILABLE_TEST_ID,
} from "../lib/docs-help-test-ids";
import { HELP_NAV_PANE_CHROME, HelpNavPane } from "./help-nav-pane";
import {
  HelpReader,
  HelpReaderLoading,
  HelpReaderMalformed,
  HelpReaderMissing,
  HelpReaderUnavailable,
} from "./help-reader";
import type { HelpSurfaceV2Props } from "./help-surface-v2-props";
import { ViewOnlineAction } from "./help-view-online-action";

export function HelpSurfaceV2({
  corpusCopy,
  source,
  slugifyHeading,
}: HelpSurfaceV2Props) {
  const { docsSiteUrl } = source;

  if (source.bundleStatus === DocsHelpBundleStatus.Loading) {
    return (
      <div
        aria-busy
        className="flex h-full min-h-0 w-full"
        data-testid={HELP_SURFACE_V2_TEST_ID}
      >
        <HelpSurfaceNavSkeleton />
        <HelpReaderLoading />
      </div>
    );
  }

  if (source.bundleStatus === DocsHelpBundleStatus.Unavailable) {
    return (
      <div
        className="flex h-full items-center justify-center p-6"
        data-testid={HELP_SURFACE_V2_TEST_ID}
      >
        <div data-testid={HELP_SURFACE_V2_UNAVAILABLE_TEST_ID}>
          <HelpBundleUnavailable
            detail={corpusCopy.corpusUnavailableDetail}
            docsSiteUrl={docsSiteUrl}
            title={corpusCopy.corpusUnavailableTitle}
          />
        </div>
      </div>
    );
  }

  const nav = readNavGroups(source.navGroups);

  return (
    <div
      className="flex h-full min-h-0 w-full"
      data-testid={HELP_SURFACE_V2_TEST_ID}
    >
      <HelpNavPane
        docsSiteUrl={docsSiteUrl}
        isSearching={source.isSearching}
        navEmptyDetail={corpusCopy.navEmptyDetail}
        navGroups={nav.groups}
        onSearchQueryChange={source.onSearchQueryChange}
        onSelect={source.selectPage}
        refusedGroups={nav.refusedGroups}
        searchFailed={source.searchFailed}
        searchHits={source.searchHits}
        searchQuery={source.searchQuery}
        selectedPath={source.selectedPath}
        treeUnreadable={nav.treeUnreadable}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <HelpSurfaceReaderPane
          docsSiteUrl={docsSiteUrl}
          onHeadingHandled={source.onHeadingHandled}
          page={source.page}
          pageMissingDetail={corpusCopy.pageMissingDetail}
          pendingHeadingSlug={source.pendingHeadingSlug}
          slugifyHeading={slugifyHeading}
        />
      </div>
    </div>
  );
}

function HelpSurfaceReaderPane({
  docsSiteUrl,
  onHeadingHandled,
  page,
  pageMissingDetail,
  pendingHeadingSlug,
  slugifyHeading,
}: Readonly<
  Pick<HelpSurfaceV2Props, "slugifyHeading"> & {
    docsSiteUrl: string;
    onHeadingHandled: () => void;
    page: HelpSurfaceV2Props["source"]["page"];
    pageMissingDetail: string;
    pendingHeadingSlug: string | null;
  }
>) {
  if (page.kind === "loading") {
    return <HelpReaderLoading />;
  }
  if (page.kind === "missing") {
    return (
      <HelpReaderMissing detail={pageMissingDetail} docsSiteUrl={docsSiteUrl} />
    );
  }
  if (page.kind === "error") {
    return <HelpReaderUnavailable docsSiteUrl={docsSiteUrl} />;
  }
  if (page.kind === "idle") {
    return null;
  }
  const readable = readReaderPage(page.page);
  if (readable === null) {
    return <HelpReaderMalformed docsSiteUrl={docsSiteUrl} />;
  }
  return (
    <HelpReader
      docsSiteUrl={docsSiteUrl}
      onHeadingHandled={onHeadingHandled}
      page={readable}
      pendingHeadingSlug={pendingHeadingSlug}
      slugifyHeading={slugifyHeading}
    />
  );
}

export function HelpBundleUnavailable({
  detail,
  docsSiteUrl,
  title,
}: Readonly<{ detail: string; docsSiteUrl: string; title: string }>) {
  return (
    <EmptyState
      action={<ViewOnlineAction docsSiteUrl={docsSiteUrl} />}
      description={`${detail} You can still read the latest docs online.`}
      icon={BookOpenIcon}
      title={title}
      titleAs="h1"
    />
  );
}

export function HelpSurfaceNavSkeleton() {
  return (
    <div
      aria-hidden
      className={cn(HELP_NAV_PANE_CHROME, "flex flex-col gap-2 p-3")}
    >
      <Skeleton className="mb-2 h-9 w-full" />
      {Array.from({ length: 8 }, (_, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static skeleton rows.
        <Skeleton className="h-6 w-full" key={index} />
      ))}
    </div>
  );
}
