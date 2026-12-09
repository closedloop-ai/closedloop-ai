import { describe, expect, it } from "vitest";
import {
  AGENT_HOUR,
  assistantRows,
  DAY,
  hasDatabase,
  humanRows,
  readHeatmapTotals,
  seedScope,
  seedSession,
} from "@/__tests__/support/insights/heatmap-round-trip-basis.test-helpers";
import { autoRollbackTransaction } from "../utils/db-helpers";

const stamps = (count: number) =>
  Array.from({ length: count }, () => `${DAY}T${AGENT_HOUR}:00:00.000Z`);

describe.skipIf(!hasDatabase)(
  "insights utilization heatmap — agent-turn basis for token-event-less sessions (ISS-9864)",
  () => {
    it("counts the derived key past the 100-row window the synced messages are capped at", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();
        await seedSession({
          ...scope,
          roundTrips: 0,
          messages: assistantRows(100),
          agentTurnTimestamps: stamps(150),
        });

        const { agent, human } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(150);
        expect(human).toBe(0);
      });
    });

    it("counts the key and ignores the $.messages rows it displaces", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();
        await seedSession({
          ...scope,
          roundTrips: 0,
          messages: assistantRows(3),
          agentTurnTimestamps: stamps(9),
        });

        const { agent } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(9);
      });
    });

    it("falls back to $.messages when the key is absent", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();
        await seedSession({
          ...scope,
          roundTrips: 0,
          messages: assistantRows(3),
        });

        const { agent } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(3);
      });
    });

    it("treats an EMPTY array as an authoritative zero and ignores $.messages", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();
        await seedSession({
          ...scope,
          roundTrips: 0,
          messages: assistantRows(3),
          agentTurnTimestamps: [],
        });

        const { agent } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(0);
      });
    });

    it("falls back when the key is present but not an array", async () => {
      for (const notAnArray of ["not-an-array", 5, null, { count: 5 }]) {
        await autoRollbackTransaction(async () => {
          const scope = await seedScope();
          await seedSession({
            ...scope,
            roundTrips: 0,
            messages: assistantRows(3),
            agentTurnTimestamps: notAnArray,
          });

          const { agent } = await readHeatmapTotals(
            scope.organizationId,
            scope.userId
          );

          expect(
            agent,
            `agentTurnTimestamps=${JSON.stringify(notAnArray)}`
          ).toBe(3);
        });
      }
    });

    it("keeps the two arms disjoint across a mixed population", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();
        await seedSession({
          ...scope,
          roundTrips: 0,
          messages: assistantRows(3),
          agentTurnTimestamps: stamps(9),
        });
        await seedSession({
          ...scope,
          roundTrips: 0,
          messages: assistantRows(4),
        });

        const { agent } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(13);
      });
    });

    it("ignores the key on a session that synced round-trips — token events win", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();
        await seedSession({
          ...scope,
          roundTrips: 7,
          messages: assistantRows(20),
          agentTurnTimestamps: stamps(40),
        });

        const { agent } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(7);
      });
    });

    it("counts a headless session's key as Agent with no headless guard", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();
        await seedSession({
          ...scope,
          roundTrips: 0,
          entrypoint: "codex exec",
          messages: [...humanRows(2), ...assistantRows(3)],
          agentTurnTimestamps: stamps(5),
        });

        const { agent, human } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(5);
        expect(human).toBe(0);
      });
    });

    it("drops malformed entries without failing the request", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();
        await seedSession({
          ...scope,
          roundTrips: 0,
          messages: [],
          agentTurnTimestamps: [
            `${DAY}T${AGENT_HOUR}:00:00.000Z`,
            "not-a-date",
            "2026-02-30T00:00:00.000Z",
            "",
            20_260_101,
            null,
            { at: `${DAY}T${AGENT_HOUR}:00:00.000Z` },
            [`${DAY}T${AGENT_HOUR}:00:00.000Z`],
          ],
        });

        const { agent } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(1);
      });
    });
  }
);
