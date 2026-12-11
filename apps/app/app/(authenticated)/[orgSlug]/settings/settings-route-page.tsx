import { SETTINGS_PANEL_PARAM } from "@repo/api/src/types/settings-panel";
import { hasAdminRole } from "@repo/app/shared/lib/role-utils";
import { auth } from "@repo/auth/server";
import { resolveLegacyTabForV2Panel } from "@/lib/settings-migration/settings-deep-link-adapters";
import { SettingsRouteRoot } from "./settings-route-root";
import {
  resolveSettingsV2RouteState,
  type SettingsRoutePresentation,
} from "./settings-route-state";
import {
  ADMIN_SETTINGS_TABS,
  BASE_SETTINGS_TABS,
  DEFAULT_SETTINGS_TAB,
  SETTINGS_INTEGRATION_CALLBACK_PARAMS,
  type SettingsIntegrationCallbackParam,
  SettingsTab,
} from "./settings-tabs";

export type SettingsPageProperties = {
  searchParams: Promise<
    { tab?: string | string[]; panel?: string | string[] } & Partial<
      Record<SettingsIntegrationCallbackParam, string | string[]>
    >
  >;
};

export type SettingsRoutePageProperties = SettingsPageProperties & {
  presentation: SettingsRoutePresentation;
};

export async function SettingsRoutePage({
  searchParams,
  presentation,
}: Readonly<SettingsRoutePageProperties>) {
  const [{ has }, params] = await Promise.all([auth(), searchParams]);
  const isAdmin = hasAdminRole(has);
  const requestedTab = getRequestedTab(params.tab);
  const allowedTabs = isAdmin
    ? [...BASE_SETTINGS_TABS, ...ADMIN_SETTINGS_TABS]
    : BASE_SETTINGS_TABS;
  const isIntegrationCallback = SETTINGS_INTEGRATION_CALLBACK_PARAMS.some(
    (key) => hasSearchParamValue(params[key])
  );
  const initialTab = resolveInitialTab({
    isIntegrationCallback,
    requestedTab,
    aliasedTab: resolveLegacyTabForV2Panel(params[SETTINGS_PANEL_PARAM]),
    allowedTabs,
  });

  return (
    <SettingsRouteRoot
      initialTab={initialTab}
      isAdmin={isAdmin}
      presentation={presentation}
      v2={resolveSettingsV2RouteState(params)}
    />
  );
}

function getRequestedTab(tab: string | string[] | undefined): string | null {
  if (typeof tab === "string") {
    return tab;
  }

  if (Array.isArray(tab)) {
    return tab[0] ?? null;
  }

  return null;
}

function resolveInitialTab(input: {
  isIntegrationCallback: boolean;
  requestedTab: string | null;
  aliasedTab: string | null;
  allowedTabs: readonly string[];
}): string {
  if (input.isIntegrationCallback) {
    return SettingsTab.Integrations;
  }
  if (input.requestedTab && input.allowedTabs.includes(input.requestedTab)) {
    return input.requestedTab;
  }
  if (input.aliasedTab && input.allowedTabs.includes(input.aliasedTab)) {
    return input.aliasedTab;
  }
  return DEFAULT_SETTINGS_TAB;
}

function hasSearchParamValue(value: string | string[] | undefined): boolean {
  if (Array.isArray(value)) {
    return value.some((entry) => entry.length > 0);
  }
  return Boolean(value);
}
