import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  ownedUsageOrganization,
  sessionWithUsage,
} from "@/__tests__/support/agent-sessions/attribution/owned-usage.test-fixtures";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  explainAnalyzeIndexPathsAfter,
  type PlanNode,
  relationScans,
} from "@/__tests__/utils/explain-plan";
import { sessionAllocationStatement } from "./session-allocation-statement";

const tracker = createCommittedTestOrganizationTracker();
const PARENT_START = new Date("2026-10-19T10:00:00.000Z");
const FORK_START = new Date("2026-10-19T11:00:00.000Z");
const FORK_EVENTS = 10;
const CROWD_EVENTS = 2000;
const SHARED_UUID = "entry-shared";
const ROWS_PER_FORK_EVENT = 5;

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-15258 the fork read of the allocation statement",
  () => {
    afterEach(() => tracker.cleanup());

    it(`reads at most ${ROWS_PER_FORK_EVENT * FORK_EVENTS} token-event rows for a ${FORK_EVENTS}-event fork beside ${CROWD_EVENTS} events in the owner's other session, with no bitmap to combine the identity indexes`, async () => {
      const org = await ownedUsageOrganization(tracker);
      await sessionWithUsage(
        org,
        "crowd",
        PARENT_START,
        Array.from({ length: CROWD_EVENTS }, (_unused, index) => ({
          uuid: `crowd-${index}`,
          input: 1n,
        }))
      );
      await sessionWithUsage(org, "parent", PARENT_START, [
        { uuid: SHARED_UUID, input: 100n },
      ]);
      const fork = await sessionWithUsage(
        org,
        "fork",
        FORK_START,
        Array.from({ length: FORK_EVENTS }, (_unused, index) => ({
          uuid: index === 0 ? SHARED_UUID : `fork-${index}`,
          input: 1n,
        }))
      );

      const plan = await explainAnalyzeIndexPathsAfter(
        [],
        sessionAllocationStatement(fork, {
          segments: [],
          operations: [],
          workItemRecipients: new Map(),
          recipients: [],
          readFrom: undefined,
          window: {},
        })
      );

      expect(tokenEventRowsRead(plan)).toBeLessThanOrEqual(
        ROWS_PER_FORK_EVENT * FORK_EVENTS
      );
    });
  }
);

function tokenEventRowsRead(plan: PlanNode): number {
  return relationScans(plan, "agent_session_token_events").reduce(
    (total, scan) =>
      total +
      ((scan["Actual Rows"] ?? 0) + (scan["Rows Removed by Filter"] ?? 0)) *
        (scan["Actual Loops"] ?? 0),
    0
  );
}
