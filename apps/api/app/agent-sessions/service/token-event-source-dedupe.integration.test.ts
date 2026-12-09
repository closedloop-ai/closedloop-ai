import {
  type TokenSourceIdentity,
  TokenSourceIdentityAvailability,
  TokenSourceIdentityUnavailableReason,
} from "@repo/api/src/types/token-cost-provenance";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  availableSourceIdentity as available,
  createTokenEventSyncContext as createContext,
  sourceIdentityTokenEvent as event,
  FIRST_EVENT_AT,
  readTokenEventRows as readRows,
  syncTokenEvents as sync,
} from "@/__tests__/support/agent-sessions/token-event-source-identity.test-fixtures";
import { joinAmbientTransactionForSessionSyncWrites } from "@/__tests__/utils/db-helpers";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const SESSION_A = "ext-iss13933-a";
const SESSION_B = "ext-iss13933-b";
const SUBAGENT = "agent-iss13933";

describeIfDb("token events deduped on source identity (ISS-13933)", () => {
  it("writes nothing for a subagent tail re-sent under new external ids", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const parent = [event("parent-0", 0), event("parent-1", 1)];
      const tail = [
        event("tail-0", 2, { agentExternalId: SUBAGENT }),
        event("tail-1", 3, { agentExternalId: SUBAGENT }),
      ];
      await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [
        ...parent,
        ...tail,
      ]);
      const before = await readRows(context, SESSION_A);

      await sync(context, SESSION_A, "2026-11-09T21:30:00.000Z", [
        ...parent,
        ...tail.map((copy) => ({
          ...copy,
          externalEventId: `${copy.externalEventId}-reminted`,
        })),
      ]);

      expect(before).toHaveLength(4);
      expect(await readRows(context, SESSION_A)).toEqual(before);
    });
  });

  it("writes nothing for a stored source identity re-sent at another event time", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const stored = event("tail-0", 0, { agentExternalId: SUBAGENT });
      await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [stored]);
      const before = await readRows(context, SESSION_A);

      await sync(context, SESSION_A, "2026-11-09T21:30:00.000Z", [
        {
          ...stored,
          externalEventId: "tail-0-reminted",
          createdAt: new Date(FIRST_EVENT_AT + 60_000).toISOString(),
        },
      ]);

      expect(before).toHaveLength(1);
      expect(await readRows(context, SESSION_A)).toEqual(before);
    });
  });

  it("writes no row for a tail re-sent with grown source identities under new external ids", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const parent = [event("parent-0", 0)];
      const tail = [
        event("tail-0", 1, { agentExternalId: SUBAGENT }),
        event("tail-1", 2, { agentExternalId: SUBAGENT }),
      ];
      await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [
        ...parent,
        ...tail,
      ]);
      const before = await readRows(context, SESSION_A);

      await sync(context, SESSION_A, "2026-11-09T21:30:00.000Z", [
        ...parent,
        ...tail.map((copy) => ({
          ...copy,
          externalEventId: `${copy.externalEventId}-reminted`,
          sourceIdentity: available(
            `${copy.externalEventId}-entry`,
            `${copy.externalEventId}-next-entry`
          ),
        })),
      ]);

      expect(before).toHaveLength(3);
      expect(await readRows(context, SESSION_A)).toEqual(
        before.map((row) =>
          row.externalEventId.startsWith("tail-")
            ? {
                ...row,
                sourceIdentity: available(
                  `${row.externalEventId}-entry`,
                  `${row.externalEventId}-next-entry`
                ),
              }
            : row
        )
      );
    });
  });

  it.each([
    {
      name: "diverges from the stored ids after their first",
      stored: ["a-entry", "b-entry"],
      incoming: ["a-entry", "c-entry"],
    },
    {
      name: "holds the stored ids after one of its own",
      stored: ["b-entry"],
      incoming: ["a-entry", "b-entry"],
    },
  ])(
    "writes a record whose source identity overlaps a stored one but $name",
    async ({ stored, incoming }) => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await createContext();
        const first = event("overlap-0", 0, {
          sourceIdentity: available(...stored),
        });
        await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [first]);

        await sync(context, SESSION_A, "2026-11-09T21:30:00.000Z", [
          {
            ...first,
            externalEventId: "overlap-1",
            sourceIdentity: available(...incoming),
          },
        ]);

        expect(
          (await readRows(context, SESSION_A)).map((row) => row.externalEventId)
        ).toEqual(["overlap-0", "overlap-1"]);
      });
    }
  );

  it("writes a new record sent beside a re-sent tail", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const stored = event("tail-0", 0, { agentExternalId: SUBAGENT });
      const fresh = event("parent-new", 1);
      await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [stored]);

      await sync(context, SESSION_A, "2026-11-09T21:30:00.000Z", [
        { ...stored, externalEventId: "tail-0-reminted" },
        fresh,
      ]);

      expect(
        (await readRows(context, SESSION_A)).map((row) => row.externalEventId)
      ).toEqual([fresh.externalEventId, stored.externalEventId]);
    });
  });

  it("writes both of two records with identical fields and different source identities", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const first = event("same-0", 0);
      const second = {
        ...first,
        externalEventId: "same-1",
        sourceIdentity: available("same-1-entry"),
      };

      await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [
        first,
        second,
      ]);

      expect(
        (await readRows(context, SESSION_A)).map((row) => row.externalEventId)
      ).toEqual([first.externalEventId, second.externalEventId]);
    });
  });

  it("stores one row for two events sharing a source identity in one payload", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const original = event("tail-0", 0, { agentExternalId: SUBAGENT });

      await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [
        original,
        { ...original, externalEventId: "tail-0-reminted" },
      ]);

      expect(
        (await readRows(context, SESSION_A)).map((row) => row.externalEventId)
      ).toEqual([original.externalEventId]);
    });
  });

  it.each([
    { name: "shorter first", longestFirst: false },
    { name: "longest first", longestFirst: true },
  ])(
    "stores only the longest of two versions of a record in one payload, $name",
    async ({ longestFirst }) => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await createContext();
        const shorter = event("version-short", 0, {
          sourceIdentity: available("a-entry"),
        });
        const longest = {
          ...shorter,
          externalEventId: "version-long",
          sourceIdentity: available("a-entry", "b-entry"),
        };

        await sync(
          context,
          SESSION_A,
          "2026-11-09T21:00:00.000Z",
          longestFirst ? [longest, shorter] : [shorter, longest]
        );

        expect(
          (await readRows(context, SESSION_A)).map((row) => row.externalEventId)
        ).toEqual([longest.externalEventId]);
      });
    }
  );

  it("stores only the longest of two versions that fall in different write chunks", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const earlier = Array.from({ length: 499 }, (_, index) =>
        event(`earlier-${index}`, index)
      );
      const shorter = event("version-short", 600, {
        sourceIdentity: available("a-entry"),
      });
      const longest = {
        ...shorter,
        externalEventId: "version-long",
        sourceIdentity: available("a-entry", "b-entry"),
      };

      await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [
        ...earlier,
        shorter,
        longest,
      ]);

      const stored = (await readRows(context, SESSION_A)).map(
        (row) => row.externalEventId
      );
      expect(stored).toHaveLength(500);
      expect(stored).toContain(longest.externalEventId);
      expect(stored).not.toContain(shorter.externalEventId);
    });
  });

  it("stores both of two records in one payload that diverge after a shared first id", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const first = event("diverge-0", 0, {
        sourceIdentity: available("a-entry", "b-entry"),
      });
      const second = {
        ...first,
        externalEventId: "diverge-1",
        sourceIdentity: available("a-entry", "c-entry", "d-entry"),
      };

      await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [
        first,
        second,
      ]);

      expect(
        (await readRows(context, SESSION_A)).map((row) => row.externalEventId)
      ).toEqual([first.externalEventId, second.externalEventId]);
    });
  });

  it("dedupes within one session only", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const shared = event("shared-0", 0);
      await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [shared]);

      await sync(context, SESSION_B, "2026-11-09T21:00:00.000Z", [
        { ...shared, externalEventId: "shared-0-other-session" },
      ]);

      expect(
        (await readRows(context, SESSION_B)).map((row) => row.externalEventId)
      ).toEqual(["shared-0-other-session"]);
    });
  });

  it.each([
    { name: "no source identity", sourceIdentity: undefined },
    {
      name: "an unavailable source identity",
      sourceIdentity: {
        availability: TokenSourceIdentityAvailability.Unavailable,
        reason: TokenSourceIdentityUnavailableReason.LegacyRecord,
      } satisfies TokenSourceIdentity,
    },
  ])(
    "keeps today's external-id behavior for an old client's events with $name",
    async ({ sourceIdentity }) => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await createContext();
        const legacy = [0, 1].map((index) => ({
          ...event(`legacy-${index}`, 0),
          sourceIdentity,
        }));
        const [first] = legacy;
        if (!first) {
          throw new Error("fixture has no events");
        }
        await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [first]);
        await sync(context, SESSION_A, "2026-11-09T21:30:00.000Z", legacy);
        const stored = await readRows(context, SESSION_A);

        await sync(context, SESSION_A, "2026-11-09T22:00:00.000Z", legacy);

        expect(stored.map((row) => row.externalEventId)).toEqual([
          "legacy-0",
          "legacy-1",
        ]);
        expect(await readRows(context, SESSION_A)).toEqual(stored);
      });
    }
  );

  it("leaves copies stored before the fix untouched", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const original = event("tail-0", 0, { agentExternalId: SUBAGENT });
      await sync(context, SESSION_A, "2026-11-09T21:00:00.000Z", [original]);
      const [stored] = await readRows(context, SESSION_A);
      if (!stored) {
        throw new Error("fixture stored no row");
      }
      await withDb((db) =>
        db.agentSessionTokenEvent.create({
          data: {
            agentSessionId: stored.agentSessionId,
            externalEventId: "tail-0-copy",
            agentExternalId: SUBAGENT,
            model: original.model,
            inputTokens: original.inputTokens,
            outputTokens: original.outputTokens,
            cacheReadTokens: original.cacheReadTokens,
            cacheWriteTokens: original.cacheWriteTokens,
            estimatedCost: original.estimatedCostUsd,
            eventCreatedAt: new Date(original.createdAt),
            sourceIdentity: original.sourceIdentity,
          },
        })
      );
      const before = await readRows(context, SESSION_A);

      await sync(context, SESSION_A, "2026-11-09T21:30:00.000Z", [
        original,
        { ...original, externalEventId: "tail-0-copy" },
        { ...original, externalEventId: "tail-0-third" },
      ]);

      expect(before).toHaveLength(2);
      expect(await readRows(context, SESSION_A)).toEqual(before);
    });
  });
});
