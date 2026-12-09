import { HelpNavPane } from "@repo/app/help/components/help-nav-pane";
import {
  HelpReader,
  HelpReaderLoading,
  HelpReaderMalformed,
  HelpReaderMissing,
  HelpReaderUnavailable,
} from "@repo/app/help/components/help-reader";
import {
  HelpBundleUnavailable,
  HelpSurfaceNavSkeleton,
} from "@repo/app/help/components/help-surface-v2";
import {
  readNavGroups,
  readReaderPage,
} from "@repo/app/help/lib/docs-help-payload-guard";
import { DocsHelpBundleStatus } from "@repo/app/help/lib/docs-help-source";
import { DEFAULT_DOCS_SITE_URL } from "../../../shared/docs-help-contract";
import { DESKTOP_DOCS_CORPUS_COPY } from "./desktop-docs-corpus-copy";
import { slugifyHeading } from "./help-slug";
import { useDocsHelp } from "./use-docs-help";
import { useHelpDeepLinkTarget } from "./use-help-deep-link-target";

export function HelpLegacyBody() {
  const initialTarget = useHelpDeepLinkTarget();

  const {
    bundleState,
    status,
    navGroups,
    selectedPath,
    pageState,
    selectPage,
    pendingHeadingSlug,
    clearPendingHeadingSlug,
    searchQuery,
    setSearchQuery,
    searchHits,
    isSearching,
    searchFailed,
  } = useDocsHelp({ initialTarget });

  const docsSiteUrl = status?.docsSiteUrl ?? DEFAULT_DOCS_SITE_URL;
  const nav = readNavGroups(navGroups);

  if (bundleState === DocsHelpBundleStatus.Loading) {
    return <HelpLegacyLoading />;
  }

  if (bundleState === DocsHelpBundleStatus.Unavailable) {
    return <HelpLegacyUnavailable docsSiteUrl={docsSiteUrl} />;
  }

  if (nav.groups.length === 0) {
    return <HelpLegacyUnavailable docsSiteUrl={docsSiteUrl} />;
  }

  return (
    <div className="flex h-full min-h-0 w-full">
      <HelpNavPane
        docsSiteUrl={docsSiteUrl}
        isSearching={isSearching}
        navEmptyDetail={DESKTOP_DOCS_CORPUS_COPY.navEmptyDetail}
        navGroups={nav.groups}
        onSearchQueryChange={setSearchQuery}
        onSelect={selectPage}
        refusedGroups={nav.refusedGroups}
        searchFailed={searchFailed}
        searchHits={searchHits}
        searchQuery={searchQuery}
        selectedPath={selectedPath}
        treeUnreadable={nav.treeUnreadable}
      />
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {pageState.kind === "found" ? (
          <HelpLegacyReader
            docsSiteUrl={docsSiteUrl}
            onHeadingHandled={clearPendingHeadingSlug}
            page={pageState.page}
            pendingHeadingSlug={pendingHeadingSlug}
          />
        ) : null}
        {pageState.kind === "loading" ? <HelpReaderLoading /> : null}
        {pageState.kind === "missing" ? (
          <HelpReaderMissing
            detail={DESKTOP_DOCS_CORPUS_COPY.pageMissingDetail}
            docsSiteUrl={docsSiteUrl}
          />
        ) : null}
        {pageState.kind === "error" ? (
          <HelpReaderUnavailable docsSiteUrl={docsSiteUrl} />
        ) : null}
      </div>
    </div>
  );
}

function HelpLegacyLoading() {
  return (
    <div aria-busy className="flex h-full min-h-0 w-full">
      <HelpSurfaceNavSkeleton />
      <HelpReaderLoading />
    </div>
  );
}

function HelpLegacyUnavailable({
  docsSiteUrl,
}: Readonly<{ docsSiteUrl: string }>) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <HelpBundleUnavailable
        detail={DESKTOP_DOCS_CORPUS_COPY.corpusUnavailableDetail}
        docsSiteUrl={docsSiteUrl}
        title={DESKTOP_DOCS_CORPUS_COPY.corpusUnavailableTitle}
      />
    </div>
  );
}

function HelpLegacyReader({
  docsSiteUrl,
  onHeadingHandled,
  page,
  pendingHeadingSlug,
}: Readonly<{
  docsSiteUrl: string;
  onHeadingHandled: () => void;
  page: Parameters<typeof readReaderPage>[0];
  pendingHeadingSlug: string | null;
}>) {
  const readable = readReaderPage(page);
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
