import {
  DEFAULT_SETTINGS_PANEL_INTENT,
  SETTINGS_CLOSE_ROUTE,
  SETTINGS_INTENT_PARAM,
  SETTINGS_PANEL_PARAM,
  SETTINGS_RETURN_TO_PARAM,
  SETTINGS_ROUTE,
  SettingsPanelId,
  type SettingsPanelIntent,
} from "./settings-panel.ts";

export type SettingsRouteParams = {
  panel: SettingsPanelId | null;
  requestedPanel: string | null;
  intent: SettingsPanelIntent;
  returnTo: string | null;
};

export function isInternalReturnTo(value: string): boolean {
  if (!value.startsWith("/") || value.startsWith("//")) {
    return false;
  }
  return !(
    value.includes("\\") ||
    [...value].some((character) => character < " " || character === "\u007f")
  );
}

export type SettingsPanelRouteInput = {
  panel?: SettingsPanelId;
  intent?: SettingsPanelIntent;
  returnTo?: string | null;
};

export function buildSettingsPanelRoute(
  input: SettingsPanelRouteInput = {}
): string {
  const params = new URLSearchParams();
  if (input.panel !== undefined) {
    params.set(SETTINGS_PANEL_PARAM, input.panel);
  }
  if (
    input.intent !== undefined &&
    input.intent !== DEFAULT_SETTINGS_PANEL_INTENT
  ) {
    params.set(SETTINGS_INTENT_PARAM, input.intent);
  }
  if (
    input.returnTo !== undefined &&
    input.returnTo !== null &&
    isInternalReturnTo(input.returnTo)
  ) {
    params.set(SETTINGS_RETURN_TO_PARAM, input.returnTo);
  }
  const query = params.toString();
  return query.length === 0 ? SETTINGS_ROUTE : `${SETTINGS_ROUTE}?${query}`;
}

export function buildMembersSettingsRoute(
  input: Omit<SettingsPanelRouteInput, "panel"> = {}
): string {
  return buildSettingsPanelRoute({
    ...input,
    panel: SettingsPanelId.Members,
  });
}

export function resolveSettingsCloseRoute(
  params: Pick<SettingsRouteParams, "returnTo">,
  buildOrgPath: (orgRelativePath: string) => string
): string {
  return params.returnTo ?? buildOrgPath(SETTINGS_CLOSE_ROUTE);
}

export const ANTHROPIC_API_KEY_CARD_ANCHOR = "anthropic-api-key";
