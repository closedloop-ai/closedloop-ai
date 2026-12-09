import type { ReactNode } from "react";
import { SESSION_LIMIT_SOURCES, type SessionLimits } from "../types";
import { SessionLimitsDetail } from "./session-limits-detail";

const meta = {
  title: "Primitives v1.0/Data Display/Session Limits Detail",
  component: SessionLimitsDetail,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "centered",
  },
};

export default meta;

const NOW = new Date("2026-07-19T12:00:00.000Z");
const TIME_ZONE = "UTC";

function limits(overrides: Partial<SessionLimits> = {}): SessionLimits {
  return {
    fiveHour: { utilization: 42, resetsAt: "2026-07-19T15:00:00.000Z" },
    sevenDay: { utilization: 70, resetsAt: "2026-07-21T12:00:00.000Z" },
    sevenDayOpus: null,
    sevenDaySonnet: null,
    extraUsage: null,
    fetchedAt: "2026-07-19T11:55:00.000Z",
    source: SESSION_LIMIT_SOURCES.UsageApi,
    ...overrides,
  };
}

function drawerFrame(children: ReactNode) {
  return <div className="w-96 rounded-md bg-background p-4">{children}</div>;
}

export const PrimaryWindows = {
  render: () =>
    drawerFrame(
      <SessionLimitsDetail limits={limits()} now={NOW} timeZone={TIME_ZONE} />
    ),
};

export const EveryWindow = {
  render: () =>
    drawerFrame(
      <SessionLimitsDetail
        limits={limits({
          sevenDaySonnet: {
            utilization: 55,
            resetsAt: "2026-07-21T12:00:00.000Z",
          },
          sevenDayOpus: {
            utilization: 12,
            resetsAt: "2026-07-21T12:00:00.000Z",
          },
          extraUsage: {
            isEnabled: true,
            monthlyLimitUsd: 20,
            usedCreditsUsd: 3.5,
            utilization: 17.5,
          },
        })}
        now={NOW}
        timeZone={TIME_ZONE}
      />
    ),
};

export const SonnetWeekOnly = {
  render: () =>
    drawerFrame(
      <SessionLimitsDetail
        limits={limits({
          fiveHour: null,
          sevenDay: null,
          sevenDaySonnet: {
            utilization: 55,
            resetsAt: "2026-07-21T12:00:00.000Z",
          },
        })}
        now={NOW}
        timeZone={TIME_ZONE}
      />
    ),
};

export const ExtraUsageEnabled = {
  render: () =>
    drawerFrame(
      <SessionLimitsDetail
        limits={limits({
          extraUsage: {
            isEnabled: true,
            monthlyLimitUsd: 20,
            usedCreditsUsd: 3.5,
            utilization: 17.5,
          },
        })}
        now={NOW}
        timeZone={TIME_ZONE}
      />
    ),
};

export const StaleSnapshot = {
  render: () =>
    drawerFrame(
      <SessionLimitsDetail
        limits={limits({ fetchedAt: "2026-07-19T11:20:00.000Z" })}
        now={NOW}
        timeZone={TIME_ZONE}
      />
    ),
};

export const NothingAvailable = {
  render: () =>
    drawerFrame(
      <SessionLimitsDetail
        limits={limits({ fiveHour: null, sevenDay: null })}
        now={NOW}
        timeZone={TIME_ZONE}
      />
    ),
};
