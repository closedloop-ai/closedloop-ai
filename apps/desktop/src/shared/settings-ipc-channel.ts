export const SettingsIpcChannel = {
  GetSettings: "desktop:get-settings",
  UpdateSettings: "desktop:update-settings",
} as const;

export type SettingsIpcChannel =
  (typeof SettingsIpcChannel)[keyof typeof SettingsIpcChannel];
