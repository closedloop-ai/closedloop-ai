import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  createRecomputeQueueHarness,
  RECOMPUTE_QUEUE_NOW as NOW,
  readRecomputeRequest as readRequest,
} from "@/__tests__/support/agent-sessions/attribution/recompute-queue.test-harness";
import {
  parkTimedOutSessionAllocationRecomputes,
  readSessionAllocationRecomputeGenerations,
  releaseParkedSessionAllocationRecomputes,
  SessionAllocationRecomputeErrorCode,
} from "./session-allocation-recompute-queue";
import { SessionAllocationTimeoutPhase } from "./session-allocation-sql";

const { tracker, twoSessions, enqueue } = createRecomputeQueueHarness();

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-14489 timeout phase on parked recompute requests",
  () => {
    afterEach(async () => {
      await tracker.cleanup();
    });

    it("parks each waiting sibling under its own phase", async () => {
      const { organizationId, first, second } = await twoSessions();
      const sessionIds = [first.agentSessionId, second.agentSessionId];
      await enqueue(organizationId, sessionIds);

      const parked = await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations:
            await readSessionAllocationRecomputeGenerations(sessionIds),
          organizationId,
          sessionIds,
          timeoutPhases: new Map([
            [first.agentSessionId, SessionAllocationTimeoutPhase.Statement],
            [
              second.agentSessionId,
              SessionAllocationTimeoutPhase.BeforeStatement,
            ],
          ]),
        },
        NOW
      );

      expect(parked).toBe(2);
      expect(await readRequest(first.agentSessionId)).toMatchObject({
        lastErrorCode: SessionAllocationRecomputeErrorCode.StatementTimeout,
        lastTimeoutPhase: SessionAllocationTimeoutPhase.Statement,
      });
      expect(await readRequest(second.agentSessionId)).toMatchObject({
        lastErrorCode: SessionAllocationRecomputeErrorCode.StatementTimeout,
        lastTimeoutPhase: SessionAllocationTimeoutPhase.BeforeStatement,
      });
    });

    it("parks each sibling with no request yet under its own phase", async () => {
      const { organizationId, first, second } = await twoSessions();

      const parked = await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId,
          sessionIds: [first.agentSessionId, second.agentSessionId],
          timeoutPhases: new Map([
            [
              first.agentSessionId,
              SessionAllocationTimeoutPhase.BeforeStatement,
            ],
            [second.agentSessionId, SessionAllocationTimeoutPhase.Statement],
          ]),
        },
        NOW
      );

      expect(parked).toBe(2);
      expect((await readRequest(first.agentSessionId))?.lastTimeoutPhase).toBe(
        SessionAllocationTimeoutPhase.BeforeStatement
      );
      expect((await readRequest(second.agentSessionId))?.lastTimeoutPhase).toBe(
        SessionAllocationTimeoutPhase.Statement
      );
    });

    it("clears the phase with the code when a parked timeout is released", async () => {
      const { organizationId, first } = await twoSessions();
      await parkTimedOutSessionAllocationRecomputes(
        {
          observedGenerations: new Map(),
          organizationId,
          sessionIds: [first.agentSessionId],
          timeoutPhases: new Map([
            [first.agentSessionId, SessionAllocationTimeoutPhase.Statement],
          ]),
        },
        NOW
      );

      const released = await releaseParkedSessionAllocationRecomputes(
        { limit: 10, organizationId },
        NOW
      );

      expect(released).toEqual([first.agentSessionId]);
      expect(await readRequest(first.agentSessionId)).toMatchObject({
        lastErrorCode: null,
        lastTimeoutPhase: null,
      });
    });
  }
);
