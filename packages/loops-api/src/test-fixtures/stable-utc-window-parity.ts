export const PARITY_NOW_ISO = "2026-09-17T12:00:00.000Z";

export type ParityWindow = { startDate: string; endDate: string };

export const PARITY_WINDOW_BY_DAYS: Record<number, ParityWindow> = {
  7: {
    startDate: "2026-09-11T00:00:00.000Z",
    endDate: "2026-09-17T23:59:59.999Z",
  },
  30: {
    startDate: "2026-08-19T00:00:00.000Z",
    endDate: "2026-09-17T23:59:59.999Z",
  },
  90: {
    startDate: "2026-06-20T00:00:00.000Z",
    endDate: "2026-09-17T23:59:59.999Z",
  },
};

export const PARITY_WINDOW_DAYS = [7, 30, 90] as const;

export const PARITY_ELAPSED_END_ISO = "2026-09-17T12:00:00.000Z";

export const PARITY_PRIOR_WINDOW: ParityWindow = {
  startDate: "2026-09-04T00:00:00.000Z",
  endDate: "2026-09-10T12:00:00.000Z",
};

export const PARITY_NEXT_UTC_DAY_NOW_ISO = "2026-09-18T00:00:00.000Z";
export const PARITY_NEXT_UTC_DAY_WINDOW: ParityWindow = {
  startDate: "2026-09-12T00:00:00.000Z",
  endDate: "2026-09-18T23:59:59.999Z",
};

export const PARITY_FUTURE_LAST_ACTIVITY_ISO = "2026-09-18T06:00:00.000Z";
