import type { ReactNode } from "react";
import type { RateLimit } from "../types";
import { LimitBar } from "./limit-bar";

const meta = {
  title: "Composites v1.0/Session Limits/Limit Bar",
  component: LimitBar,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "centered",
  },
};

export default meta;

const NOW = new Date("2026-07-19T12:00:00.000Z");
const TIME_ZONE = "UTC";
const RESETS_AT = "2026-07-19T15:00:00.000Z";

function limit(utilization: number, resetsAt: string | null = RESETS_AT) {
  return { utilization, resetsAt } satisfies RateLimit;
}

function sidebarFrame(children: ReactNode) {
  return (
    <div className="w-56 rounded-md bg-sidebar p-2 text-sidebar-foreground">
      {children}
    </div>
  );
}

function drawerFrame(children: ReactNode) {
  return <div className="w-96 rounded-md bg-background p-4">{children}</div>;
}

export const UrgencyScale = {
  tags: ["!manifest"],
  render: () =>
    sidebarFrame(
      <div className="flex flex-col gap-3">
        <LimitBar
          limit={limit(20)}
          now={NOW}
          timeZone={TIME_ZONE}
          title="Resting (20%)"
        />
        <LimitBar
          limit={limit(74)}
          now={NOW}
          timeZone={TIME_ZONE}
          title="Just under warning (74%)"
        />
        <LimitBar
          limit={limit(75)}
          now={NOW}
          timeZone={TIME_ZONE}
          title="Warning (75%)"
        />
        <LimitBar
          limit={limit(89)}
          now={NOW}
          timeZone={TIME_ZONE}
          title="Just under destructive (89%)"
        />
        <LimitBar
          limit={limit(90)}
          now={NOW}
          timeZone={TIME_ZONE}
          title="Destructive (90%)"
        />
        <LimitBar
          limit={limit(100)}
          now={NOW}
          timeZone={TIME_ZONE}
          title="At the ceiling (100%)"
        />
      </div>
    ),
};

export const Resting = {
  render: () =>
    sidebarFrame(
      <LimitBar
        limit={limit(42)}
        now={NOW}
        timeZone={TIME_ZONE}
        title="Current session"
      />
    ),
};

export const Warning = {
  render: () =>
    sidebarFrame(
      <LimitBar
        limit={limit(78)}
        now={NOW}
        timeZone={TIME_ZONE}
        title="Current session"
      />
    ),
};

export const Destructive = {
  render: () =>
    sidebarFrame(
      <LimitBar
        limit={limit(94)}
        now={NOW}
        timeZone={TIME_ZONE}
        title="Current session"
      />
    ),
};

export const UsageUnknown = {
  render: () =>
    sidebarFrame(
      <LimitBar
        limit={limit(Number.NaN, null)}
        now={NOW}
        timeZone={TIME_ZONE}
        title="Current session"
      />
    ),
};

export const WithResetDateTime = {
  render: () =>
    drawerFrame(
      <LimitBar
        limit={limit(78)}
        now={NOW}
        showResetDateTime
        timeZone={TIME_ZONE}
        title="Current session"
      />
    ),
};

export const WithSubtextAndResetDateTime = {
  render: () =>
    drawerFrame(
      <LimitBar
        limit={limit(82)}
        now={NOW}
        showResetDateTime
        subtext="$3.50 of $20.00"
        timeZone={TIME_ZONE}
        title="Extra usage"
      />
    ),
};
