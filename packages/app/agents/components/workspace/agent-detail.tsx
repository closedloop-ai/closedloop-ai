"use client";

import type {
  AgentComponentDetail,
  AgentComponentKind,
  ComponentVersion,
} from "@repo/api/src/types/agent-component";
import {
  classifyDetailError,
  DetailErrorKind,
} from "@repo/app/shared/components/detail-state-shell";
import { DETAILS_TAB_AGENT_DETAILS_TITLE } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-tab-model";
import { useFeatureFlagEnabledOptional } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { DEFAULT_TAB_PARAM } from "@repo/app/shared/lib/detail-route-params";
import { AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/design-system/components/ui/tabs";
import { cn } from "@repo/design-system/lib/utils";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { FileX2Icon } from "lucide-react";
import { type ReactNode, useMemo } from "react";
import { ArtifactCanvasPanel } from "../../../shared/components/artifact-detail-shell/artifact-canvas-panel";
import { ArtifactDetailShell } from "../../../shared/components/artifact-detail-shell/artifact-detail-shell";
import { ArtifactPlainPanel } from "../../../shared/components/artifact-detail-shell/artifact-plain-panel";
import {
  type ArtifactDetailRouteConfig,
  useArtifactDetailTabRoute,
} from "../../../shared/components/artifact-detail-shell/use-artifact-detail-tab-route";
import { PageHeading } from "../../../shared/components/page-heading";
import { useTabParam } from "../../../shared/hooks/use-tab-param";
import { ArtifactDetailTab } from "../../../shared/lib/artifact-detail-tab";
import { useAgentComponentDetail } from "../../hooks/use-agent-component-detail";
import { resolveComponentAuthors } from "../../lib/agent-component-authors";
import {
  adaptAgentComponentSessions,
  type SessionHrefTarget,
  type SessionTableRow,
} from "../../lib/agent-component-session-adapter";
import { detailHeaderSubtitle } from "../../lib/agent-slug-label";
import {
  CollaboratorStack,
  HARNESS_META,
  hasVersionHistoryAffordance,
  kindMeta,
} from "../../lib/component-meta";
import { componentMetrics } from "../../lib/detail-data";
import { PromptPanel } from "./agent-detail-definition-panel";
import { AgentDetailDetails } from "./agent-detail-details";
import { AgentDetailPagedEvidence } from "./agent-detail-pagination";
import {
  AgentDetailLoading,
  AgentDetailNotFound,
  AgentDetailUnavailable,
} from "./agent-detail-states";
import { AgentInvocationFrequency } from "./agent-invocation-frequency";
import { AgentInvocationsGrid } from "./agent-invocations-grid";
import { DetailBranchesTab } from "./detail-branches-tab";
import { ResolutionBadge } from "./resolution-badge";
import { VersionUsagePanel } from "./version-usage-panel";

function harnessDisplayLabel(harness: string): string {
  return Object.hasOwn(HARNESS_META, harness)
    ? HARNESS_META[harness as keyof typeof HARNESS_META].label
    : harness;
}

function AgentDetailEyebrow({
  harness,
  kind,
}: {
  harness: string;
  kind: AgentComponentKind;
}) {
  const { icon: KindIcon, label } = kindMeta(kind);
  return (
    <>
      <span className="flex items-center gap-1.5">
        <KindIcon className="size-3.5" />
        {label}
      </span>
      <span className="whitespace-nowrap">
        <span aria-hidden="true" className="text-muted-foreground/50">
          ·{" "}
        </span>
        {harnessDisplayLabel(harness)}
      </span>
    </>
  );
}

export type AgentDetailHeaderAction = (
  component: AgentComponentDetail
) => ReactNode;

export type AgentDetailAnalyticsSlot = (
  component: AgentComponentDetail
) => ReactNode;

export type AgentDetailRevisionActionsSlot = (
  component: AgentComponentDetail,
  revision: ComponentVersion
) => ReactNode;

export function AgentDetail({
  slug,
  headerAction,
  analytics,
  revisionActions,
  getSessionHref,
  backHref,
}: {
  slug: string;
  headerAction?: AgentDetailHeaderAction;
  analytics?: AgentDetailAnalyticsSlot;
  revisionActions?: AgentDetailRevisionActionsSlot;
  getSessionHref?: (session: SessionHrefTarget) => string;
  backHref: string;
}) {
  const { data, isLoading, isError, error } = useAgentComponentDetail(slug);

  const versionUsageEnabled = useFeatureFlagEnabledOptional(
    AGENTS_VERSION_USAGE_FEATURE_FLAG_KEY
  );
  const route = useArtifactDetailTabRoute(AGENT_DETAIL_TAB_ROUTE);
  const rawTab = useSearchParamsValue().get(DEFAULT_TAB_PARAM);
  const legacyInvocationTab =
    rawTab !== null && isLegacyInvocationTab(rawTab) ? rawTab : "sessions";
  const { activeTab: invocationTab, setActiveTab: setInvocationTab } =
    useTabParam({
      defaultTab: legacyInvocationTab,
      paramName: "view",
      validTabs: ["sessions", "branches", "evidence"] as const,
    });
  const getInvocationSessionHref = useMemo(() => {
    if (!(data && getSessionHref)) {
      return undefined;
    }
    const adaptedRows = adaptAgentComponentSessions(data, data.sessionsTab);
    const rowBySessionIdentity = new Map<string, SessionTableRow>();
    data.sessionsTab.forEach((session, index) => {
      const row = adaptedRows[index];
      if (!row) {
        return;
      }
      rowBySessionIdentity.set(session.id, row);
      rowBySessionIdentity.set(session.externalSessionId, row);
    });
    const sessionIdsThatUsedComponent = new Set(
      data.usageSessions.map((usage) => usage.sessionId)
    );
    return (sessionId: string) => {
      const row = rowBySessionIdentity.get(sessionId);
      if (row) {
        return getSessionHref(row);
      }
      return sessionIdsThatUsedComponent.has(sessionId)
        ? getSessionHref({ id: sessionId })
        : null;
    };
  }, [data, getSessionHref]);

  if (isLoading) {
    return <AgentDetailLoading />;
  }

  if (isError || !data) {
    return classifyDetailError(error) === DetailErrorKind.ProviderError ? (
      <AgentDetailUnavailable backHref={backHref} />
    ) : (
      <AgentDetailNotFound backHref={backHref} />
    );
  }

  const metrics = componentMetrics(data);
  const subtitle =
    detailHeaderSubtitle({
      name: data.name,
      path: data.properties.path,
      slug: data.slug,
    }) ?? undefined;

  const currentVersion = data.versions.find((v) => v.isCurrent);

  const invocationPanel = (
    <div className="pb-6">
      <Tabs
        className="gap-4"
        onValueChange={setInvocationTab}
        value={invocationTab}
      >
        <div className="flex flex-wrap items-center justify-between gap-4 px-4">
          <h2 className="font-semibold text-lg tracking-tight">Invocations</h2>
          <div className="flex items-center gap-2">
            <TabsList aria-label="Invocations">
              <TabsTrigger value="sessions">Sessions</TabsTrigger>
              <TabsTrigger value="branches">Branches</TabsTrigger>
              <TabsTrigger value="evidence">Evidence</TabsTrigger>
            </TabsList>
          </div>
        </div>
        <TabsContent value="sessions">
          <AgentInvocationsGrid
            component={data}
            getSessionHref={getSessionHref}
            key={data.slug}
          />
        </TabsContent>
        <TabsContent value="branches">
          <DetailBranchesTab
            branches={data.branchesTab}
            branchesTabTruncated={data.branchesTabTruncated}
            usageSessions={data.usageSessions}
            versions={data.versions}
          />
        </TabsContent>
        <TabsContent value="evidence">
          {data.invocationRows ? (
            <AgentDetailPagedEvidence
              component={{ ...data, invocationRows: data.invocationRows }}
              getSessionHref={getInvocationSessionHref}
              key={data.slug}
            />
          ) : (
            <EmptyState
              description="This data source does not record exact invocation evidence."
              icon={FileX2Icon}
              size="compact"
              title="Evidence unavailable"
            />
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
  const artifactPanel = (
    <ArtifactCanvasPanel key={data.slug} label={kindMeta(data.kind).label}>
      <div className="flex flex-col gap-6">
        <div
          className={cn(
            "grid grid-cols-2 gap-3",
            metrics.length >= 6 ? "lg:grid-cols-6" : "lg:grid-cols-4"
          )}
        >
          {metrics.map((metric) => (
            <MetricCard
              info={metric.info}
              key={metric.key}
              label={metric.label}
              value={metric.value}
            />
          ))}
        </div>

        {hasVersionHistoryAffordance(data.kind) ? (
          <PromptPanel
            key={data.slug}
            prompt={data.prompt}
            resolvedState={data.resolvedState}
            revisionActions={
              revisionActions
                ? (revision) => revisionActions(data, revision)
                : undefined
            }
            slug={data.slug}
            truncated={data.versionsTruncated === true}
            versions={data.versions}
          />
        ) : null}

        {versionUsageEnabled &&
        hasVersionHistoryAffordance(data.kind) &&
        data.versions.length > 0 ? (
          <VersionUsagePanel
            familyInvocations={data.invocations}
            familySessions={data.sessions}
            key={`version-usage-${data.slug}`}
            kind={data.kind}
            slug={data.slug}
            versions={data.versions}
          />
        ) : null}

        <AgentInvocationFrequency
          key={`frequency-${data.slug}`}
          slug={data.slug}
        />
      </div>
      <section className="mt-8 overflow-x-auto">{invocationPanel}</section>
    </ArtifactCanvasPanel>
  );

  return (
    <>
      <PageHeading>{data.name}</PageHeading>
      <ArtifactDetailShell
        activeTab={route.activeTab}
        headerActions={headerAction?.(data)}
        headerEnd={<CollaboratorStack users={resolveComponentAuthors(data)} />}
        headerEyebrow={
          <AgentDetailEyebrow harness={data.harness} kind={data.kind} />
        }
        headerSubtitle={subtitle}
        headerTitle={data.name}
        headerTitleAdornment={
          <ResolutionBadge
            normalizerContractVersion={
              currentVersion?.normalizerContractVersion
            }
            resolvedState={data.resolvedState}
          />
        }
        key={data.slug}
        onActivePanelReady={route.onActivePanelReady}
        onActiveTabChange={route.setActiveTab}
        panels={{
          artifact: artifactPanel,
          details: (
            <ArtifactPlainPanel label={DETAILS_TAB_AGENT_DETAILS_TITLE}>
              <AgentDetailDetails
                collaborators={resolveComponentAuthors(data)}
                honestSource={data.honestSource}
                kind={data.kind}
                properties={data.properties}
                source={data.source}
              />
              {analytics?.(data)}
            </ArtifactPlainPanel>
          ),
          sessions: <div className="overflow-auto py-6">{invocationPanel}</div>,
        }}
        tabs={AGENT_DETAIL_TAB_ROUTE.tabs}
      />
    </>
  );
}

const AGENT_DETAIL_TAB_ROUTE = {
  aliases: {
    branches: ArtifactDetailTab.Sessions,
    evidence: ArtifactDetailTab.Sessions,
  },
  tabs: [
    ArtifactDetailTab.Artifact,
    ArtifactDetailTab.Details,
    ArtifactDetailTab.Sessions,
  ],
} as const satisfies ArtifactDetailRouteConfig<ArtifactDetailTab>;

type LegacyInvocationTab = keyof typeof AGENT_DETAIL_TAB_ROUTE.aliases;

function isLegacyInvocationTab(tab: string): tab is LegacyInvocationTab {
  return Object.hasOwn(AGENT_DETAIL_TAB_ROUTE.aliases, tab);
}
