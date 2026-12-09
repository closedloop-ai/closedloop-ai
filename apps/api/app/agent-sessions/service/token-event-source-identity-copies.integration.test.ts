import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { ReconciliationFailureKind } from "@repo/lib/allocation/allocation-contract";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  availableSourceIdentity as available,
  sourceIdentityTokenEvent as event,
  readTokenEventRows as readRows,
  syncTokenEvents as sync,
  type TokenEventSyncContext,
} from "@/__tests__/support/agent-sessions/token-event-source-identity.test-fixtures";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { buildAttributionComparisonReport } from "./attribution/attribution-comparison";
import { readIdentitySharingSiblingIds } from "./attribution/session-allocation-owned-usage";
import { allocateSessionUsage } from "./attribution/session-allocation-service";

vi.mock(
  "@/lib/attribution-evidence-policy-feature",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/lib/attribution-evidence-policy-feature")
    >()),
    isAttributionEvidenceReadOnForOrganization: vi.fn(() => true),
  })
);

const tracker = createCommittedTestOrganizationTracker();
const SESSION = "ext-iss13934-copies";
const SUBAGENT = "agent-iss13934";
const PRE_FIX_COPY_ID = "tail-0-copy";
const FIRST_SYNC = "2026-11-09T21:00:00.000Z";
const SECOND_SYNC = "2026-11-09T21:30:00.000Z";
const THIRD_SYNC = "2026-11-09T22:00:00.000Z";
const EARLIER = "ext-iss14053-earlier";
const LATER = "ext-iss14053-later";
const EARLIER_START = "2026-11-09T19:00:00.000Z";
const LATER_START = "2026-11-09T19:30:00.000Z";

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

describe.skipIf(!keys().DATABASE_URL)(
  "every copy of a record corrected (ISS-13934)",
  () => {
    afterEach(() => tracker.cleanup());

    it("keeps a session's allocation when a record grows beside a copy stored before ISS-13933", async () => {
      const context = await committedContext();
      const session = await withPreFixCopy(context);
      const before = await allocation(session);

      await sync(context, SESSION, SECOND_SYNC, [grown]);

      expect(before).toEqual({
        failure: ReconciliationFailureKind.DuplicateSource,
      });
      expect(await allocation(session)).toEqual(before);
    });

    it("lands a re-minted first version on neither copy once the record grew", async () => {
      const context = await committedContext();
      await withPreFixCopy(context);
      await sync(context, SESSION, SECOND_SYNC, [grown]);

      await sync(context, SESSION, THIRD_SYNC, [
        {
          ...original,
          externalEventId: "tail-0-reminted-again",
          agentExternalId: "agent-other",
          estimatedCostUsd: 0.42,
        },
      ]);

      const rows = await readRows(context, SESSION);
      expect(
        rows.map((row) => ({
          externalEventId: row.externalEventId,
          agentExternalId: row.agentExternalId,
          tokens: Number(
            row.inputTokens +
              row.outputTokens +
              row.cacheReadTokens +
              row.cacheWriteTokens
          ),
          estimatedCost: row.estimatedCost?.toNumber(),
        }))
      ).toEqual(
        [original.externalEventId, PRE_FIX_COPY_ID].map((externalEventId) => ({
          externalEventId,
          agentExternalId: SUBAGENT,
          tokens: 150,
          estimatedCost: grown.estimatedCostUsd,
        }))
      );
    });
  }
);

describe.skipIf(!keys().DATABASE_URL)(
  "fork sessions paired by record version (ISS-14053)",
  () => {
    afterEach(() => tracker.cleanup());

    it("counts a record once, for the earlier session, after the earlier session's row grew", async () => {
      const context = await committedContext();
      const { earlier, later } = await forkPair(context);

      await sync(context, EARLIER, SECOND_SYNC, [grown], EARLIER_START);

      expect({
        earlier: await allocation(earlier),
        later: await allocation(later),
      }).toEqual({
        earlier: { tokens: 150, micros: 900_000 },
        later: { tokens: 0, micros: null },
      });
    });

    it("keeps a record with the earlier session when the later session holds the longer version", async () => {
      const context = await committedContext();
      const { earlier, later } = await forkPair(context);

      await sync(context, LATER, SECOND_SYNC, [grown], LATER_START);

      expect({
        earlier: await allocation(earlier),
        later: await allocation(later),
      }).toEqual({
        earlier: { tokens: 100, micros: 500_000 },
        later: { tokens: 0, micros: null },
      });
    });

    it("sets aside in the attribution report the event allocation sets aside", async () => {
      const context = await committedContext();
      const { later } = await forkPair(context);
      await sync(context, EARLIER, SECOND_SYNC, [grown], EARLIER_START);

      const report = await buildAttributionComparisonReport({
        organizationIds: [context.organizationId],
        receiptsEpoch: new Date(EARLIER_START),
      });

      expect({
        report:
          report.organizations[context.organizationId]?.duplicateTokenEvents,
        later: await allocation(later),
      }).toEqual({
        report: { ownedElsewhere: 1, tied: 0 },
        later: { tokens: 0, micros: null },
      });
    });

    it("names the earlier session as the later one's fork sibling once the earlier row grew", async () => {
      const context = await committedContext();
      const { earlier, later } = await forkPair(context);

      await sync(context, EARLIER, SECOND_SYNC, [grown], EARLIER_START);

      expect(await readIdentitySharingSiblingIds(later)).toEqual([
        earlier.agentSessionId,
      ]);
    });

    it("names the later session as the earlier one's fork sibling after the earlier row's own identity was overwritten", async () => {
      const context = await committedContext();
      const { earlier, later } = await forkPair(context);

      await sync(context, EARLIER, SECOND_SYNC, [grown], EARLIER_START);

      expect(await readIdentitySharingSiblingIds(earlier)).toEqual([
        later.agentSessionId,
      ]);
    });
  }
);

async function forkPair(context: TokenEventSyncContext) {
  await sync(context, EARLIER, FIRST_SYNC, [original], EARLIER_START);
  await sync(context, LATER, FIRST_SYNC, [original], LATER_START);
  return {
    earlier: await sessionOf(context, EARLIER),
    later: await sessionOf(context, LATER),
  };
}

async function sessionOf(
  context: TokenEventSyncContext,
  externalSessionId: string
) {
  const [row] = await readRows(context, externalSessionId);
  return {
    organizationId: context.organizationId,
    agentSessionId: row?.agentSessionId ?? "",
  };
}

async function committedContext(): Promise<TokenEventSyncContext> {
  const organizationId = await tracker.create();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    "iss13934-copies-machine"
  );
  return { organizationId, userId: user.id, computeTargetId };
}

async function withPreFixCopy(context: TokenEventSyncContext) {
  await sync(context, SESSION, FIRST_SYNC, [original]);
  const [row] = await readRows(context, SESSION);
  const agentSessionId = row?.agentSessionId ?? "";
  await withDb((db) =>
    db.agentSessionTokenEvent.create({
      data: {
        agentSessionId,
        externalEventId: PRE_FIX_COPY_ID,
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
  return { organizationId: context.organizationId, agentSessionId };
}

async function allocation(session: {
  organizationId: string;
  agentSessionId: string;
}): Promise<{ failure: string } | { tokens: number; micros: number | null }> {
  const result = await allocateSessionUsage(session);
  if (!result.ok) {
    return { failure: result.error.kind };
  }
  const { priced } = result.value;
  return {
    tokens: result.value.allocation.totalTokens,
    micros: priced
      ? priced.recipients.reduce(
          (sum, share) => sum + share.provenMicros + share.estimatedMicros,
          priced.unattributedMicros
        )
      : null,
  };
}
