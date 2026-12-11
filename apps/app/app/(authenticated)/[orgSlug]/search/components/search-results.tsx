"use client";

import type { Priority } from "@repo/api/src/types/common";
import {
  buildScopedDocumentPath,
  DOCUMENT_ROUTE_PREFIX,
  type DocumentStatus,
  DocumentType,
  getRoutePrefixForType,
  type IssueStatus,
} from "@repo/api/src/types/document";
import type {
  DocumentSearchResult,
  ProjectSearchResult,
} from "@repo/api/src/types/search";
import {
  isSupportedSearchType,
  type SearchEntityType,
} from "@repo/api/src/types/search-entity-kind";
import {
  DOCUMENT_TYPE_LABELS,
  PROJECT_STATUS_LABELS,
} from "@repo/app/projects/lib/project-constants";
import { SearchEmptyOnRamp } from "@repo/app/search/components/search-empty-onramp";
import { SearchResultCountStrip } from "@repo/app/search/components/search-result-count-strip";
import { SearchSurfaceV2 } from "@repo/app/search/components/search-surface-v2";
import { SearchSurfaceModeKind } from "@repo/app/search/components/search-surface-v2-props";
import { SearchTypeControl } from "@repo/app/search/components/search-type-control";
import { SearchTypeahead } from "@repo/app/search/components/search-typeahead";
import { UnifiedSearchResults } from "@repo/app/search/components/unified-search-results";
import {
  MIN_UNIFIED_QUERY_LENGTH,
  useGlobalSearch,
  useSearchPanelState,
} from "@repo/app/search/hooks/use-search";
import { searchHitsToSurfaceResults } from "@repo/app/search/lib/search-surface-model";
import {
  activeTypeKinds,
  addTypeToken,
  toggleTypeToken,
} from "@repo/app/search/lib/search-type-tokens";
import {
  DocumentStatusBadge,
  IssuePriorityBadge,
  IssueStatusBadge,
} from "@repo/app/shared/components/status-badge";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { formatDate } from "@repo/app/shared/lib/date-utils";
import { PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { MY_ARTIFACTS_NAV_PATH } from "@repo/app/shared/lib/my-artifacts-nav";
import { Button } from "@repo/design-system/components/ui/button";
import { GridEmptyValue } from "@repo/design-system/components/ui/grid-table-card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@repo/design-system/components/ui/table";
import { PRIORITY_LABEL_NONE } from "@repo/design-system/lib/priority-order";
import { Link } from "@repo/navigation/link";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { Loader2Icon, XIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOrgSlug } from "@/hooks/use-org-slug";

export function SearchResults() {
  const searchParams = useSearchParamsValue();
  const tagId = searchParams.get("tagId") ?? "";

  if (tagId) {
    return <TagSearchResults tagId={tagId} />;
  }

  return <UnifiedSearchPanel />;
}

function UnifiedSearchPanel() {
  const orgSlug = useOrgSlug();
  const portableSearchSurface = useFeatureFlagEnabled(
    PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY
  );
  const navigation = useNavigation();
  const searchParams = useSearchParamsValue();
  const rawUrlQuery = searchParams.get("q") ?? "";
  const legacyTypes = searchParams.getAll("types");
  const urlQuery = foldLegacyTypes(rawUrlQuery, legacyTypes);

  const [query, setQuery] = useState(urlQuery);
  const lastUrlQuery = useRef(urlQuery);
  useEffect(() => {
    if (urlQuery !== lastUrlQuery.current) {
      lastUrlQuery.current = urlQuery;
      setQuery(urlQuery);
    }
  }, [urlQuery]);

  const hasLegacyTypes = legacyTypes.length > 0;
  useEffect(() => {
    if (!hasLegacyTypes) {
      return;
    }
    lastUrlQuery.current = urlQuery;
    const path =
      urlQuery.length > 0
        ? `/${orgSlug}/search?${new URLSearchParams({ q: urlQuery }).toString()}`
        : `/${orgSlug}/search`;
    navigation.replace(path, { scroll: false });
  }, [hasLegacyTypes, urlQuery, orgSlug, navigation]);

  const activeKinds = activeTypeKinds(query);

  const {
    results,
    isLoading,
    isRetrying,
    isError,
    filterErrorMessage,
    nextCursor,
    refetch,
  } = useSearchPanelState({ query: urlQuery });

  const commitQuery = useCallback(
    (next: string) => {
      const trimmed = next.trim();
      lastUrlQuery.current = trimmed;
      if (trimmed.length === 0) {
        setQuery("");
        navigation.replace(`/${orgSlug}/search`, { scroll: false });
        return;
      }
      const params = new URLSearchParams({ q: trimmed });
      navigation.replace(`/${orgSlug}/search?${params.toString()}`, {
        scroll: false,
      });
    },
    [navigation, orgSlug]
  );

  const handleToggleKind = (kind: SearchEntityType) => {
    const next = toggleTypeToken(query, kind);
    setQuery(next);
    commitQuery(next);
  };

  const handleClearSearch = () => {
    setQuery("");
    commitQuery("");
  };

  const showResults = urlQuery.trim().length >= MIN_UNIFIED_QUERY_LENGTH;

  const runExample = (example: string) => {
    setQuery(example);
    commitQuery(example);
  };

  const legacyResultsBody = showResults ? (
    <UnifiedSearchResults
      activeTypes={activeKinds}
      filterErrorMessage={filterErrorMessage}
      hideTypeFacets
      isError={isError}
      isLoading={isLoading}
      onRetry={refetch}
      onToggleType={handleToggleKind}
      results={results}
    />
  ) : (
    <SearchEmptyOnRamp onRunExample={runExample} />
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
      <h1 className="sr-only">Search results</h1>
      <div className="flex items-start gap-2">
        <div className="flex-1">
          <SearchTypeahead
            nativeAction={`/${orgSlug}/search`}
            nativeInputName="q"
            nativeMethod="get"
            onClear={() => commitQuery("")}
            onSubmit={commitQuery}
            onValueChange={setQuery}
            showClear={query.length > 0}
            value={query}
          />
        </div>
        <SearchTypeControl
          activeKinds={activeKinds}
          onToggleKind={handleToggleKind}
        />
      </div>

      {showResults && !(isError || filterErrorMessage) && (
        <SearchResultCountStrip
          hasMore={Boolean(nextCursor)}
          isLoading={isLoading}
          loadedCount={results.length}
          onClear={handleClearSearch}
          query={urlQuery}
        />
      )}

      {portableSearchSurface ? (
        <SearchSurfaceV2
          mode={{
            kind: SearchSurfaceModeKind.Page,
            onRunExample: runExample,
          }}
          onRetry={refetch}
          query={urlQuery}
          read={{
            hasRun: showResults,
            isLoading: isLoading || isRetrying,
            isUnavailable: isError,
            unavailableReason: filterErrorMessage ?? null,
            resultCount: results.length,
          }}
          results={searchHitsToSurfaceResults(results)}
        />
      ) : (
        legacyResultsBody
      )}
    </div>
  );
}

function TagSearchResults({ tagId }: Readonly<{ tagId: string }>) {
  const orgSlug = useOrgSlug();
  const navigation = useNavigation();

  const { data, isLoading } = useGlobalSearch({ tagId });

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2Icon className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  const totalResults = data ? data.documents.length + data.projects.length : 0;

  const notFeatures = data?.documents.filter(
    (d) => d.type !== DocumentType.Feature
  );
  const features = data?.documents.filter(
    (d) => d.type === DocumentType.Feature
  );

  const handleClearSearch = () => {
    navigation.replace(`/${orgSlug}${MY_ARTIFACTS_NAV_PATH}`, {
      scroll: false,
    });
  };

  return (
    <>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="text-muted-foreground">
          {`${totalResults} result${totalResults === 1 ? "" : "s"} tagged with "${data?.tagName ?? ""}"`}
        </p>
        <Button
          aria-label="Clear search"
          onClick={handleClearSearch}
          size="sm"
          type="button"
          variant="outline"
        >
          <XIcon className="size-3.5" />
          Clear
        </Button>
      </div>

      {totalResults === 0 && (
        <div className="py-8 text-center text-muted-foreground">
          No documents found with this tag.
        </div>
      )}

      {!!notFeatures?.length && <ArtifactsSection artifacts={notFeatures} />}

      {!!features?.length && <FeaturesSection features={features} />}

      {!!data?.projects.length && <ProjectsSection projects={data.projects} />}
    </>
  );
}

function SectionHeader({
  title,
  count,
}: Readonly<{ title: string; count: number }>) {
  return (
    <h2 className="mt-6 mb-2 font-semibold text-lg">
      {title}{" "}
      <span className="font-normal text-muted-foreground text-sm">
        ({count})
      </span>
    </h2>
  );
}

function TitleCell({
  href,
  children,
}: Readonly<{ href: string | null; children: React.ReactNode }>) {
  if (href) {
    return (
      <Link className="font-medium text-foreground hover:underline" href={href}>
        {children}
      </Link>
    );
  }
  return <span className="font-medium">{children}</span>;
}

function ArtifactsSection({
  artifacts,
}: Readonly<{ artifacts: DocumentSearchResult[] }>) {
  const orgSlug = useOrgSlug();
  return (
    <section>
      <SectionHeader count={artifacts.length} title="Artifacts" />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Title</TableHead>
            <TableHead>Type</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Project</TableHead>
            <TableHead>Updated</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {artifacts.map((artifact) => {
            const routePrefix = getRoutePrefixForType(artifact.type);
            const href = routePrefix
              ? `/${orgSlug}/${routePrefix}/${artifact.slug}`
              : null;

            return (
              <TableRow key={artifact.id}>
                <TableCell>
                  <TitleCell href={href}>{artifact.title}</TitleCell>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {DOCUMENT_TYPE_LABELS[artifact.type as DocumentType] ??
                    artifact.type}
                </TableCell>
                <TableCell>
                  <DocumentStatusBadge
                    artifactId={artifact.id}
                    status={artifact.status as DocumentStatus}
                  />
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {artifact.projectName ?? "-"}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {formatDate(artifact.updatedAt)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}

function FeaturesSection({
  features,
}: Readonly<{ features: DocumentSearchResult[] }>) {
  const orgSlug = useOrgSlug();
  return (
    <section>
      <SectionHeader count={features.length} title="Issues" />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Title</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Priority</TableHead>
            <TableHead>Project</TableHead>
            <TableHead>Updated</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {features.map((feature) => (
            <TableRow key={feature.id}>
              <TableCell>
                <TitleCell
                  href={buildScopedDocumentPath(
                    DOCUMENT_ROUTE_PREFIX,
                    feature.slug,
                    orgSlug
                  )}
                >
                  {feature.title}
                </TitleCell>
              </TableCell>
              <TableCell>
                <IssueStatusBadge
                  artifactId={feature.id}
                  status={feature.status as IssueStatus}
                />
              </TableCell>
              <TableCell>
                {feature.priority && (
                  <IssuePriorityBadge priority={feature.priority} />
                )}
              </TableCell>
              <TableCell className="text-muted-foreground">
                {feature.projectName ?? "-"}
              </TableCell>
              <TableCell className="text-muted-foreground">
                {formatDate(feature.updatedAt)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

function ProjectsSection({
  projects,
}: Readonly<{ projects: ProjectSearchResult[] }>) {
  const orgSlug = useOrgSlug();

  return (
    <section>
      <SectionHeader count={projects.length} title="Projects" />
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Status</TableHead>
            <TableHead>Priority</TableHead>
            <TableHead>Team</TableHead>
            <TableHead>Updated</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {projects.map((project) => {
            const href = project.teamId
              ? `/${orgSlug}/teams/${project.teamId}/projects/${project.id}`
              : null;

            return (
              <TableRow key={project.id}>
                <TableCell>
                  <TitleCell href={href}>{project.name}</TitleCell>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {PROJECT_STATUS_LABELS[project.status] ?? project.status}
                </TableCell>
                <TableCell>
                  <ProjectPriorityCell priority={project.priority} />
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {project.teamName ?? "-"}
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {formatDate(project.updatedAt)}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </section>
  );
}

function foldLegacyTypes(
  query: string,
  legacyTypes: readonly string[]
): string {
  let next = query;
  for (const value of legacyTypes) {
    const kind = value.toLowerCase();
    if (isSupportedSearchType(kind)) {
      next = addTypeToken(next, kind);
    }
  }
  return next;
}

function ProjectPriorityCell({
  priority,
}: Readonly<{ priority: Priority | null }>) {
  if (priority === null) {
    return (
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <span aria-hidden="true">
          <GridEmptyValue />
        </span>
        {PRIORITY_LABEL_NONE}
      </span>
    );
  }
  return <IssuePriorityBadge priority={priority} />;
}
