import { DevToolsSetting } from "./dev-tools-settings";

export const DEV_TOOLS_LABEL = "Dev Tools";

export const DEV_TOOLS_FEATURE_FLAGS_TITLE = "Feature flags";

export const DEV_TOOLS_RESET_TO_PROD_LABEL = "Reset to prod";

export const DEV_TOOLS_SETTING_LABELS: Readonly<
  Record<DevToolsSetting, string>
> = {
  [DevToolsSetting.On]: "On",
  [DevToolsSetting.Off]: "Off",
};

export const DEV_TOOLS_ALL_FLAGS_LABEL = "All flags";

export const DEV_TOOLS_ON_THIS_PAGE_LABEL = "On this page";

export const DEV_TOOLS_UNKNOWN_LABEL = "Unknown";

const DEV_TOOLS_LOCAL_OVERRIDE_LABEL = "local override";

export const DEV_TOOLS_OVERRIDDEN_SETTING_LABELS: Readonly<
  Record<DevToolsSetting, string>
> = {
  [DevToolsSetting.On]: `${DEV_TOOLS_SETTING_LABELS[DevToolsSetting.On]}, ${DEV_TOOLS_LOCAL_OVERRIDE_LABEL}`,
  [DevToolsSetting.Off]: `${DEV_TOOLS_SETTING_LABELS[DevToolsSetting.Off]}, ${DEV_TOOLS_LOCAL_OVERRIDE_LABEL}`,
};
