import type { AgentSessionDetail } from "@repo/api/src/types/agent-session";
import {
  type DisplayedSessionStatus,
  SESSION_STATUS,
} from "@repo/api/src/types/session-status";
import { SESSION_STATUS_LABELS } from "@repo/api/src/types/session-status-display";
import { describe, expect, it } from "vitest";
import {
  FALLBACK_STATUS_DISPLAY,
  getStatusDisplay,
} from "../session-status-display";

const SKEWED_STATUS =
  "INACTIVE_FROM_A_NEWER_SERVER" as AgentSessionDetail["status"];

const ALL_STATUSES = Object.values(SESSION_STATUS) as DisplayedSessionStatus[];

describe("getStatusDisplay (ISS-7019)", () => {
  it("falls back to the Active entry on a missing entry, not a dedicated Unknown one", () => {
    expect(getStatusDisplay(SKEWED_STATUS)).toBe(FALLBACK_STATUS_DISPLAY);
    expect(FALLBACK_STATUS_DISPLAY.label).toBe(
      SESSION_STATUS_LABELS[SESSION_STATUS.ACTIVE]
    );
  });

  it("gives every status this build recognizes its own entry", () => {
    for (const status of ALL_STATUSES) {
      expect(getStatusDisplay(status).label).toBe(
        SESSION_STATUS_LABELS[status]
      );
    }
  });

  it("gives every status a distinct glyph", () => {
    const icons = ALL_STATUSES.map((status) => getStatusDisplay(status).icon);
    expect(new Set(icons).size).toBe(ALL_STATUSES.length);
  });
});
