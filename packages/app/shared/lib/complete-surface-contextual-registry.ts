import {
  type CompleteSurfaceEntry,
  SurfaceMastery,
} from "./complete-surface-registry";
import { ShellNavigationSurface } from "./shell-navigation-contract";

const DESKTOP_HOSTS_NO_DOCUMENT_ROUTES =
  "Desktop hosts no document detail routes at all: route-table.ts defines only /sessions/:id, /branches/:id and /agents/:id, so an artifact href is dropped by handleUnmappedHref. The desktop's answer is an explicit escape hatch rather than a gap it fell into — apps/desktop/src/renderer/shared-agent-sessions/artifact-web-href.ts builds an absolute https:// web-app URL and hands it to the OS browser through Electron's window-open handler. The BODY is already shared: all four web routes are thin per-subtype composition around DocumentEditorScaffold, so what Desktop lacks is a route and a transport, not a component. PRD-730 assigns ISS-9411 (wave-fs-4-contextual) to master artifact detail and editor surfaces across document subtypes.";

export const ContextualRouteFamilyId = {
  SessionDetail: "session-detail",
  BranchDetail: "branch-detail",
  AgentDetail: "agent-detail",
  PrdDetail: "prd-detail",
  ImplementationPlanDetail: "implementation-plan-detail",
  IssueDetail: "issue-detail",
  DocumentDetail: "document-detail",
  Search: "search",
  ProjectContext: "project-context",
  TeamContext: "team-context",
  UserContext: "user-context",
  InShellNotFound: "in-shell-not-found",
} as const;
export type ContextualRouteFamilyId =
  (typeof ContextualRouteFamilyId)[keyof typeof ContextualRouteFamilyId];

export const CONTEXTUAL_SURFACE_REGISTRY = {
  [ContextualRouteFamilyId.SessionDetail]: {
    mastery: SurfaceMastery.Partial,
    owner: {
      module:
        "packages/app/agents/components/detail/agent-session-shell-view.tsx",
      exportName: "AgentSessionShellView",
    },
    webHost: "apps/app/app/(authenticated)/[orgSlug]/sessions/[id]/page.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/sessions/SessionDetailView.tsx",
    gap: "Both hosts mount AgentSessionShellView, but each host composes the comments toolbar control: web renders SessionCommentsPaneToggle into the route Header, Desktop renders it through its Topbar actions slot (detail-comments-topbar-action.tsx). The contract makes that control surface-owned (SurfaceOwnedConcern.Toolbar), so the shared body alone does not establish mastery. ISS-10799 retires AgentSessionDetailView and the web-only legacy comments-rail state; it does not move the host toolbar into the surface.",
  },
  [ContextualRouteFamilyId.BranchDetail]: {
    mastery: SurfaceMastery.Partial,
    owner: {
      module: "packages/app/branches/components/branch-shell-view.tsx",
      exportName: "BranchShellView",
    },
    webHost:
      "apps/app/app/(authenticated)/[orgSlug]/branches/[branchId]/page.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/branches/branch-detail-view.tsx",
    gap: "The Desktop host selects BranchDetailWorkspaceOnlyState before mounting BranchShellView when the local source cannot read a cloud artifact UUID (branch-detail-view.tsx branchIsWorkspaceOnly). State selection is surface-owned (SurfaceOwnedConcern.StateSelection), so the family remains Partial. Web also renders GitHubConnectReturnNotice outside the body, while Desktop supplies its connection status through the Files panel. ISS-10799 retires BranchDetailPage and the web-only RelatedSessionsSection injection; the Documents-owned Related Sessions surface remains separate.",
  },
  [ContextualRouteFamilyId.AgentDetail]: {
    mastery: SurfaceMastery.Partial,
    owner: {
      module: "packages/app/agents/components/workspace/agent-detail.tsx",
      exportName: "AgentDetail",
    },
    webHost: "apps/app/app/(authenticated)/[orgSlug]/agents/[slug]/page.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/agents/agent-detail-view.tsx",
    gap: "Neither host mounts one complete body. Web (via web-agent-detail.tsx, which the registered route file renders) fills AgentDetail's `analytics` slot with its own TokenTrendSection — a heading, prose and a chart. Desktop passes NO `analytics` slot and instead APPENDS OptimizationAnalyticsPanel as a sibling below AgentDetail, with an Install-only header action. Those are visible sections and controls the contract assigns to the surface (SurfaceOwnedConcern.Hierarchy and Toolbar), not to a host seam. The registered webHost is also one indirection above the mount — the route file renders web-agent-detail.tsx, which is what actually imports AgentDetail — so mastering this family has to settle which file is the host as well as what it may compose.",
  },
  [ContextualRouteFamilyId.PrdDetail]: {
    mastery: SurfaceMastery.SingleHost,
    host: ShellNavigationSurface.Web,
    owner: {
      module: "packages/app/documents/components/document-editor-scaffold.tsx",
      exportName: "DocumentEditorScaffold",
    },
    presentHost:
      "apps/app/app/(authenticated)/[orgSlug]/documents/[slug]/page.tsx",
    missingCapability: DESKTOP_HOSTS_NO_DOCUMENT_ROUTES,
  },
  [ContextualRouteFamilyId.ImplementationPlanDetail]: {
    mastery: SurfaceMastery.SingleHost,
    host: ShellNavigationSurface.Web,
    owner: {
      module: "packages/app/documents/components/document-editor-scaffold.tsx",
      exportName: "DocumentEditorScaffold",
    },
    presentHost:
      "apps/app/app/(authenticated)/[orgSlug]/documents/[slug]/page.tsx",
    missingCapability: DESKTOP_HOSTS_NO_DOCUMENT_ROUTES,
  },
  [ContextualRouteFamilyId.IssueDetail]: {
    mastery: SurfaceMastery.SingleHost,
    host: ShellNavigationSurface.Web,
    owner: {
      module: "packages/app/documents/components/document-editor-scaffold.tsx",
      exportName: "DocumentEditorScaffold",
    },
    presentHost:
      "apps/app/app/(authenticated)/[orgSlug]/documents/[slug]/page.tsx",
    missingCapability: DESKTOP_HOSTS_NO_DOCUMENT_ROUTES,
  },
  [ContextualRouteFamilyId.DocumentDetail]: {
    mastery: SurfaceMastery.SingleHost,
    host: ShellNavigationSurface.Web,
    owner: {
      module: "packages/app/documents/components/document-editor-scaffold.tsx",
      exportName: "DocumentEditorScaffold",
    },
    presentHost:
      "apps/app/app/(authenticated)/[orgSlug]/documents/[slug]/page.tsx",
    missingCapability: DESKTOP_HOSTS_NO_DOCUMENT_ROUTES,
  },
  [ContextualRouteFamilyId.Search]: {
    mastery: SurfaceMastery.Partial,
    owner: {
      module: "packages/app/search/components/search-surface-v2.tsx",
      exportName: "SearchSurfaceV2",
    },
    webHost:
      "apps/app/app/(authenticated)/[orgSlug]/search/components/search-results.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/command-palette/docs-search-surface-group.tsx",
    gap: "NOT YET REACHED BY ANY USER: `portable-search-surface` is default-off and has not been created in PostHog (scripts/lint/posthog-flag-registration-ledger.ts records it Unverified), so today BOTH hosts still render their pre-ISS-9414 fork — UnifiedSearchResults on web, DocsCommandGroup in the desktop palette — and the `webHost`/`desktopHost` paths above are the flag-ON mounts, not what ships. On the flag-ON path the surface owns the results but the QUERY ENTRY around it is still each host's: web composes SearchTypeahead, the mouse-first SearchTypeControl and the result-count strip beside it; Desktop composes the CommandDialog and its CommandInput, and reaches the surface only through the ⌘K palette because route-table.ts still defines no /search route, so a /search href is dropped there as before. The two hosts also still search DIFFERENT corpora behind identical rows: the org FTS index on web, the local docs index over IPC on desktop. Mastering the entry and reconciling the corpora are not ISS-9414's; retiring the legacy forks is ISS-9415 (wave-fs-5-validation).",
  },
  [ContextualRouteFamilyId.ProjectContext]: {
    mastery: SurfaceMastery.Partial,
    owner: {
      module: "packages/app/projects/components/project-detail-page.tsx",
      exportName: "ProjectDetailPage",
    },
    webHost:
      "apps/app/app/(authenticated)/[orgSlug]/teams/[teamId]/projects/[projectId]/page.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/projects/project-context-view.tsx",
    gap: "Both hosts mount the shared project detail body. The web adapter retains its route Header.",
  },
  [ContextualRouteFamilyId.TeamContext]: {
    mastery: SurfaceMastery.Partial,
    owner: {
      module: "packages/app/projects/components/projects-portable-surface.tsx",
      exportName: "ProjectsPortableSurface",
    },
    webHost:
      "apps/app/app/(authenticated)/[orgSlug]/teams/[teamId]/projects/page.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/projects/project-context-view.tsx",
    gap: "Teams remain sidebar contexts whose destinations are team-scoped project lists. Both shells mount ProjectsPortableSurface. Team dialogs and sidebar data are shared, while the shell owns sidebar placement and its preexisting Labs availability.",
  },
  [ContextualRouteFamilyId.UserContext]: {
    mastery: SurfaceMastery.SingleHost,
    host: ShellNavigationSurface.Web,
    owner: null,
    presentHost:
      "apps/app/app/(authenticated)/[orgSlug]/users/[userId]/page.tsx",
    missingCapability:
      "Desktop has no user routes — desktop-adapter.tsx names /users/:id as its canonical example of an href the route table does not map and the nav guard drops. The 533-line web page owns the body; packages/app/users exports sections and hooks but no page owner. PRD-730 assigns ISS-9412.",
  },
  [ContextualRouteFamilyId.InShellNotFound]: {
    mastery: SurfaceMastery.Undecided,
    escalation:
      "apps/app/app/(authenticated)/[orgSlug]/[...unmatched]/page.tsx renders an in-shell 404 via notFound(). It is user-reachable and renders inside the shell, so it is not obviously covered by PRD-730's exclusion of 'redirects and admin compatibility entries that are not final product surfaces' — a 404 is neither a redirect nor an admin entry. Needs a one-line owner ruling: is an error/not-found body a product surface this program masters, or out of scope on every host?",
  },
} as const satisfies Record<ContextualRouteFamilyId, CompleteSurfaceEntry>;

export const CONTEXTUAL_ROUTE_FAMILY_IDS: readonly ContextualRouteFamilyId[] =
  Object.keys(CONTEXTUAL_SURFACE_REGISTRY) as ContextualRouteFamilyId[];

export function undecidedContextualFamilies(): readonly ContextualRouteFamilyId[] {
  return CONTEXTUAL_ROUTE_FAMILY_IDS.filter(
    (id) => CONTEXTUAL_SURFACE_REGISTRY[id].mastery === SurfaceMastery.Undecided
  );
}
