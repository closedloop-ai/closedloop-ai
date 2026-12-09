import {
  DEFAULT_SETTINGS_PANEL_ID,
  DEFAULT_SETTINGS_PANEL_INTENT,
  isSettingsPanelId,
  resolveRetiredSettingsPanelId,
  SETTINGS_PANEL_PARAM,
  type SettingsPanelId,
  type SettingsPanelIntent,
} from "@repo/api/src/types/settings-panel";
import {
  SETTINGS_INTEGRATION_CALLBACK_PARAMS,
  SETTINGS_TAB_PARAM,
  type SettingsIntegrationCallbackParam,
  type SettingsTab,
} from "@/app/(authenticated)/[orgSlug]/settings/settings-tabs";
import {
  LEGACY_SETTINGS_TAB_FRAGMENT_SUCCESSOR,
  LEGACY_SETTINGS_TAB_SUCCESSOR,
  RETAINED_LEGACY_SETTINGS_PATHS,
  SETTINGS_CALLBACK_V2_PANEL,
  V2_SETTINGS_PANEL_LEGACY_ORIGIN,
} from "./settings-migration-matrix";

const QUERY_OR_FRAGMENT = /[?#]/;

export const SettingsDeepLinkSource = {
  Callback: "callback",
  UnownedCallback: "unowned-callback",
  LegacyTab: "legacy-tab",
  Default: "default",
} as const;

export type SettingsDeepLinkSource =
  (typeof SettingsDeepLinkSource)[keyof typeof SettingsDeepLinkSource];

export type LegacySettingsDeepLink = {
  tab?: string | string[];
} & Partial<Record<SettingsIntegrationCallbackParam, string | string[]>>;

export type ResolvedV2SettingsDeepLink = {
  panel: SettingsPanelId;
  intent: SettingsPanelIntent;
  source: SettingsDeepLinkSource;
};

export function resolveV2SettingsDeepLink(
  link: LegacySettingsDeepLink
): ResolvedV2SettingsDeepLink {
  const callback = resolveCallbackDeepLink(link);
  if (callback) {
    return callback;
  }

  const tab = firstValue(link.tab);
  const successor = tab ? lookupTabSuccessor(tab) : undefined;
  if (successor) {
    return {
      panel: successor,
      intent: DEFAULT_SETTINGS_PANEL_INTENT,
      source: SettingsDeepLinkSource.LegacyTab,
    };
  }

  return {
    panel: DEFAULT_SETTINGS_PANEL_ID,
    intent: DEFAULT_SETTINGS_PANEL_INTENT,
    source: SettingsDeepLinkSource.Default,
  };
}

export function resolveLegacySettingsFragmentPanel(
  search: string,
  hash: string
): SettingsPanelId | null {
  const params = new URLSearchParams(search);
  if (firstValue(params.getAll(SETTINGS_PANEL_PARAM)) !== null) {
    return null;
  }
  const link: LegacySettingsDeepLink = {
    tab: params.getAll(SETTINGS_TAB_PARAM),
  };
  for (const key of SETTINGS_INTEGRATION_CALLBACK_PARAMS) {
    link[key] = params.getAll(key);
  }
  if (
    resolveV2SettingsDeepLink(link).source !== SettingsDeepLinkSource.LegacyTab
  ) {
    return null;
  }
  const tab = firstValue(link.tab);
  const fragment = readFragment(hash);
  if (tab === null || fragment === null) {
    return null;
  }
  const byFragment = Object.getOwnPropertyDescriptor(
    LEGACY_SETTINGS_TAB_FRAGMENT_SUCCESSOR,
    tab
  )?.value as Readonly<Record<string, SettingsPanelId>> | undefined;
  if (byFragment === undefined) {
    return null;
  }
  return (
    (Object.getOwnPropertyDescriptor(byFragment, fragment)?.value as
      | SettingsPanelId
      | undefined) ?? null
  );
}

export function resolveLegacyTabForV2Panel(
  panel: string | string[] | undefined
): SettingsTab | null {
  const value = firstValue(panel);
  if (!value) {
    return null;
  }
  const origin = lookupPanelOrigin(value);
  if (origin?.kind !== "tab") {
    return null;
  }
  return origin.tab;
}

export function isRetainedLegacySettingsPath(pathname: string): boolean {
  const settingsIndex = pathname.indexOf("/settings/");
  if (settingsIndex < 0) {
    return false;
  }
  const suffix = pathname.slice(settingsIndex).split(QUERY_OR_FRAGMENT)[0];
  return RETAINED_LEGACY_SETTINGS_PATHS.some(
    (retained) => suffix === retained || suffix.startsWith(`${retained}/`)
  );
}

function firstValue(raw: string | string[] | undefined): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === undefined || value.length === 0 ? null : value;
}

function readFragment(hash: string): string | null {
  const raw = hash.startsWith("#") ? hash.slice(1) : hash;
  if (raw.length === 0) {
    return null;
  }
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

function hasCallbackValue(raw: string | string[] | undefined): boolean {
  if (Array.isArray(raw)) {
    return raw.some((entry) => entry.length > 0);
  }
  return raw !== undefined && raw.length > 0;
}

function lookupTabSuccessor(tab: string) {
  return Object.getOwnPropertyDescriptor(LEGACY_SETTINGS_TAB_SUCCESSOR, tab)
    ?.value as (typeof LEGACY_SETTINGS_TAB_SUCCESSOR)[SettingsTab] | undefined;
}

function lookupPanelOrigin(panel: string) {
  const resolved = resolveRetiredSettingsPanelId(panel);
  return isSettingsPanelId(resolved)
    ? V2_SETTINGS_PANEL_LEGACY_ORIGIN[resolved]
    : undefined;
}

function resolveCallbackDeepLink(
  link: LegacySettingsDeepLink
): ResolvedV2SettingsDeepLink | null {
  const key = SETTINGS_INTEGRATION_CALLBACK_PARAMS.find((candidate) =>
    hasCallbackValue(link[candidate])
  );
  if (!key) {
    return null;
  }
  const panel = SETTINGS_CALLBACK_V2_PANEL[key];
  if (panel === null) {
    return {
      panel: DEFAULT_SETTINGS_PANEL_ID,
      intent: DEFAULT_SETTINGS_PANEL_INTENT,
      source: SettingsDeepLinkSource.UnownedCallback,
    };
  }
  return {
    panel,
    intent: DEFAULT_SETTINGS_PANEL_INTENT,
    source: SettingsDeepLinkSource.Callback,
  };
}
