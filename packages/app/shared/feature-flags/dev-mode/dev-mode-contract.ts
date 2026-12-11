import { DEV_MODE_FLAG_KEY } from "@repo/api/src/types/dev-mode-flag";

export const DEV_MODE_STORAGE_KEY = "closedloop:dev-mode";

export const DEV_MODE_EXEMPT_FLAG_KEYS: readonly string[] = [DEV_MODE_FLAG_KEY];

export const DEV_MODE_CONTROL_LABEL = "Dev mode";

export const DEV_MODE_CUSTOMER_VIEW_SCOPE_NOTE =
  "Dev mode off hides internal-only features. Your data is unchanged, so this is not what a customer would see.";
