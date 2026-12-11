import type { ReactNode } from "react";
import { SESSION_LIMIT_SOURCES, type SessionLimits } from "../types";
import { SessionLimitsProvenance } from "./session-limits-provenance";

const meta = {
  title: "Composites v1.0/Session Limits/Session Limits Provenance",
  component: SessionLimitsProvenance,
  tags: ["deprecated", "autodocs"],
  parameters: {
    layout: "centered",
  },
};

export default meta;

const NOW = new Date("2026-07-19T12:00:00.000Z");
const TIME_ZONE = "UTC";

function provenance(
  fetchedAt: string | null,
  source: SessionLimits["source"] = SESSION_LIMIT_SOURCES.UsageApi
) {
  return { fetchedAt, source };
}

function drawerFrame(children: ReactNode) {
  return <div className="w-96 rounded-md bg-background p-4">{children}</div>;
}

export const CurrentWithSource = {
  render: () =>
    drawerFrame(
      <SessionLimitsProvenance
        limits={provenance("2026-07-19T11:55:00.000Z")}
        now={NOW}
        timeZone={TIME_ZONE}
      />
    ),
};

export const CurrentWithoutSource = {
  render: () =>
    drawerFrame(
      <SessionLimitsProvenance
        limits={provenance("2026-07-19T11:55:00.000Z", null)}
        now={NOW}
        timeZone={TIME_ZONE}
      />
    ),
};

export const Stale = {
  render: () =>
    drawerFrame(
      <SessionLimitsProvenance
        limits={provenance("2026-07-19T11:20:00.000Z")}
        now={NOW}
        timeZone={TIME_ZONE}
      />
    ),
};

export const StaleWithoutSource = {
  render: () =>
    drawerFrame(
      <SessionLimitsProvenance
        limits={provenance("2026-07-19T11:20:00.000Z", null)}
        now={NOW}
        timeZone={TIME_ZONE}
      />
    ),
};

export const NoCaptureTime = {
  render: () =>
    drawerFrame(
      <SessionLimitsProvenance
        limits={provenance(null)}
        now={NOW}
        timeZone={TIME_ZONE}
      />
    ),
};
