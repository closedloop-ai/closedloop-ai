import {
  DURATION_SORT_PARITY_CASES,
  type DurationSortParityCase,
} from "@repo/api/src/session-duration-sort-parity.test-fixtures";
import type { AgentSessionListItem } from "@repo/api/src/types/agent-session";
import { createAgentSessionListItemFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { agentSessionToSessionTableRow } from "@repo/app/agents/lib/session-table-row";
import { formatDuration } from "@repo/app/shared/lib/format-utils";
import { describe, expect, it } from "vitest";

const NOW = new Date("2026-08-14T12:00:00.000Z");

function listItem(
  testCase: DurationSortParityCase,
  servedStatus: string
): AgentSessionListItem {
  const startedAt = new Date(NOW.getTime() - testCase.startedBeforeMs);
  return createAgentSessionListItemFixture({
    id: testCase.id,
    status: servedStatus,
    startedAt,
    lastActivityAt: new Date(NOW.getTime() - testCase.silentForMs),
    endedAt:
      testCase.endedAfterStartMs === null
        ? null
        : new Date(startedAt.getTime() + testCase.endedAfterStartMs),
    awaitingInputSince:
      testCase.awaitingInputSinceBeforeMs === null
        ? null
        : new Date(NOW.getTime() - testCase.awaitingInputSinceBeforeMs),
  });
}

function expectedLabel(spanMs: number): string {
  return formatDuration(new Date(0), new Date(spanMs));
}

describe("DURATION_SORT_PARITY_CASES is the Duration cell's own answer (ISS-6270)", () => {
  for (const testCase of DURATION_SORT_PARITY_CASES) {
    for (const servedStatus of testCase.servedStatuses) {
      it(`${testCase.name} (served as "${servedStatus}")`, () => {
        const row = agentSessionToSessionTableRow(
          listItem(testCase, servedStatus),
          null,
          { now: NOW }
        );
        if (testCase.displayedSpanMs === null) {
          expect(row.durationLabel).toBeNull();
          return;
        }
        expect(row.durationLabel).toBe(expectedLabel(testCase.displayedSpanMs));
      });
    }
  }

  it("covers both a blank-rendering and a measured population", () => {
    const blanks = DURATION_SORT_PARITY_CASES.filter(
      (c) => c.displayedSpanMs === null
    );
    const measured = DURATION_SORT_PARITY_CASES.filter(
      (c) => c.displayedSpanMs !== null
    );
    expect(blanks.length).toBeGreaterThan(0);
    expect(measured.length).toBeGreaterThan(0);
  });
});
