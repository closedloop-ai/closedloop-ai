import { z } from "zod";
import {
  DEFAULT_SETTINGS_PANEL_INTENT,
  isSettingsPanelId,
  resolveRetiredSettingsPanelId,
  SETTINGS_INTENT_PARAM,
  SETTINGS_PANEL_PARAM,
  SETTINGS_RETURN_TO_PARAM,
  type SettingsPanelIntent,
  SettingsPanelIntent as SettingsPanelIntentValues,
} from "./settings-panel.ts";
import {
  isInternalReturnTo,
  type SettingsRouteParams,
} from "./settings-route-links.ts";

const searchParamValueSchema = z
  .union([z.string(), z.array(z.string())])
  .optional();

function firstParamValue(raw: string | readonly string[]): string | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (typeof value !== "string") {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

function readParam(bag: unknown, key: string): string | null {
  if (typeof bag !== "object" || bag === null) {
    return null;
  }
  const parsed = searchParamValueSchema.safeParse(
    Object.getOwnPropertyDescriptor(bag, key)?.value
  );
  if (!(parsed.success && parsed.data !== undefined)) {
    return null;
  }
  return firstParamValue(parsed.data);
}

function toParamBag(raw: unknown): unknown {
  if (!(raw instanceof URLSearchParams)) {
    return raw;
  }
  const bag: Record<string, readonly string[]> = Object.create(null);
  for (const key of new Set(raw.keys())) {
    bag[key] = raw.getAll(key);
  }
  return bag;
}

export function parseSettingsRouteParams(input: unknown): SettingsRouteParams {
  const raw = toParamBag(input);
  const rawPanel = readParam(raw, SETTINGS_PANEL_PARAM);
  const requestedPanel =
    rawPanel === null ? null : resolveRetiredSettingsPanelId(rawPanel);
  const requestedIntent = readParam(raw, SETTINGS_INTENT_PARAM);
  const requestedReturnTo = readParam(raw, SETTINGS_RETURN_TO_PARAM);

  const intentIsKnown =
    requestedIntent !== null &&
    (Object.values(SettingsPanelIntentValues) as string[]).includes(
      requestedIntent
    );

  return {
    panel: isSettingsPanelId(requestedPanel) ? requestedPanel : null,
    requestedPanel,
    intent: intentIsKnown
      ? (requestedIntent as SettingsPanelIntent)
      : DEFAULT_SETTINGS_PANEL_INTENT,
    returnTo:
      requestedReturnTo !== null && isInternalReturnTo(requestedReturnTo)
        ? requestedReturnTo
        : null,
  };
}
