export const SettingsDismissMode = {
  Overlay: "overlay",
  Cold: "cold",
} as const;

export type SettingsDismissMode =
  (typeof SettingsDismissMode)[keyof typeof SettingsDismissMode];

export type SettingsDismissal =
  | {
      mode: typeof SettingsDismissMode.Overlay;
      onDismiss: () => void;
    }
  | { mode: typeof SettingsDismissMode.Cold };
