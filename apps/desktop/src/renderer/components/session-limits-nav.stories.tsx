import { SessionLimitsNav } from "@repo/app/session-limits/components/session-limits-nav";
import {
  type SessionLimits,
  type SessionLimitsState,
  SessionLimitsStatus,
} from "@repo/app/session-limits/types";
import type { ReactNode } from "react";

const meta = {
  title: "Composites v1.0/Desktop Shell/Session Limits Nav",
  tags: ["deprecated"],
  component: SessionLimitsNav,
  parameters: {
    layout: "centered",
  },
};

export default meta;

const NOW = new Date("2026-07-19T12:00:00.000Z");
const TIME_ZONE = "UTC";

function baseLimits(overrides: Partial<SessionLimits> = {}): SessionLimits {
  return {
    fiveHour: { utilization: 42, resetsAt: "2026-07-19T15:00:00.000Z" },
    sevenDay: { utilization: 70, resetsAt: "2026-07-21T12:00:00.000Z" },
    sevenDayOpus: { utilization: 12, resetsAt: "2026-07-21T12:00:00.000Z" },
    sevenDaySonnet: { utilization: 55, resetsAt: "2026-07-21T12:00:00.000Z" },
    extraUsage: {
      isEnabled: true,
      monthlyLimitUsd: 20,
      usedCreditsUsd: 3.5,
      utilization: 17.5,
    },
    fetchedAt: "2026-07-19T11:59:00.000Z",
    source: "usage_api",
    ...overrides,
  };
}

function ready(limits: SessionLimits): SessionLimitsState {
  return { status: SessionLimitsStatus.Ready, limits };
}

function sidebarFrame(children: ReactNode) {
  return (
    <div className="w-56 rounded-md bg-sidebar p-2 text-sidebar-foreground">
      {children}
    </div>
  );
}

export const Populated = {
  render: () =>
    sidebarFrame(
      <SessionLimitsNav
        now={NOW}
        state={ready(baseLimits())}
        timeZone={TIME_ZONE}
      />
    ),
};

export const Loading = {
  render: () =>
    sidebarFrame(
      <SessionLimitsNav
        now={NOW}
        state={{ status: SessionLimitsStatus.Loading }}
        timeZone={TIME_ZONE}
      />
    ),
};

export const UnavailableNoCredential = {
  render: () =>
    sidebarFrame(
      <SessionLimitsNav
        now={NOW}
        state={{ status: SessionLimitsStatus.Unavailable }}
        timeZone={TIME_ZONE}
      />
    ),
};

export const StaleSnapshot = {
  render: () =>
    sidebarFrame(
      <SessionLimitsNav
        now={NOW}
        state={ready(baseLimits({ fetchedAt: "2026-07-19T11:20:00.000Z" }))}
        timeZone={TIME_ZONE}
      />
    ),
};

export const GenuineZero = {
  render: () =>
    sidebarFrame(
      <SessionLimitsNav
        now={NOW}
        state={ready(
          baseLimits({
            fiveHour: { utilization: 0, resetsAt: "2026-07-19T15:00:00.000Z" },
            sevenDay: { utilization: 0, resetsAt: "2026-07-21T12:00:00.000Z" },
          })
        )}
        timeZone={TIME_ZONE}
      />
    ),
};

export const NarrowestFit = {
  render: () =>
    sidebarFrame(
      <SessionLimitsNav
        now={NOW}
        state={ready(
          baseLimits({
            fiveHour: null,
            sevenDay: null,
            sevenDayOpus: null,
            sevenDaySonnet: {
              utilization: 100,
              resetsAt: "2026-07-21T12:00:00.000Z",
            },
            extraUsage: null,
          })
        )}
        timeZone={TIME_ZONE}
      />
    ),
};

export const UsageUnknown = {
  render: () =>
    sidebarFrame(
      <SessionLimitsNav
        now={NOW}
        state={ready(
          baseLimits({
            fiveHour: {
              utilization: Number.NaN,
              resetsAt: "2026-07-19T15:00:00.000Z",
            },
          })
        )}
        timeZone={TIME_ZONE}
      />
    ),
};

export const WeeklyWindowOnly = {
  render: () =>
    sidebarFrame(
      <SessionLimitsNav
        now={NOW}
        state={ready(baseLimits({ fiveHour: null }))}
        timeZone={TIME_ZONE}
      />
    ),
};
