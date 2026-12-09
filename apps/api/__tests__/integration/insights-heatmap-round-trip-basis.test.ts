import { describe, expect, it } from "vitest";
import {
  assistantRows,
  DAY,
  HUMAN_HOUR,
  hasDatabase,
  humanRows,
  PARENT_ROUND_TRIPS,
  readHeatmapTotals,
  SUBAGENT_ROUND_TRIPS,
  seedScope,
  seedSession,
  TOTAL_ROUND_TRIPS,
} from "@/__tests__/support/insights/heatmap-round-trip-basis.test-helpers";
import { autoRollbackTransaction } from "../utils/db-helpers";

describe.skipIf(!hasDatabase)(
  "insights utilization heatmap — Agent turns are billable round-trips (ISS-5408)",
  () => {
    it("renders every round-trip of a ~95%-delegating session, not the parent-only subset", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();

        await seedSession({
          ...scope,
          roundTrips: TOTAL_ROUND_TRIPS,
          messages: assistantRows(12),
        });

        const { agent } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(TOTAL_ROUND_TRIPS);
        expect(agent).not.toBe(PARENT_ROUND_TRIPS);
        expect(agent).not.toBe(12);
        expect(agent - PARENT_ROUND_TRIPS).toBe(SUBAGENT_ROUND_TRIPS);
      });
    });

    it("does not move the non-delegating common case: with no folded sub-agent round-trips the two rules agree", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();

        await seedSession({
          ...scope,
          roundTrips: PARENT_ROUND_TRIPS,
          messages: [...assistantRows(9), ...humanRows(3)],
        });

        const { agent, human } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(PARENT_ROUND_TRIPS);
        expect(human).toBe(3);
      });
    });

    it("counts a round-trip session on exactly one basis — assistant rows are not added on top", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();

        await seedSession({
          ...scope,
          roundTrips: 15,
          messages: assistantRows(10),
        });

        const { agent, cells } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(15);
        expect(agent).not.toBe(25);
        expect(cells.filter((cell) => cell.agent > 0)).toHaveLength(1);
      });
    });

    it("skew — an OLDER desktop that syncs no token events still renders its agent activity", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();

        await seedSession({
          ...scope,
          roundTrips: 0,
          messages: [...assistantRows(7), ...humanRows(2)],
        });

        const { agent, human } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(7);
        expect(human).toBe(2);
      });
    });

    it("skew — old and new sessions in one window each contribute on their own basis", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();

        await seedSession({
          ...scope,
          roundTrips: 20,
          messages: assistantRows(6),
        });
        await seedSession({
          ...scope,
          roundTrips: 0,
          messages: assistantRows(5),
        });

        const { agent } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(25);
      });
    });

    it("headless session with no token events — its injected human prompts stay on the grid as Agent", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();

        await seedSession({
          ...scope,
          entrypoint: "codex exec",
          roundTrips: 0,
          messages: [...assistantRows(7), ...humanRows(2)],
        });

        const { agent, human, cells } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(9);
        expect(human).toBe(0);
        const totalTurns = cells.reduce(
          (sum, cell) => sum + cell.human + cell.agent,
          0
        );
        expect(totalTurns).toBe(9);
        const humanHourCell = cells.find((cell) => cell.hour === HUMAN_HOUR);
        expect(humanHourCell?.agent).toBe(2);
      });
    });

    it("counts round-trips for a session with no `$.messages` at all", async () => {
      await autoRollbackTransaction(async () => {
        const scope = await seedScope();

        await seedSession({ ...scope, roundTrips: 8, messages: [] });

        const { agent, human } = await readHeatmapTotals(
          scope.organizationId,
          scope.userId
        );

        expect(agent).toBe(8);
        expect(human).toBe(0);
      });
    });
    describe("human-turn basis (ISS-7896)", () => {
      const stamps = (count: number) =>
        Array.from({ length: count }, () => `${DAY}T${HUMAN_HOUR}:00:00.000Z`);

      it("counts the derived key and ignores the $.messages rows it displaces", async () => {
        await autoRollbackTransaction(async () => {
          const scope = await seedScope();
          await seedSession({
            ...scope,
            roundTrips: 0,
            messages: humanRows(3),
            humanTurnTimestamps: stamps(9),
          });

          const { human } = await readHeatmapTotals(
            scope.organizationId,
            scope.userId
          );

          expect(human).toBe(9);
        });
      });

      it("falls back to $.messages when the key is absent", async () => {
        await autoRollbackTransaction(async () => {
          const scope = await seedScope();
          await seedSession({
            ...scope,
            roundTrips: 0,
            messages: humanRows(3),
          });

          const { human } = await readHeatmapTotals(
            scope.organizationId,
            scope.userId
          );

          expect(human).toBe(3);
        });
      });

      it("treats an EMPTY array as an authoritative zero and ignores $.messages", async () => {
        await autoRollbackTransaction(async () => {
          const scope = await seedScope();
          await seedSession({
            ...scope,
            roundTrips: 0,
            messages: humanRows(3),
            humanTurnTimestamps: [],
          });

          const { human } = await readHeatmapTotals(
            scope.organizationId,
            scope.userId
          );

          expect(human).toBe(0);
          expect(human).not.toBe(3);
        });
      });

      it("falls back when the key is present but not an array", async () => {
        for (const notAnArray of [
          "2026-06-10T10:00:00.000Z",
          5,
          null,
          { a: 1 },
        ]) {
          await autoRollbackTransaction(async () => {
            const scope = await seedScope();
            await seedSession({
              ...scope,
              roundTrips: 0,
              messages: humanRows(3),
              humanTurnTimestamps: notAnArray,
            });

            const { human } = await readHeatmapTotals(
              scope.organizationId,
              scope.userId
            );

            expect(
              human,
              `humanTurnTimestamps=${JSON.stringify(notAnArray)}`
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
            messages: humanRows(4),
            humanTurnTimestamps: stamps(9),
          });
          await seedSession({
            ...scope,
            roundTrips: 0,
            messages: humanRows(3),
          });

          const { human } = await readHeatmapTotals(
            scope.organizationId,
            scope.userId
          );

          expect(human).toBe(12);
        });
      });

      it("excludes a headless session on the derived arm too", async () => {
        await autoRollbackTransaction(async () => {
          const scope = await seedScope();
          await seedSession({
            ...scope,
            roundTrips: 0,
            messages: [],
            entrypoint: "codex exec",
            humanTurnTimestamps: stamps(5),
          });

          const { human } = await readHeatmapTotals(
            scope.organizationId,
            scope.userId
          );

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
            humanTurnTimestamps: [
              `${DAY}T${HUMAN_HOUR}:00:00.000Z`,
              "not-a-date",
              "2026-02-30T00:00:00.000Z",
              "",
              20_260_101,
              null,
              { at: `${DAY}T${HUMAN_HOUR}:00:00.000Z` },
              [`${DAY}T${HUMAN_HOUR}:00:00.000Z`],
            ],
          });

          const { human } = await readHeatmapTotals(
            scope.organizationId,
            scope.userId
          );

          expect(human).toBe(1);
        });
      });
    });
  }
);
