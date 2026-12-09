import { parseSettingsRouteParams } from "@repo/api/src/types/settings-route";
import type { SettingsRouteParams } from "@repo/api/src/types/settings-route-links";
import {
  type LegacySettingsDeepLink,
  resolveV2SettingsDeepLink,
  SettingsDeepLinkSource,
} from "@/lib/settings-migration/settings-deep-link-adapters";

export const SettingsRoutePresentation = {
  Full: "full",
  Intercepted: "intercepted",
} as const;

export type SettingsRoutePresentation =
  (typeof SettingsRoutePresentation)[keyof typeof SettingsRoutePresentation];

export const SettingsV2RouteKind = {
  Shell: "shell",
  LegacyCallback: "legacy-callback",
} as const;

export type SettingsV2RouteKind =
  (typeof SettingsV2RouteKind)[keyof typeof SettingsV2RouteKind];

export type SettingsV2RouteState =
  | { kind: typeof SettingsV2RouteKind.Shell; routeParams: SettingsRouteParams }
  | { kind: typeof SettingsV2RouteKind.LegacyCallback };

export function resolveSettingsV2RouteState(
  params: LegacySettingsDeepLink & { panel?: string | string[] }
): SettingsV2RouteState {
  const parsed = parseSettingsRouteParams(params);
  if (parsed.requestedPanel !== null) {
    return { kind: SettingsV2RouteKind.Shell, routeParams: parsed };
  }

  const deepLink = resolveV2SettingsDeepLink(params);
  if (deepLink.source === SettingsDeepLinkSource.UnownedCallback) {
    return { kind: SettingsV2RouteKind.LegacyCallback };
  }
  if (deepLink.source === SettingsDeepLinkSource.Default) {
    return { kind: SettingsV2RouteKind.Shell, routeParams: parsed };
  }
  return {
    kind: SettingsV2RouteKind.Shell,
    routeParams: {
      ...parsed,
      intent: deepLink.intent,
      panel: deepLink.panel,
      requestedPanel: deepLink.panel,
    },
  };
}
