export const TimezoneMode = {
  Local: "local",
  Utc: "utc",
} as const;

export type TimezoneMode = (typeof TimezoneMode)[keyof typeof TimezoneMode];

export const TIMEZONE_MODES = [TimezoneMode.Local, TimezoneMode.Utc] as const;

export const DEFAULT_TIMEZONE_MODE: TimezoneMode = TimezoneMode.Utc;

export const TIMEZONE_MODE_LABELS: Record<TimezoneMode, string> = {
  [TimezoneMode.Local]: "Local day boundary",
  [TimezoneMode.Utc]: "UTC day boundary",
};

export const TIMEZONE_MODE_SHORT_LABELS: Record<TimezoneMode, string> = {
  [TimezoneMode.Local]: "Local",
  [TimezoneMode.Utc]: "UTC",
};

export const TIMEZONE_MODE_CONTROL_LABEL = "Day boundary";

export const TIMEZONE_MODE_CONTROL_HINT =
  "Whether the range means your local calendar days or UTC ones";
