import type { SurfaceOwnedConcern as SurfaceOwnedConcernType } from "./complete-surface-contract";
import {
  ShellNavigationRouteId,
  ShellNavigationSurface,
} from "./shell-navigation-contract";

export const SurfaceMastery = {
  Mastered: "mastered",

  Partial: "partial",

  SingleHost: "single-host",

  IntentionallyExcluded: "intentionally-excluded",

  Undecided: "undecided",
} as const;
export type SurfaceMastery =
  (typeof SurfaceMastery)[keyof typeof SurfaceMastery];

export type CompleteSurfaceOwner = {
  readonly module: string;

  readonly exportName: string;
};

export type AcceptedHostComposition = {
  readonly concern: SurfaceOwnedConcernType;

  readonly maxReferences: number;
  readonly module: string;
  readonly owner: string;
};

type MasteredSurface = {
  readonly mastery: typeof SurfaceMastery.Mastered;
  readonly owner: CompleteSurfaceOwner;
  readonly webHost: string;
  readonly desktopHost: string;
  readonly acceptedHostComposition?: readonly AcceptedHostComposition[];

  readonly legacyHosts?: readonly string[];
};

type PartialSurface = {
  readonly mastery: typeof SurfaceMastery.Partial;

  readonly owner: CompleteSurfaceOwner | null;
  readonly webHost: string;
  readonly desktopHost: string;

  readonly gap: string;
};

type SingleHostSurface = {
  readonly mastery: typeof SurfaceMastery.SingleHost;

  readonly host: ShellNavigationSurface;
  readonly owner: CompleteSurfaceOwner | null;

  readonly presentHost: string;

  readonly missingCapability: string;
};

type IntentionallyExcludedSurface = {
  readonly mastery: typeof SurfaceMastery.IntentionallyExcluded;

  readonly decision: string;
};

type UndecidedSurface = {
  readonly mastery: typeof SurfaceMastery.Undecided;

  readonly escalation: string;
};

export type CompleteSurfaceEntry =
  | MasteredSurface
  | PartialSurface
  | SingleHostSurface
  | IntentionallyExcludedSurface
  | UndecidedSurface;

export const COMPLETE_SURFACE_REGISTRY = {
  [ShellNavigationRouteId.Dashboard]: {
    mastery: SurfaceMastery.Partial,
    owner: null,
    webHost: "apps/app/app/(authenticated)/[orgSlug]/dashboard/page.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/dashboard/first-launch-dashboard.tsx",
    gap: "Neither host mounts one shared body. Desktop composes ~20 shared pieces from @repo/app/insights (DashboardRowContent, AiImpactCard, dashboard-tiles) inside its own PageShell/DashboardHeaderActions/AnalyzingBar chrome, and owns its own loading, error and empty renders. ISS-9397 masters it as DashboardSurfaceV2.",
  },

  [ShellNavigationRouteId.Sessions]: {
    mastery: SurfaceMastery.Mastered,
    owner: {
      module:
        "packages/app/agents/components/sessions/sessions-list-surface-v2.tsx",
      exportName: "SessionsListSurfaceV2",
    },
    webHost: "apps/app/components/agent-sessions/sessions-list-v2-host.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/sessions/sessions-v2-view.tsx",
  },
  [ShellNavigationRouteId.Branches]: {
    mastery: SurfaceMastery.Mastered,
    owner: {
      module: "packages/app/branches/components/branches-list-surface-v2.tsx",
      exportName: "BranchesListSurfaceV2",
    },
    webHost: "apps/app/app/(authenticated)/[orgSlug]/branches/page.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/branches/branches-view.tsx",
  },

  [ShellNavigationRouteId.Inbox]: {
    mastery: SurfaceMastery.Mastered,
    owner: {
      module: "packages/app/inbox/components/inbox-v2-host.tsx",
      exportName: "InboxV2Host",
    },
    webHost: "apps/app/app/(authenticated)/[orgSlug]/inbox/page.tsx",
    desktopHost: "apps/desktop/src/renderer/components/inbox/inbox-view.tsx",
  },

  [ShellNavigationRouteId.MyIssues]: {
    mastery: SurfaceMastery.IntentionallyExcluded,
    decision:
      'PRD-730 scope inventory: "Included: all shared shell route identities except the unused MyIssues placeholder." That sentence is the WHOLE basis for this classification, and it is the parent PRD\'s call to make. The corroborating code fact is narrow but real: MyIssues is the only route id both WEB_SHELL_ROUTE_HREFS and DESKTOP_SHELL_ROUTE_NAV_IDS map to null, so it names a nav item that resolves to no route on either host. Recorded so a later reader does not over-read the citation: the codebase does NOT itself call it a placeholder anywhere — the item is a fully-formed Labs route descriptor with a label and icon, and its only tests pin it as distinct from My Tasks (which the two have been confused before, #4099). If the PRD sentence is ever revised, this entry has nothing else holding it up and must be reclassified rather than left standing.',
  },
  [ShellNavigationRouteId.Insights]: {
    mastery: SurfaceMastery.Partial,
    owner: null,
    webHost: "apps/app/app/(authenticated)/[orgSlug]/insights/page.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/insights/desktop-insights-bounded-view.tsx",
    gap: "Desktop mounts the shared SyncedSessionsTable but composes the page itself: its own PageShell/Card chrome, its own TablePagination from @repo/design-system beside the table, and a click-to-load preflight gate before any read. PRD-730 product decision 3 keeps that preflight until bounded-read evidence approves automatic loading; ISS-9399 proves the source and ISS-9400 certifies InsightsPage for both hosts.",
  },
  [ShellNavigationRouteId.Documents]: {
    mastery: SurfaceMastery.Mastered,
    owner: {
      module:
        "packages/app/documents/components/index/documents-index-surface.tsx",
      exportName: "DocumentsIndexSurface",
    },
    webHost:
      "apps/app/app/(authenticated)/[orgSlug]/documents/components/documents-page-surface.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/documents/documents-view.tsx",
  },
  [ShellNavigationRouteId.Issues]: {
    mastery: SurfaceMastery.Mastered,
    owner: {
      module: "packages/app/issues/components/issues-index-view.tsx",
      exportName: "IssuesIndexView",
    },
    webHost: "apps/app/app/(authenticated)/[orgSlug]/issues/page.tsx",
    desktopHost: "apps/desktop/src/renderer/components/issues/issues-view.tsx",
  },

  [ShellNavigationRouteId.Agents]: {
    mastery: SurfaceMastery.Mastered,
    owner: {
      module:
        "packages/app/agents/components/workspace/agents-list-surface-v2.tsx",
      exportName: "AgentsListSurfaceV2",
    },
    webHost:
      "apps/app/app/(authenticated)/[orgSlug]/agents/components/agents-list-host.tsx",
    desktopHost: "apps/desktop/src/renderer/components/agents/agents-view.tsx",
  },
  [ShellNavigationRouteId.MyTasks]: {
    mastery: SurfaceMastery.SingleHost,
    host: ShellNavigationSurface.Web,
    owner: null,
    presentHost: "apps/app/app/(authenticated)/[orgSlug]/my-artifacts/page.tsx",
    missingCapability:
      "Desktop has no My Tasks view: DESKTOP_SHELL_ROUTE_NAV_IDS maps it to null and route-table.ts carries /my-tasks and /my-artifacts only as LEGACY ALIASES that redirect to Sessions, so the path resolves but the surface does not exist. PRD-730 records the web route as 800 lines owning data policy, view state and presentation; ISS-9405 extracts MyTasksSurfaceV2.",
  },
  [ShellNavigationRouteId.LostWork]: {
    mastery: SurfaceMastery.SingleHost,
    host: ShellNavigationSurface.Web,
    owner: null,
    presentHost:
      "apps/app/app/(authenticated)/[orgSlug]/insights/lost-work/page.tsx",
    missingCapability:
      "Desktop has no Lost Work nav id or view: DESKTOP_SHELL_ROUTE_NAV_IDS maps it to null. PRD-730 assigns ISS-9407 (wave-fs-2-web-to-desktop) to master Lost Work and TokenOps Waste together as portable analytics surfaces.",
  },
  [ShellNavigationRouteId.TokenOpsWaste]: {
    mastery: SurfaceMastery.SingleHost,
    host: ShellNavigationSurface.Web,
    owner: null,
    presentHost:
      "apps/app/app/(authenticated)/[orgSlug]/insights/tokenops-waste/page.tsx",
    missingCapability:
      "Desktop has no TokenOps Waste nav id or view: DESKTOP_SHELL_ROUTE_NAV_IDS maps it to null. PRD-730 assigns ISS-9407 alongside Lost Work.",
  },
  [ShellNavigationRouteId.TokenCapitalization]: {
    mastery: SurfaceMastery.SingleHost,
    host: ShellNavigationSurface.Web,
    owner: null,
    presentHost:
      "apps/app/app/(authenticated)/[orgSlug]/insights/token-capitalization/page.tsx",
    missingCapability:
      "Desktop has no Token capitalization nav id or view: DESKTOP_SHELL_ROUTE_NAV_IDS maps it to null, matching Lost Work and TokenOps Waste.",
  },
  [ShellNavigationRouteId.Diagnostics]: {
    mastery: SurfaceMastery.SingleHost,
    host: ShellNavigationSurface.Desktop,
    owner: null,
    presentHost:
      "apps/desktop/src/renderer/components/diagnostics/diagnostics-view.tsx",
    missingCapability:
      "Web has no Diagnostics view: `diagnostics-complete-surface` was retired disabled in the October 2026 PostHog cleanup, so the web route returns notFound and WEB_SHELL_ROUTE_HREFS maps it to null. Desktop renders DiagnosticsLegacyBody, its own composition. FEA-976 owns unifying system check, diagnostics and repair actions.",
  },
  [ShellNavigationRouteId.Settings]: {
    mastery: SurfaceMastery.Partial,
    owner: null,
    webHost: "apps/app/app/(authenticated)/[orgSlug]/settings/page.tsx",
    desktopHost:
      "apps/desktop/src/renderer/settings-v2/desktop-settings-v2-root.tsx",
    gap: "Both hosts now compose the SHARED Settings v2 panel registry — ISS-10246 deleted the desktop legacy Tabs panel, whose four machine-local control blocks ISS-10286 had already re-homed onto the v2 Labs/Desktop App panel. What is still separate is the panel SET each host registers and the chrome around it, plus the legacy web Settings tree that docs/runbooks/settings-v2-legacy-removal-checklist.md still gates. ISS-8370 owns the cross-surface assembly.",
  },

  [ShellNavigationRouteId.Help]: {
    mastery: SurfaceMastery.Mastered,
    owner: {
      module: "packages/app/help/components/help-surface-v2.tsx",
      exportName: "HelpSurfaceV2",
    },
    webHost:
      "apps/app/app/(authenticated)/[orgSlug]/help/components/help-surface-host.tsx",
    desktopHost:
      "apps/desktop/src/renderer/components/help/help-surface-host.tsx",

    legacyHosts: [
      "apps/desktop/src/renderer/components/help/help-legacy-body.tsx",
    ],
  },
} as const satisfies Record<ShellNavigationRouteId, CompleteSurfaceEntry>;

export type MasteredSurfaceHostBinding = {
  readonly host: string;

  readonly ownerModule: string | null;
};

export function masteredSurfaceHostBindings(
  registries: readonly Readonly<Record<string, CompleteSurfaceEntry>>[]
): readonly MasteredSurfaceHostBinding[] {
  const bindings = new Map<string, string | null>();
  for (const registry of registries) {
    for (const entry of Object.values(registry)) {
      if (entry.mastery !== SurfaceMastery.Mastered) {
        continue;
      }
      bindings.set(entry.webHost, entry.owner.module);
      bindings.set(entry.desktopHost, entry.owner.module);
      for (const legacy of entry.legacyHosts ?? []) {
        if (!bindings.has(legacy)) {
          bindings.set(legacy, null);
        }
      }
    }
  }
  return [...bindings.keys()]
    .sort()
    .map((host) => ({ host, ownerModule: bindings.get(host) ?? null }));
}
