import {
  TokenCostBasis,
  TokenCostCompleteness,
} from "@repo/api/src/types/token-cost-provenance";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it, vi } from "vitest";
import {
  availableSourceIdentity as available,
  createTokenEventSyncContext as createContext,
  sourceIdentityTokenEvent as event,
  readTokenEventRows as readRows,
  syncTokenEvents as sync,
} from "@/__tests__/support/agent-sessions/token-event-source-identity.test-fixtures";
import { joinAmbientTransactionForSessionSyncWrites } from "@/__tests__/utils/db-helpers";
import { syncedAgentSessionTokenEventSchema } from "@/lib/desktop-agent-sessions-token-schema";

vi.mock(
  "@/lib/attribution-evidence-policy-feature",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/attribution-evidence-policy-feature")
    >()),
    isAttributionEvidenceReadOnForOrganization: vi.fn(() => true),
  })
);

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const SESSION_A = "ext-iss13934-a";
const SESSION_B = "ext-iss13934-b";
const SUBAGENT = "agent-iss13934";
const FIRST_SYNC = "2026-11-09T21:00:00.000Z";
const SECOND_SYNC = "2026-11-09T21:30:00.000Z";
const THIRD_SYNC = "2026-11-09T22:00:00.000Z";
const FOURTH_SYNC = "2026-11-09T22:30:00.000Z";

const original = event("tail-0", 0);
const grown = {
  ...original,
  externalEventId: "tail-0-reminted",
  inputTokens: 15,
  outputTokens: 35,
  cacheReadTokens: 45,
  cacheWriteTokens: 55,
  estimatedCostUsd: 0.9,
  agentExternalId: SUBAGENT,
  sourceIdentity: available("tail-0-entry", "tail-0-next-entry"),
};
const grownUsage = {
  inputTokens: 15n,
  outputTokens: 35n,
  cacheReadTokens: 45n,
  cacheWriteTokens: 55n,
};

describeIfDb("corrections by source identity (ISS-13934)", () => {
  it("applies a skipped copy's owner claim to the stored row", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      await sync(context, SESSION_A, FIRST_SYNC, [original]);

      await sync(context, SESSION_A, SECOND_SYNC, [
        { ...original, externalEventId: "copy", agentExternalId: SUBAGENT },
      ]);

      expect(await readRows(context, SESSION_A)).toEqual([
        expect.objectContaining({
          externalEventId: original.externalEventId,
          agentExternalId: SUBAGENT,
        }),
      ]);
    });
  });

  it("applies a skipped copy's cost evidence to the stored row", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      await sync(context, SESSION_A, FIRST_SYNC, [original]);

      await sync(context, SESSION_A, SECOND_SYNC, [
        { ...original, externalEventId: "copy", estimatedCostUsd: 0.75 },
      ]);

      const rows = await readRows(context, SESSION_A);
      expect(rows.map((row) => row.externalEventId)).toEqual([
        original.externalEventId,
      ]);
      expect(rows[0]?.estimatedCost?.toNumber()).toBe(0.75);
    });
  });

  it("applies a grown copy's source identity to the stored row", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      await sync(context, SESSION_A, FIRST_SYNC, [original]);

      await sync(context, SESSION_A, SECOND_SYNC, [grown]);

      expect(await readRows(context, SESSION_A)).toEqual([
        expect.objectContaining({
          externalEventId: original.externalEventId,
          sourceIdentity: grown.sourceIdentity,
        }),
      ]);
    });
  });

  it("applies a grown copy's usage to the stored row, last-wins", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      await sync(context, SESSION_A, FIRST_SYNC, [original]);
      const [before] = await readRows(context, SESSION_A);

      await sync(context, SESSION_A, SECOND_SYNC, [grown]);

      const rows = await readRows(context, SESSION_A);
      expect(
        rows.map((row) => ({
          ...row,
          estimatedCost: row.estimatedCost?.toNumber(),
        }))
      ).toEqual([
        {
          ...before,
          ...grownUsage,
          agentExternalId: SUBAGENT,
          estimatedCost: grown.estimatedCostUsd,
          sourceIdentity: grown.sourceIdentity,
        },
      ]);
    });
  });

  it.each([
    { name: "alone", payload: [original] },
    { name: "beside the grown copy", payload: [original, grown] },
  ])(
    "accepts an installed Desktop's replay of the stored id with partial counts, $name",
    async ({ payload }) => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await createContext();
        await sync(context, SESSION_A, FIRST_SYNC, [original]);
        await sync(context, SESSION_A, SECOND_SYNC, [grown]);
        const grownRows = await readRows(context, SESSION_A);

        await sync(context, SESSION_A, THIRD_SYNC, payload);

        expect(grownRows).toEqual([expect.objectContaining(grownUsage)]);
        expect(await readRows(context, SESSION_A)).toEqual(grownRows);
      });
    }
  );

  it.each([
    { name: "is omitted", replay: { ...original, sourceIdentity: undefined } },
    {
      name: "is a variant this server does not know",
      replay: syncedAgentSessionTokenEventSchema.parse({
        ...original,
        sourceIdentity: {
          availability: "pending",
          sourceRecordIds: ["tail-0-entry"],
        },
      }),
    },
  ])(
    "accepts an old client's replay of a grown row when its identity $name",
    async ({ replay }) => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await createContext();
        await sync(context, SESSION_A, FIRST_SYNC, [
          { ...original, sourceIdentity: undefined },
        ]);
        await sync(context, SESSION_A, SECOND_SYNC, [original]);
        await sync(context, SESSION_A, THIRD_SYNC, [grown]);
        const grownRows = await readRows(context, SESSION_A);

        await sync(context, SESSION_A, FOURTH_SYNC, [replay]);

        expect(replay.sourceIdentity).toBeUndefined();
        expect(grownRows).toEqual([
          expect.objectContaining({
            ...grownUsage,
            sourceIdentity: grown.sourceIdentity,
          }),
        ]);
        expect(await readRows(context, SESSION_A)).toEqual(grownRows);
      });
    }
  );

  it.each([
    { name: "carries none", estimatedCostUsd: undefined, estimatedCost: null },
    {
      name: "carries only estimatedCostUsd",
      estimatedCostUsd: grown.estimatedCostUsd,
      estimatedCost: grown.estimatedCostUsd,
    },
  ])(
    "replaces a stored cost summary when a grown copy that $name moves the counts",
    async ({ estimatedCostUsd, estimatedCost }) => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await createContext();
        await sync(context, SESSION_A, FIRST_SYNC, [
          {
            ...original,
            costSummary: {
              completeness: TokenCostCompleteness.Complete,
              subtotalUsd: 0.5,
              lanes: [{ basis: TokenCostBasis.ApiEstimated, subtotalUsd: 0.5 }],
            },
          },
        ]);

        await sync(context, SESSION_A, SECOND_SYNC, [
          { ...grown, estimatedCostUsd },
        ]);

        const [stored] = await readRows(context, SESSION_A);
        const rows = await withDb((db) =>
          db.agentSessionTokenEvent.findMany({
            where: { agentSessionId: stored?.agentSessionId },
            select: {
              inputTokens: true,
              outputTokens: true,
              cacheReadTokens: true,
              cacheWriteTokens: true,
              estimatedCost: true,
              costCompleteness: true,
              costCompletenessReason: true,
              subscriptionEquivalentCost: true,
              apiEstimatedCost: true,
            },
          })
        );
        expect(
          rows.map((row) => ({
            ...row,
            estimatedCost: row.estimatedCost?.toNumber() ?? null,
          }))
        ).toEqual([
          {
            ...grownUsage,
            estimatedCost,
            costCompleteness: null,
            costCompletenessReason: null,
            subscriptionEquivalentCost: null,
            apiEstimatedCost: null,
          },
        ]);
      });
    }
  );

  it.each([
    { name: "the first version", sourceRecordIds: ["tail-0-entry"] },
    {
      name: "a middle version",
      sourceRecordIds: ["tail-0-entry", "tail-0-next-entry"],
    },
  ])(
    "stores no row for $name re-sent under a new id after the row grew past it",
    async ({ sourceRecordIds }) => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await createContext();
        await sync(context, SESSION_A, FIRST_SYNC, [original]);
        await sync(context, SESSION_A, SECOND_SYNC, [
          {
            ...grown,
            sourceIdentity: available(
              "tail-0-entry",
              "tail-0-next-entry",
              "tail-0-last-entry"
            ),
          },
        ]);
        const grownRows = await readRows(context, SESSION_A);

        await sync(context, SESSION_A, THIRD_SYNC, [
          {
            ...original,
            externalEventId: "tail-0-reminted-again",
            sourceIdentity: available(...sourceRecordIds),
          },
        ]);

        expect(await readRows(context, SESSION_A)).toEqual(grownRows);
      });
    }
  );

  it.each([
    { name: "longest first", longestFirst: true },
    { name: "longest last", longestFirst: false },
  ])(
    "applies the longest of two skipped copies of one record, $name",
    async ({ longestFirst }) => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await createContext();
        await sync(context, SESSION_A, FIRST_SYNC, [original]);
        const copy = {
          ...original,
          externalEventId: "copy",
          agentExternalId: "other",
        };

        await sync(
          context,
          SESSION_A,
          SECOND_SYNC,
          longestFirst ? [grown, copy] : [copy, grown]
        );

        expect(await readRows(context, SESSION_A)).toEqual([
          expect.objectContaining({
            agentExternalId: SUBAGENT,
            sourceIdentity: grown.sourceIdentity,
            ...grownUsage,
          }),
        ]);
      });
    }
  );

  it.each([
    { name: "the stored id last", copyFirst: true, owner: "b", cost: 0.8 },
    { name: "the copy last", copyFirst: false, owner: "a", cost: 0.6 },
  ])(
    "applies the later of a skipped copy and the stored id's own event, $name",
    async ({ copyFirst, owner, cost }) => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await createContext();
        await sync(context, SESSION_A, FIRST_SYNC, [original]);
        const copy = {
          ...original,
          externalEventId: "copy",
          agentExternalId: "a",
          estimatedCostUsd: 0.6,
        };
        const byId = {
          ...original,
          agentExternalId: "b",
          estimatedCostUsd: 0.8,
        };

        await sync(
          context,
          SESSION_A,
          SECOND_SYNC,
          copyFirst ? [copy, byId] : [byId, copy]
        );

        const rows = await readRows(context, SESSION_A);
        expect(
          rows.map((row) => ({
            externalEventId: row.externalEventId,
            agentExternalId: row.agentExternalId,
            estimatedCost: row.estimatedCost?.toNumber(),
          }))
        ).toEqual([
          {
            externalEventId: original.externalEventId,
            agentExternalId: owner,
            estimatedCost: cost,
          },
        ]);
      });
    }
  );

  it("applies the later of two skipped copies of the same version", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      await sync(context, SESSION_A, FIRST_SYNC, [original]);

      await sync(context, SESSION_A, SECOND_SYNC, [
        { ...original, externalEventId: "copy-1", agentExternalId: "other" },
        { ...original, externalEventId: "copy-2", agentExternalId: SUBAGENT },
      ]);

      expect(await readRows(context, SESSION_A)).toEqual([
        expect.objectContaining({
          externalEventId: original.externalEventId,
          agentExternalId: SUBAGENT,
        }),
      ]);
    });
  });

  it("corrects every stored row of a record, the copies stored before ISS-13933 included", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      await sync(context, SESSION_A, FIRST_SYNC, [original]);
      const [first] = await readRows(context, SESSION_A);
      await withDb((db) =>
        db.agentSessionTokenEvent.create({
          data: {
            agentSessionId: first?.agentSessionId ?? "",
            externalEventId: "tail-0-copy",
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

      await sync(context, SESSION_A, SECOND_SYNC, [grown]);

      expect(await readRows(context, SESSION_A)).toEqual(
        [original.externalEventId, "tail-0-copy"].map((externalEventId) =>
          expect.objectContaining({
            externalEventId,
            agentExternalId: SUBAGENT,
            sourceIdentity: grown.sourceIdentity,
            ...grownUsage,
          })
        )
      );
    });
  });

  it("corrects one row by its external id and another by source identity in one sync", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const byId = event("by-id", 1);
      await sync(context, SESSION_A, FIRST_SYNC, [original, byId]);

      await sync(context, SESSION_A, SECOND_SYNC, [
        { ...byId, agentExternalId: SUBAGENT },
        grown,
      ]);

      expect(await readRows(context, SESSION_A)).toEqual([
        expect.objectContaining({
          externalEventId: byId.externalEventId,
          agentExternalId: SUBAGENT,
        }),
        expect.objectContaining({
          externalEventId: original.externalEventId,
          agentExternalId: SUBAGENT,
          sourceIdentity: grown.sourceIdentity,
          ...grownUsage,
        }),
      ]);
    });
  });

  it("corrects only the session the copy was sent for when two sessions share a source identity", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      await sync(context, SESSION_A, FIRST_SYNC, [original]);
      await sync(context, SESSION_B, FIRST_SYNC, [original]);
      const sessionB = await readRows(context, SESSION_B);

      await sync(context, SESSION_A, SECOND_SYNC, [grown]);

      expect(await readRows(context, SESSION_A)).toEqual([
        expect.objectContaining({
          agentExternalId: SUBAGENT,
          sourceIdentity: grown.sourceIdentity,
          ...grownUsage,
        }),
      ]);
      expect(await readRows(context, SESSION_B)).toEqual(sessionB);
    });
  });

  it("keeps today's external-id behavior for an old client's events with no source identity", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const legacy = { ...original, sourceIdentity: undefined };
      await sync(context, SESSION_A, FIRST_SYNC, [legacy]);

      await sync(context, SESSION_A, SECOND_SYNC, [
        { ...legacy, agentExternalId: SUBAGENT },
        { ...legacy, externalEventId: "legacy-copy", agentExternalId: "other" },
      ]);

      expect(await readRows(context, SESSION_A)).toEqual([
        expect.objectContaining({
          externalEventId: "legacy-copy",
          agentExternalId: "other",
        }),
        expect.objectContaining({
          externalEventId: original.externalEventId,
          agentExternalId: SUBAGENT,
        }),
      ]);
    });
  });
});
