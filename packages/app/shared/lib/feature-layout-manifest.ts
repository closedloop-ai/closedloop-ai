import {
  ShellNavigationRouteId,
  type ShellNavigationRouteId as ShellNavigationRouteIdType,
} from "./shell-navigation-contract";

export const FeatureId = {
  Branches: "branches",
  Sessions: "sessions",
  Agents: "agents",
  Documents: "documents",
  Inbox: "inbox",
  MyTasks: "my-tasks",
} as const;
export type FeatureId = (typeof FeatureId)[keyof typeof FeatureId];

export const FeatureLayer = {
  WebRoute: "web-route",

  WebHost: "web-host",

  SharedUi: "shared-ui",

  DesktopRenderer: "desktop-renderer",

  DesktopMain: "desktop-main",

  DesktopShared: "desktop-shared",

  Api: "api",

  Contracts: "contracts",

  PureLogic: "pure-logic",
} as const;
export type FeatureLayer = (typeof FeatureLayer)[keyof typeof FeatureLayer];

export const FEATURE_LAYERS: readonly FeatureLayer[] = [
  FeatureLayer.WebRoute,
  FeatureLayer.WebHost,
  FeatureLayer.SharedUi,
  FeatureLayer.DesktopRenderer,
  FeatureLayer.DesktopShared,
  FeatureLayer.DesktopMain,
  FeatureLayer.Api,
  FeatureLayer.Contracts,
  FeatureLayer.PureLogic,
];

export const FeatureShells = {
  WebAndDesktop: "web-and-desktop",
  WebOnly: "web-only",
} as const;
export type FeatureShells = (typeof FeatureShells)[keyof typeof FeatureShells];

export type FeatureLayoutEntry = {
  readonly id: FeatureId;
  readonly label: string;
  readonly shells: FeatureShells;

  readonly routeIds: readonly ShellNavigationRouteIdType[];

  readonly aliases: readonly string[];

  readonly filePrefixes: readonly string[];

  readonly locations: Readonly<
    Partial<Record<FeatureLayer, readonly string[]>>
  >;
};

const ORG_ROUTE = "apps/app/app/(authenticated)/[orgSlug]";

export const FEATURE_LAYOUT_MANIFEST: Readonly<
  Record<FeatureId, FeatureLayoutEntry>
> = {
  [FeatureId.Branches]: {
    id: FeatureId.Branches,
    label: "Branches",
    shells: FeatureShells.WebAndDesktop,
    routeIds: [ShellNavigationRouteId.Branches],
    aliases: ["branch", "pull-request"],
    filePrefixes: ["branch-", "branches-"],
    locations: {
      [FeatureLayer.WebRoute]: [
        `${ORG_ROUTE}/branches/`,
        `${ORG_ROUTE}/build/`,
      ],
      [FeatureLayer.WebHost]: ["apps/app/lib/branches/"],
      [FeatureLayer.SharedUi]: ["packages/app/branches/"],
      [FeatureLayer.DesktopRenderer]: [
        "apps/desktop/src/renderer/components/branches/",
        "apps/desktop/src/renderer/shared-branches/",
      ],
      [FeatureLayer.DesktopShared]: [
        "apps/desktop/src/shared/shared-branches-contract",
      ],
      [FeatureLayer.DesktopMain]: [
        "apps/desktop/src/main/branch/",
        "apps/desktop/src/main/database/branch-",
        "apps/desktop/src/main/enrichment/branch-",
        "apps/desktop/src/main/telemetry/branch-",
      ],
      [FeatureLayer.Api]: [
        "apps/api/app/branches/",
        "apps/api/lib/branch",
        "apps/api/app/agent-sessions/service/artifact-links/branch-",
        "apps/api/app/webhooks/github/handlers/branch-",
      ],
      [FeatureLayer.Contracts]: [
        "packages/api/src/types/branch",
        "packages/api/src/branch-",
      ],
      [FeatureLayer.PureLogic]: ["packages/lib/branches/"],
    },
  },
  [FeatureId.Sessions]: {
    id: FeatureId.Sessions,
    label: "Sessions",
    shells: FeatureShells.WebAndDesktop,
    routeIds: [ShellNavigationRouteId.Sessions],
    aliases: ["agent-sessions", "agents (packages/app slice)", "session"],
    filePrefixes: ["session-", "sessions-", "agent-session"],
    locations: {
      [FeatureLayer.WebRoute]: [
        `${ORG_ROUTE}/sessions/`,
        "apps/app/app/(authenticated)/sessions/",
        "apps/app/app/(authenticated)/sessions-route-state",
      ],
      [FeatureLayer.WebHost]: ["apps/app/components/agent-sessions/"],
      [FeatureLayer.SharedUi]: [
        "packages/app/agents/",
        "packages/app/shared/counts/session-count-",
        "packages/app/shared/lib/sessions-scroll-contract",
        // ISS-14615: the session cost card and its rollup, shared by every
        // artifact list's summary row.
        "packages/app/shared/components/session-cost-card",
        "packages/app/shared/lib/session-cost",

        "packages/app/shared/components/session-cost/",
        "packages/app/shared/lib/session-cost/",
        "packages/app/shared/components/generic-artifact-surface/preview/components/experimental/session/",
        "packages/app/insights/components/overview/session-mesh-impact",
      ],
      [FeatureLayer.DesktopRenderer]: [
        "apps/desktop/src/renderer/components/sessions/",
        "apps/desktop/src/renderer/shared-agent-sessions/",
      ],
      [FeatureLayer.DesktopShared]: [
        "apps/desktop/src/shared/shared-agent-sessions-contract",
        "apps/desktop/src/shared/session-",
        "apps/desktop/src/shared/local-session-source-status",
      ],
      [FeatureLayer.DesktopMain]: [
        "apps/desktop/src/main/session/",
        "apps/desktop/src/main/session-mesh/",
        "apps/desktop/src/main/agent-sync/",
        "apps/desktop/src/main/transcript-sync/",
        "apps/desktop/src/main/database/session",
        "apps/desktop/src/main/dashboard/agent-dashboard-session-",
        "apps/desktop/src/main/collectors/engine/session-",
        "apps/desktop/src/main/database/agent-session",
        "apps/desktop/src/main/database/db-host/session-",
      ],
      [FeatureLayer.Api]: [
        "apps/api/app/agent-sessions/",
        "apps/api/lib/agent-session",
        "apps/api/lib/desktop-agent-session",
        "apps/api/app/artifacts/session-displayed-status-",
        "apps/api/lib/observability/session-ingestion-",
        "apps/api/lib/session-pr-links",
        "apps/api/lib/observability/session-mesh-impact-",
        "apps/api/app/cron/audit-data-invariants/session-mesh-impact-",
      ],
      [FeatureLayer.Contracts]: [
        "packages/api/src/types/agent-session",
        "packages/api/src/types/session",
        "packages/api/src/agent-session-",
        "packages/api/src/session-",
        "packages/api/src/utils/session-",
      ],
      [FeatureLayer.PureLogic]: [
        "packages/lib/sessions/",
        "packages/lib/agent-sessions/",
        "packages/lib/session-trace/",

        "packages/lib/harness/session-",
      ],
    },
  },
  [FeatureId.Agents]: {
    id: FeatureId.Agents,
    label: "Agents",
    shells: FeatureShells.WebAndDesktop,
    routeIds: [ShellNavigationRouteId.Agents],
    aliases: ["agent-components", "components"],
    filePrefixes: ["agent-component"],
    locations: {
      [FeatureLayer.WebRoute]: [`${ORG_ROUTE}/agents/`],
      [FeatureLayer.SharedUi]: ["packages/app/agents/"],
      [FeatureLayer.DesktopRenderer]: [
        "apps/desktop/src/renderer/components/agents/",
        "apps/desktop/src/renderer/shared-agent-sessions/local-agent-components-data-source",
      ],
      [FeatureLayer.DesktopShared]: [
        "apps/desktop/src/shared/shared-agent-components-contract",
        "apps/desktop/src/shared/agent-component-install-contract",
      ],
      [FeatureLayer.DesktopMain]: [
        "apps/desktop/src/main/agent-component-install/",
        "apps/desktop/src/main/agent-sync/agent-component",
        "apps/desktop/src/main/dashboard/agent-component",
        "apps/desktop/src/main/dashboard/shared-agent-components-",
        "apps/desktop/src/main/database/component",
        "apps/desktop/src/main/packs/",
      ],
      [FeatureLayer.Api]: ["apps/api/app/agent-components/"],
      [FeatureLayer.Contracts]: [
        "packages/api/src/types/agent-component",
        "packages/api/src/agent-component-",
        "packages/api/src/utils/agent-component-",
      ],
    },
  },
  [FeatureId.Documents]: {
    id: FeatureId.Documents,
    label: "Documents",
    shells: FeatureShells.WebAndDesktop,
    routeIds: [ShellNavigationRouteId.Documents, ShellNavigationRouteId.Issues],
    aliases: ["issues", "prds", "implementation-plans"],
    filePrefixes: ["document-", "documents-"],
    locations: {
      [FeatureLayer.WebRoute]: [
        `${ORG_ROUTE}/documents/`,
        `${ORG_ROUTE}/issues/`,
      ],
      [FeatureLayer.SharedUi]: ["packages/app/documents/"],
      [FeatureLayer.DesktopRenderer]: [
        "apps/desktop/src/renderer/components/documents/",
      ],
      [FeatureLayer.Api]: ["apps/api/app/documents/"],
      [FeatureLayer.DesktopMain]: ["apps/desktop/src/main/ipc/document-"],
      [FeatureLayer.Contracts]: ["packages/api/src/types/document"],
    },
  },
  [FeatureId.Inbox]: {
    id: FeatureId.Inbox,
    label: "Inbox",
    shells: FeatureShells.WebAndDesktop,
    routeIds: [ShellNavigationRouteId.Inbox],
    aliases: [],
    filePrefixes: ["inbox-"],
    locations: {
      [FeatureLayer.WebRoute]: [`${ORG_ROUTE}/inbox/`],
      [FeatureLayer.WebHost]: [
        "apps/app/app/(authenticated)/components/inbox-",
      ],
      [FeatureLayer.SharedUi]: ["packages/app/inbox/"],
      [FeatureLayer.DesktopRenderer]: [
        "apps/desktop/src/renderer/components/inbox/",
      ],
      [FeatureLayer.Api]: ["apps/api/app/notifications/"],
      [FeatureLayer.Contracts]: [
        "packages/api/src/types/inbox-delete-flag",
        "packages/api/src/types/inbox-nav-flag",
        "packages/api/src/types/notification",
      ],
    },
  },
  [FeatureId.MyTasks]: {
    id: FeatureId.MyTasks,
    label: "My Tasks",
    shells: FeatureShells.WebOnly,
    routeIds: [ShellNavigationRouteId.MyTasks],
    aliases: [],
    filePrefixes: ["my-task"],
    locations: {
      [FeatureLayer.WebRoute]: [`${ORG_ROUTE}/my-artifacts/`],
      [FeatureLayer.SharedUi]: ["packages/app/my-tasks/"],
    },
  },
};

export const FEATURE_IDS: readonly FeatureId[] = Object.values(FeatureId);

export function featureLocations(
  id: FeatureId,
  layer: FeatureLayer
): readonly string[] {
  return FEATURE_LAYOUT_MANIFEST[id].locations[layer] ?? [];
}

export function allFeatureLocations(id: FeatureId): readonly string[] {
  return FEATURE_LAYERS.flatMap((layer) => featureLocations(id, layer));
}

export function featuresOwningPath(path: string): readonly FeatureId[] {
  return FEATURE_IDS.filter((id) =>
    allFeatureLocations(id).some((location) => path.startsWith(location))
  );
}
