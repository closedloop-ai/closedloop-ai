import { DISPLAYED_STATUS_PARITY_CASES } from "@repo/api/src/agent-session-displayed-status-parity.test-fixtures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  freezeParityClock,
  toRecord,
} from "@/__tests__/support/agent-sessions/displayed-status-facet.test-harness";
import { projectDisplayedSessionStatus } from "./session-status-projection";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

describe("Sessions displayed-status parity (ISS-4556 / ISS-4559)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    freezeParityClock();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  for (const parityCase of DISPLAYED_STATUS_PARITY_CASES) {
    it(`projects the displayed status: ${parityCase.name}`, () => {
      expect(projectDisplayedSessionStatus(toRecord(parityCase))).toBe(
        parityCase.displayedStatus
      );
    });
  }
});
