export const DevToolsSetting = {
  On: "on",
  Off: "off",
} as const;
export type DevToolsSetting =
  (typeof DevToolsSetting)[keyof typeof DevToolsSetting];

export type DevToolsSettings = Readonly<Record<string, boolean>>;

export const DEV_TOOLS_SETTING_ORDER: readonly DevToolsSetting[] =
  Object.values(DevToolsSetting);

export function isDevToolsSetting(value: string): value is DevToolsSetting {
  return (DEV_TOOLS_SETTING_ORDER as readonly string[]).includes(value);
}

export function isDevToolsControlOverridden(
  settings: DevToolsSettings,
  controlId: string
): boolean {
  return Object.hasOwn(settings, controlId);
}

export function resolveDevToolsSetting(
  settings: DevToolsSettings,
  controlId: string,
  defaultValue: boolean | undefined
): DevToolsSetting | undefined {
  const value = isDevToolsControlOverridden(settings, controlId)
    ? settings[controlId]
    : defaultValue;
  if (value === undefined) {
    return undefined;
  }
  return value ? DevToolsSetting.On : DevToolsSetting.Off;
}

export function applyDevToolsSetting(
  settings: DevToolsSettings,
  controlId: string,
  setting: DevToolsSetting,
  defaultValue: boolean | undefined
): DevToolsSettings {
  if (isDevToolsDefaultSetting(setting, defaultValue)) {
    return Object.fromEntries(
      Object.entries(settings).filter(([id]) => id !== controlId)
    );
  }
  return { ...settings, [controlId]: setting === DevToolsSetting.On };
}

export function isDevToolsDefaultSetting(
  setting: DevToolsSetting,
  defaultValue: boolean | undefined
): boolean {
  return (
    defaultValue !== undefined &&
    (setting === DevToolsSetting.On) === defaultValue
  );
}
