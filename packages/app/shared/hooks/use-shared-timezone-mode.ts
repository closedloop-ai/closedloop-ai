"use client";

import {
  DEFAULT_TIMEZONE_MODE,
  type TimezoneMode,
} from "../lib/date-window-timezone-mode";
export type SharedTimezoneModeState = {
  timezoneMode: TimezoneMode;
  setTimezoneMode: ((mode: TimezoneMode) => void) | undefined;
  isTimezoneModeReady: boolean;
};
export function useSharedTimezoneMode(
  _surface: string
): SharedTimezoneModeState {
  return {
    timezoneMode: DEFAULT_TIMEZONE_MODE,
    setTimezoneMode: undefined,
    isTimezoneModeReady: true,
  };
}
