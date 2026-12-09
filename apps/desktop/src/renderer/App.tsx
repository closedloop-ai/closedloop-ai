import {
  SidebarInset,
  SidebarProvider,
} from "@closedloop-ai/design-system/components/ui/sidebar";
import { useBranchCommentsControl } from "@repo/app/branches/components/comments/use-branch-comments-control";
import {
  resolveBranchBackHref,
  resolveBranchBackLabel,
} from "@repo/app/branches/lib/branch-back-href";
import { DevToolsOverlay } from "@repo/app/shared/dev-tools/components/dev-tools-overlay";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import {
  NAV_FROM_PARAM,
  NavReferrerSurface,
  resolveNavReferrerSurface,
} from "@repo/app/shared/lib/nav-referrer";
import { UndoKeybindingLayer } from "@repo/app/undo/components/undo-keybinding-layer";
import { UndoStackProvider } from "@repo/app/undo/hooks/use-undo-stack";
import { NavigationProvider } from "@repo/navigation/provider";
import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import {
  type ReactNode,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  DESKTOP_DB_AHEAD_BANNER_FEATURE_FLAG_KEY,
  DESKTOP_SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY,
} from "../shared/feature-flags-labs-surfaces";
import { RendererReadyPhase } from "../shared/renderer-ready-phase";
import { AgentMonitorDbAheadBanner } from "./components/agent-monitor-db-ahead-banner";
import { DesktopAgentsDateWindowGate } from "./components/agents/agents-date-window-gate";
import { BranchesLoading } from "./components/branches/branches-loading";
import { CommandPalette } from "./components/command-palette/command-palette";
import { DashboardFallback } from "./components/dashboard/dashboard-fallback";
import { DesktopSessionExpiredBanner } from "./components/desktop-session-expired-banner";
import { DesktopSyncPrompt } from "./components/desktop-sync-prompt";
import { helpUnavailableAction } from "./components/help/help-unavailable-action";
import { labsGatedPage } from "./components/labs-gate-surfaces";
import { MacWindowControlsUnderlay } from "./components/layout/mac-window-controls-underlay";
import { Sidebar } from "./components/layout/Sidebar";
import { Topbar } from "./components/layout/Topbar";
import { AnalysisBannerOffsetProvider } from "./components/onboarding/analysis-banner-offset";
import { InviteSpotlightProvider } from "./components/onboarding/invite-spotlight";
import {
  DetailFallbackKind,
  DocumentDetailRouteFallback,
  detailFallbackFor,
  PageFallback,
} from "./components/route-fallbacks";
import { UpdateBanner } from "./components/UpdateBanner";
import { lazyWithRetry } from "./lazy-with-retry";
import {
  activeDetailTitleKey,
  buildBreadcrumbs,
  sessionsBreadcrumbHref,
} from "./navigation/breadcrumb-model";
import { contentViewportClasses } from "./navigation/content-viewport-classes";
import {
  createDesktopNavigation,
  type DesktopNavigation,
} from "./navigation/desktop-adapter";
import { documentNavId, sidebarNav } from "./navigation/detail-section-nav-id";
import {
  DetailTitleProvider,
  resolveDetailAncestors,
  resolveDetailTitle,
  resolveDetailTitleSettled,
  useDetailTitle,
} from "./navigation/detail-title-context";
import {
  DocsAnchorProvider,
  useResolvedDocsAnchor,
} from "./navigation/docs-anchor-context";
import {
  lastHrefForNavId,
  lastNavHrefFromHistory,
  lastNavIdFromHistory,
} from "./navigation/nav-history";
import { RouteScrollerProvider } from "./navigation/route-scroller-context";
import {
  hrefForNavId,
  matchRoute,
  NavId,
  normalizeNavId,
} from "./navigation/route-table";
import { useContentScrollRestoration } from "./navigation/use-content-scroll-restoration";
import { useDesktopDocumentTitle } from "./navigation/use-desktop-document-title";
import {
  LabsPageOutcome,
  resolveLabsItemGate,
  resolveLabsPageOutcome,
  useDesktopNavGates,
} from "./navigation/use-nav-gates";
import { DesktopSessionReplay } from "./session-replay/desktop-session-replay";
import { DesktopSettingsModalHost } from "./settings-v2/settings-route-experience";
import {
  resolveKeepAliveNavIds,
  resolveVisibleNavId,
  useSettingsReturnHref,
  useSettingsRouteExperience,
} from "./settings-v2/use-settings-route-experience";
import {
  readRendererBooleanPreference,
  writeRendererBooleanPreference,
} from "./shared/renderer-preference-storage";
import { useDesktopPageViewedEvent } from "./shared/use-desktop-page-viewed-event";
import { useDesktopBranchesConsumption } from "./shared-branches/desktop-branches-consumption";

const DocumentsView = lazyWithRetry(() =>
  import("./components/documents/documents-view").then((m) => ({
    default: m.DocumentsView,
  }))
);
const DesktopDocumentDetailView = lazyWithRetry(() =>
  import("./components/documents/desktop-document-detail-view").then((m) => ({
    default: m.DesktopDocumentDetailView,
  }))
);

const InboxView = lazyWithRetry(() =>
  import("./components/inbox/inbox-view").then((m) => ({
    default: m.InboxView,
  }))
);

const IssuesView = lazyWithRetry(() =>
  import("./components/issues/issues-view").then((m) => ({
    default: m.IssuesView,
  }))
);

const DashboardPage = lazyWithRetry(() =>
  import("./components/dashboard/DashboardPage").then((m) => ({
    default: m.DashboardPage,
  }))
);
const BranchesView = lazyWithRetry(() =>
  import("./components/branches/branches-view").then((m) => ({
    default: m.BranchesView,
  }))
);
const InsightsView = lazyWithRetry(() =>
  import("./components/insights/insights-view").then((m) => ({
    default: m.InsightsView,
  }))
);
const DiagnosticsView = lazyWithRetry(() =>
  import("./components/diagnostics/diagnostics-view").then((m) => ({
    default: m.DiagnosticsView,
  }))
);
const SessionsView = lazyWithRetry(() =>
  import("./components/sessions/SessionsView").then((m) => ({
    default: m.SessionsView,
  }))
);
const SessionDetailView = lazyWithRetry(() =>
  import("./components/sessions/SessionDetailView").then((m) => ({
    default: m.SessionDetailView,
  }))
);

const SessionReadSourceTopbarAction = lazyWithRetry(() =>
  import("./components/sessions/session-read-source-topbar-action").then(
    (m) => ({ default: m.SessionReadSourceTopbarAction })
  )
);
const DetailCommentsTopbarAction = lazyWithRetry(() =>
  import("./components/detail-comments-topbar-action").then((m) => ({
    default: m.DetailCommentsTopbarAction,
  }))
);
const BranchDetailView = lazyWithRetry(() =>
  import("./components/branches/branch-detail-view").then((m) => ({
    default: m.BranchDetailView,
  }))
);
const AgentsView = lazyWithRetry(() =>
  import("./components/agents/agents-view").then((m) => ({
    default: m.AgentsView,
  }))
);
const AgentDetailView = lazyWithRetry(() =>
  import("./components/agents/agent-detail-view").then((m) => ({
    default: m.AgentDetailView,
  }))
);
const HelpView = lazyWithRetry(() =>
  import("./components/help/help-view").then((m) => ({
    default: m.HelpView,
  }))
);

let defaultDesktopNavigation: DesktopNavigation | null = null;

function getDefaultDesktopNavigation(): DesktopNavigation {
  defaultDesktopNavigation ??= createDesktopNavigation();
  return defaultDesktopNavigation;
}

const KeepAliveExcludedNavIds = new Set<NavId>([NavId.Insights]);
const DESKTOP_SIDEBAR_OPEN_STORAGE_KEY = "closedloop.desktop.sidebar.open";

function shouldKeepNavMounted(navId: NavId): boolean {
  return !KeepAliveExcludedNavIds.has(navId);
}

function syncLastNavRoute({
  currentHref,
  lastNavHref,
  lastNavId,
  routeNavId,
  setLastNavHref,
  setLastNavId,
}: {
  currentHref: string;
  lastNavHref: string;
  lastNavId: NavId;
  routeNavId: NavId | null;
  setLastNavHref: (href: string) => void;
  setLastNavId: (navId: NavId) => void;
}): void {
  if (routeNavId !== null && routeNavId !== lastNavId) {
    setLastNavId(routeNavId);
  }
  if (routeNavId !== null && currentHref !== lastNavHref) {
    setLastNavHref(currentHref);
  }
}

export default function App() {
  const navigation = getDefaultDesktopNavigation();
  return <DesktopNavigationApp navigation={navigation} />;
}

export function DesktopNavigationApp({
  navigation,
}: Readonly<{ navigation: DesktopNavigation }>) {
  const branchesQueryClient = useDesktopBranchesConsumption().queryClient;
  return (
    <NavigationProvider adapter={navigation.adapter}>
      <UndoStackProvider>
        <UndoKeybindingLayer
          extraQueryClients={
            branchesQueryClient ? [branchesQueryClient] : undefined
          }
        />
        {}
        <DevToolsOverlay />
        <DesktopSessionReplay />
        <DetailTitleProvider>
          <DocsAnchorProvider>
            <AppShell navigation={navigation} />
          </DocsAnchorProvider>
        </DetailTitleProvider>
      </UndoStackProvider>
    </NavigationProvider>
  );
}

const ProjectContextView = lazyWithRetry(() =>
  import("./components/projects/project-context-view").then((module) => ({
    default: module.ProjectContextView,
  }))
);

function AppShell({ navigation }: Readonly<{ navigation: DesktopNavigation }>) {
  const { navigate } = useNavigation();
  const navigationReadyNotified = useRef(false);
  const [sidebarOpen, setSidebarOpen] = useState(readDesktopSidebarOpen);
  const path = usePath();
  const searchParams = useSearchParamsValue();
  const query = searchParams.toString();
  const currentHref = query ? `${path}?${query}` : path;
  const route = matchRoute(path);
  const requestedNavId = route?.kind === "nav" ? route.navId : null;

  const settingsRoute = useSettingsRouteExperience(requestedNavId);
  const routeNavId = settingsRoute.routeNavId;
  const detailSessionId =
    route?.kind === "session-detail" ? route.sessionId : null;
  const detailBranchId =
    route?.kind === "branch-detail" ? route.branchId : null;
  const detailDocumentSlug =
    route?.kind === "document-detail" ? route.slug : null;
  const detailAgentSlug =
    route?.kind === "agent-detail" ? route.agentSlug : null;
  const navMapVisible = isNavMapVisible({
    projectRoute: route,
    detailDocumentSlug,
    detailAgentSlug,
    detailBranchId,
    detailSessionId,
  });
  const branchCommentsControl = useBranchCommentsControl(detailBranchId);

  const initialNavId =
    routeNavId ?? lastNavIdFromHistory(navigation.getHistory());
  const [lastNavId, setLastNavId] = useState<NavId>(() => initialNavId);
  const [lastNavHref, setLastNavHref] = useState<string>(() =>
    routeNavId === null
      ? lastNavHrefFromHistory(navigation.getHistory(), initialNavId)
      : currentHref
  );
  syncLastNavRoute({
    currentHref,
    lastNavHref,
    lastNavId,
    routeNavId,
    setLastNavHref,
    setLastNavId,
  });

  const settingsReturnHref = useSettingsReturnHref(
    requestedNavId,
    currentHref,
    navigation.getHistory()
  );

  const {
    labsItemGates,
    agentsFlagOn,
    closedItemOutcomeFor,
    labsNavOn,
    desktopFlagsResolved,
    hiddenNavIds,
  } = useDesktopNavGates();
  const navId = resolveVisibleNavId(settingsRoute, lastNavId);

  const documentSectionNavId = documentNavId(detailDocumentSlug);
  const sidebarActiveNav = sidebarNav(route, searchParams, navId);

  const docsAnchor = useResolvedDocsAnchor(routeNavId);
  const {
    contentViewportRef,
    handleContentViewportScroll,
    registerRouteScroller,
  } = useContentScrollRestoration(routeNavId === null ? null : currentHref);

  const deferredNavId = useDeferredValue(navId);

  const settingsOpen = requestedNavId === NavId.Settings;
  useDesktopPageViewedEvent({
    detailOpen: !navMapVisible,
    navId,
    settingsOpen,
  });

  const publishedDetail = useDetailTitle();
  const activeDetailKey = activeDetailTitleKey(
    detailSessionId,
    detailBranchId,
    detailAgentSlug,
    detailDocumentSlug
  );
  const detailTitle = resolveDetailTitle(publishedDetail, activeDetailKey);

  const detailTitleSettled = resolveDetailTitleSettled(
    publishedDetail,
    activeDetailKey
  );

  useDesktopDocumentTitle({
    enabled: useFeatureFlagEnabled(
      DESKTOP_SESSIONS_BRANCHES_TAB_TITLES_FEATURE_FLAG_KEY
    ),
    routeNavId,
    detailSessionId,
    detailBranchId,
    detailTitle,
  });

  const [visitedNavIds, setVisitedNavIds] = useState<NavId[]>([deferredNavId]);
  if (!visitedNavIds.includes(deferredNavId)) {
    setVisitedNavIds([...visitedNavIds, deferredNavId]);
  }

  useEffect(() => {
    const handler = (e: CustomEvent<string>) => {
      const detail = e.detail;
      navigate(
        detail.startsWith("/") ? detail : hrefForNavId(normalizeNavId(detail))
      );
    };
    window.addEventListener("desktop:navigate-tab", handler as EventListener);
    if (!navigationReadyNotified.current) {
      navigationReadyNotified.current = true;
      window.desktopApi.notifyRendererReady(RendererReadyPhase.NavigationReady);
    }
    return () =>
      window.removeEventListener(
        "desktop:navigate-tab",
        handler as EventListener
      );
  }, [navigate]);

  const handleSidebarOpenChange = useCallback((open: boolean) => {
    setSidebarOpen(open);
    writeDesktopSidebarOpen(open);
  }, []);

  const renderPage = useCallback(
    (pageId: NavId, active: boolean, visible: boolean) => {
      const labsOutcome = resolveLabsPageOutcome({
        active,
        desktopFlagsResolved,

        closedItemOutcome: closedItemOutcomeFor(pageId),
        labsItemOn: resolveLabsItemGate({ labsItemGates, pageId }),
        labsNavOn,
        pageId,
      });
      if (labsOutcome !== LabsPageOutcome.Render) {
        return labsGatedPage(
          labsOutcome,
          pageId,
          helpUnavailableAction(pageId)
        );
      }
      switch (pageId) {
        case NavId.Documents:
          return <DocumentsView />;
        case NavId.Inbox:
          return <InboxView />;
        case NavId.Issues:
          return <IssuesView />;
        case NavId.Sessions:
          return <SessionsView isActive={visible} />;
        case NavId.Dashboard:
          return <DashboardPage isActive={visible && !settingsOpen} />;
        case NavId.Branches:
          return (
            <Suspense fallback={<BranchesLoading />}>
              <BranchesView isActive={visible} />
            </Suspense>
          );
        case NavId.Agents:
          return (
            <DesktopAgentsDateWindowGate>
              <AgentsView />
            </DesktopAgentsDateWindowGate>
          );
        case NavId.Insights:
          return <InsightsView />;
        case NavId.Diagnostics:
          return <DiagnosticsView isActive={active} />;
        case NavId.Help:
          return <HelpView />;
        default:
          return <SessionsView isActive={visible} />;
      }
    },
    [
      labsItemGates,
      closedItemOutcomeFor,
      labsNavOn,
      desktopFlagsResolved,
      settingsOpen,
    ]
  );

  const sessionBackHref =
    detailSessionId === null
      ? lastNavHref
      : lastNavHrefFromHistory(navigation.getHistory(), navId);

  const sessionsListHref = sessionsBreadcrumbHref(sessionBackHref);

  const branchesListHref = lastHrefForNavId(
    navigation.getHistory(),
    NavId.Branches
  );

  const branchReferrerSurface = resolveNavReferrerSurface(
    searchParams.get(NAV_FROM_PARAM)
  );
  const branchBackHref = resolveBranchBackHref({
    branchesHref: branchesListHref,
    from: branchReferrerSurface,
    sessionsHref: sessionsListHref,
  });
  const branchBackLabel = resolveBranchBackLabel({
    from: branchReferrerSurface,
    sessionsHref: sessionsListHref,
  });
  const agentsListHref = lastHrefForNavId(
    navigation.getHistory(),
    NavId.Agents
  );

  const breadcrumbs = buildBreadcrumbs({
    projectContext: projectRouteContext(route),
    detailDocumentSlug,
    documentsListHref: lastHrefForNavId(
      navigation.getHistory(),
      documentSectionNavId
    ),
    documentListNavId: documentSectionNavId,
    detailSessionId,
    detailBranchId,
    detailAgentSlug,
    detailAncestors: resolveDetailAncestors(publishedDetail, activeDetailKey),
    detailTitle,
    detailTitleSettled,
    navId,
    sessionsListHref,
    branchBackHref,
    branchBackLabel,
    agentsListHref,
    fromInbox: branchReferrerSurface === NavReferrerSurface.Inbox,
  });

  const agentDetailGate = resolveAgentDetailGate({
    agentSlug: detailAgentSlug,
    agentsFlagOn,
    desktopFlagsResolved,
    labsNavOn,
  });

  const keepAliveContent: ReactNode = (
    <Suspense
      fallback={
        deferredNavId === NavId.Dashboard ? (
          <DashboardFallback />
        ) : (
          <PageFallback />
        )
      }
    >
      {resolveKeepAliveNavIds(visitedNavIds).map((pageId) => {
        const active = pageId === deferredNavId;
        if (!(active || shouldKeepNavMounted(pageId))) {
          return null;
        }

        return (
          <div
            aria-hidden={active ? undefined : true}
            className={active ? "block h-full" : "hidden h-full"}
            data-nav-panel={pageId}
            data-nav-panel-state={active ? "active" : "inactive"}
            key={pageId}
          >
            <RouteScrollerProvider
              activeNavId={routeNavId}
              navId={pageId}
              registerRouteScroller={registerRouteScroller}
            >
              {renderPage(pageId, active, active && navMapVisible)}
            </RouteScrollerProvider>
          </div>
        );
      })}
    </Suspense>
  );

  const content = selectRouteContent({
    route,
    keepAliveContent,
    detailSessionId,
    detailBranchId,
    detailAgentSlug,
    sessionsListHref,
    branchBackHref,
    branchBackLabel,
    branchCommentsControl,
    agentsListHref,
    agentDetailOutcome: agentDetailGate.outcome,
    labsItemGates,
    labsNavOn,
    desktopFlagsResolved,
  });

  const contentViewportClassName = contentViewportClasses({
    detailSessionId,
    detailBranchId,
    detailDocumentSlug,
    agentDetailOpen: agentDetailGate.open,
    detailProjectId:
      route?.kind === "project-context" ? (route.projectId ?? null) : null,
  });

  return (
    <SidebarProvider
      className="h-screen overflow-hidden bg-[var(--background)] text-[var(--foreground)]"
      onOpenChange={handleSidebarOpenChange}
      open={sidebarOpen}
    >
      <MacWindowControlsUnderlay />
      {}
      <CommandPalette />
      {/* ISS-5489 (PLN-1694 M2): the arrival nudge pointing at "Invite your
          team". Since ISS-14699 it draws as an inline card in the sidebar
          footer (`InviteSpotlightCard`); this provider owns its answer and the
          invite dialog it opens. Renders no DOM of its own besides that dialog,
          so the provider's flex layout is untouched. */}
      <InviteSpotlightProvider>
        {}
        <AnalysisBannerOffsetProvider>
          {(analysisBannerOffsetPx) => (
            <>
              <Sidebar
                activeNav={sidebarActiveNav}
                hiddenNavIds={hiddenNavIds}
              />
              <SidebarInset
                aria-hidden={settingsOpen ? true : undefined}
                className="min-w-0 overflow-hidden"
                style={
                  analysisBannerOffsetPx > 0
                    ? { marginTop: `${analysisBannerOffsetPx}px` }
                    : undefined
                }
              >
                <Topbar
                  actions={
                    <>
                      {}
                      <Suspense fallback={null}>
                        <SessionReadSourceTopbarAction
                          sessionId={detailSessionId}
                        />
                      </Suspense>
                      <Suspense fallback={null}>
                        <DetailCommentsTopbarAction
                          branchCommentsControl={branchCommentsControl}
                          branchId={detailBranchId}
                          sessionId={detailSessionId}
                        />
                      </Suspense>
                    </>
                  }
                  breadcrumbs={breadcrumbs}
                  docsAnchor={docsAnchor}
                />
                {}
                <DbAheadBannerGate />
                <UpdateBanner />
                <DesktopSessionExpiredBanner />
                <DesktopSyncPrompt />
                <div
                  className={contentViewportClassName}
                  data-testid="desktop-content-viewport"
                  onScroll={handleContentViewportScroll}
                  ref={contentViewportRef}
                >
                  {content}
                </div>
                <DesktopSettingsModalHost
                  requestedNavId={requestedNavId}
                  returnHref={settingsReturnHref}
                />
              </SidebarInset>
            </>
          )}
        </AnalysisBannerOffsetProvider>
      </InviteSpotlightProvider>
    </SidebarProvider>
  );
}

function readDesktopSidebarOpen(): boolean {
  return readRendererBooleanPreference(DESKTOP_SIDEBAR_OPEN_STORAGE_KEY, true);
}

function writeDesktopSidebarOpen(open: boolean): void {
  writeRendererBooleanPreference(DESKTOP_SIDEBAR_OPEN_STORAGE_KEY, open);
}

export function DbAheadBannerGate(): ReactNode {
  const enabled = useFeatureFlagEnabled(
    DESKTOP_DB_AHEAD_BANNER_FEATURE_FLAG_KEY
  );
  if (!enabled) {
    return null;
  }
  return <AgentMonitorDbAheadBanner />;
}

function resolveAgentDetailGate({
  agentSlug,
  agentsFlagOn,
  desktopFlagsResolved,
  labsNavOn,
}: {
  agentSlug: string | null;
  agentsFlagOn: boolean;
  desktopFlagsResolved: boolean;
  labsNavOn: boolean;
}): { outcome: LabsPageOutcome; open: boolean } {
  const outcome = resolveLabsPageOutcome({
    active: true,
    desktopFlagsResolved,
    labsItemOn: agentsFlagOn,
    labsNavOn,
    pageId: NavId.Agents,
  });
  return {
    open: agentSlug !== null && outcome === LabsPageOutcome.Render,
    outcome,
  };
}

function agentDetailContent({
  agentSlug,
  agentsListHref,
  outcome,
}: {
  agentSlug: string;
  agentsListHref: string;
  outcome: LabsPageOutcome;
}): ReactNode {
  if (outcome !== LabsPageOutcome.Render) {
    return labsGatedPage(outcome, NavId.Agents);
  }
  return (
    <Suspense fallback={detailFallbackFor(DetailFallbackKind.Agent)}>
      {}
      <AgentDetailView
        agentSlug={agentSlug}
        backHref={agentsListHref}
        key={agentSlug}
      />
    </Suspense>
  );
}

function isNavMapVisible({
  projectRoute,
  detailDocumentSlug,
  detailAgentSlug,
  detailBranchId,
  detailSessionId,
}: {
  projectRoute?: ReturnType<typeof matchRoute>;
  detailAgentSlug: string | null;
  detailBranchId: string | null;
  detailSessionId: string | null;
  detailDocumentSlug: string | null;
}): boolean {
  return !(
    projectRoute?.kind === "project-context" ||
    detailSessionId ||
    detailBranchId ||
    detailAgentSlug ||
    detailDocumentSlug
  );
}

function documentDetailContent({
  slug,
  labsItemGates,
  labsNavOn,
  desktopFlagsResolved,
}: {
  slug: string;
  labsItemGates: Readonly<Record<string, boolean>>;
  labsNavOn: boolean;
  desktopFlagsResolved: boolean;
}) {
  const pageId = NavId.Documents;
  const outcome = resolveLabsPageOutcome({
    pageId,
    active: true,
    labsItemOn: resolveLabsItemGate({ labsItemGates, pageId }),
    labsNavOn,
    desktopFlagsResolved,
  });
  if (outcome !== LabsPageOutcome.Render) {
    return labsGatedPage(outcome, pageId);
  }
  return (
    <Suspense fallback={<DocumentDetailRouteFallback />}>
      <DesktopDocumentDetailView key={slug} slug={slug} />
    </Suspense>
  );
}

function projectContextContent(
  route: Extract<
    NonNullable<ReturnType<typeof matchRoute>>,
    { kind: "project-context" }
  >
): ReactNode {
  const key = route.projectId ?? `${route.teamId}:${route.archived}`;
  return (
    <Suspense fallback={<PageFallback />}>
      <ProjectContextView
        archived={route.archived}
        key={key}
        projectId={route.projectId}
        teamId={route.teamId}
      />
    </Suspense>
  );
}

function projectRouteContext(route: ReturnType<typeof matchRoute>) {
  if (route?.kind === "project-context") {
    return route;
  }
  return undefined;
}

function selectRouteContent({
  route,
  keepAliveContent,
  detailSessionId,
  detailBranchId,
  detailAgentSlug,
  sessionsListHref,
  branchBackHref,
  branchBackLabel,
  branchCommentsControl,
  agentsListHref,
  agentDetailOutcome,
  labsItemGates,
  labsNavOn,
  desktopFlagsResolved,
}: {
  route: ReturnType<typeof matchRoute>;
  keepAliveContent: ReactNode;
  detailSessionId: string | null;
  detailBranchId: string | null;
  detailAgentSlug: string | null;
  sessionsListHref: string;
  branchBackHref: string;
  branchBackLabel: ReturnType<typeof resolveBranchBackLabel>;
  branchCommentsControl: ReturnType<typeof useBranchCommentsControl>;
  agentsListHref: string;
  agentDetailOutcome: LabsPageOutcome;
  labsItemGates: Readonly<Record<string, boolean>>;
  labsNavOn: boolean;
  desktopFlagsResolved: boolean;
}): ReactNode {
  if (route?.kind === "project-context") {
    return projectContextContent(route);
  }
  if (detailSessionId) {
    return (
      <Suspense fallback={detailFallbackFor(DetailFallbackKind.Session)}>
        {}
        <SessionDetailView
          backHref={sessionsListHref}
          key={detailSessionId}
          sessionId={detailSessionId}
        />
      </Suspense>
    );
  }
  if (detailBranchId) {
    return (
      <Suspense fallback={detailFallbackFor(DetailFallbackKind.Branch)}>
        {}
        <BranchDetailView
          backHref={branchBackHref}
          backLabel={branchBackLabel}
          branchId={detailBranchId}
          commentsControl={branchCommentsControl}
          key={detailBranchId}
        />
      </Suspense>
    );
  }
  if (route?.kind === "document-detail") {
    return documentDetailContent({
      slug: route.slug,
      labsItemGates,
      labsNavOn,
      desktopFlagsResolved,
    });
  }
  if (detailAgentSlug) {
    return agentDetailContent({
      agentSlug: detailAgentSlug,
      agentsListHref,
      outcome: agentDetailOutcome,
    });
  }
  return keepAliveContent;
}
