import { randomBytes } from "node:crypto";
import type {
  SyncedAgentSession,
  SyncedAgentSessionTokenEvent,
} from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { TOKEN_EVENT_MODEL_MAX_BYTES } from "@repo/database/token-event-model-bytes";
import { describe, expect, it } from "vitest";
import {
  buildBatch,
  buildSession,
} from "@/__tests__/support/agent-sessions/upsert-sessions-batch.test-fixtures";
import { createComputeTarget } from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const EXTERNAL_SESSION_ID = "ext-iss13650";
const FIRST_EVENT_AT = Date.parse("2026-06-10T10:00:00.000Z");

describeIfDb("token-event replay by event time (ISS-13650)", () => {
  it("persists each event once, across chunks and in any payload order, and a replay inserts nothing", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const events = Array.from({ length: 1003 }, (_, index) =>
        tokenEvent(index, Math.floor(index / 3))
      );
      const [firstEvent] = events;
      if (!firstEvent) {
        throw new Error("fixture has no events");
      }

      await sync(context, "2026-06-10T11:00:00.000Z", [
        ...[...events].reverse(),
        firstEvent,
      ]);
      const stored = await readRows(context);
      expect(stored.map((row) => row.externalEventId)).toEqual(
        events.map((event) => event.externalEventId).sort()
      );
      for (const event of events) {
        const row = stored.find(
          (candidate) => candidate.externalEventId === event.externalEventId
        );
        expect(row?.inputTokens).toBe(BigInt(event.inputTokens));
        expect(row?.eventCreatedAt.toISOString()).toBe(event.createdAt);
      }

      const fresh = Array.from({ length: 5 }, (_, index) =>
        tokenEvent(events.length + index, 400 + index)
      );
      await sync(context, "2026-06-10T11:05:00.000Z", [...events, ...fresh]);
      await sync(context, "2026-06-10T11:10:00.000Z", [...events, ...fresh]);

      const replayed = await readRows(context);
      const freshIds = new Set(fresh.map((event) => event.externalEventId));
      expect(replayed).toHaveLength(events.length + fresh.length);
      expect(
        replayed.filter((row) => !freshIds.has(row.externalEventId))
      ).toEqual(stored);
    });
  });

  it("rejects a replay that moves a stored event outside the chunk's time range", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const event = tokenEvent(0, 0);
      await sync(context, "2026-06-10T11:00:00.000Z", [event]);

      await expect(
        sync(context, "2026-06-10T11:05:00.000Z", [
          {
            ...event,
            createdAt: new Date(FIRST_EVENT_AT + 3_600_000).toISOString(),
          },
        ])
      ).rejects.toThrow("token_event_transport_identity_collision");
      expect(
        (await readRows(context)).map((row) => row.eventCreatedAt.toISOString())
      ).toEqual([event.createdAt]);
    });
  });

  it("leaves a stored row inside the chunk's time range that the replay omits", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const [first, middle, last] = [0, 1, 2].map((index) =>
        tokenEvent(index, index)
      );
      if (!(first && middle && last)) {
        throw new Error("fixture has no events");
      }
      await sync(context, "2026-06-10T11:00:00.000Z", [first, middle, last]);
      const before = await readRows(context);

      await sync(context, "2026-06-10T11:05:00.000Z", [first, last]);

      expect(await readRows(context)).toEqual(before);
    });
  });
});

describeIfDb("token-event model length (ISS-13747)", () => {
  it("stores the rest of the sync without an event whose model the session/model index cannot hold (ISS-13747)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await createContext();
      const valid = tokenEvent(0, 0);
      const bytes = TOKEN_EVENT_MODEL_MAX_BYTES + 1;
      const oversized = {
        ...tokenEvent(1, 1),
        model: randomBytes(bytes).toString("base64url").slice(0, bytes),
      };

      await sync(context, "2026-06-10T11:00:00.000Z", [valid, oversized]);

      expect(
        (await readRows(context)).map((row) => row.externalEventId)
      ).toEqual([valid.externalEventId]);
    });
  });
});

type Context = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
};

async function createContext(): Promise<Context> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    "iss13650-machine"
  );
  return { organizationId, userId: user.id, computeTargetId };
}

function tokenEvent(
  index: number,
  second: number
): SyncedAgentSessionTokenEvent {
  return {
    externalEventId: `iss13650-${index.toString().padStart(4, "0")}`,
    model: "claude-opus-4",
    inputTokens: 10 + index,
    outputTokens: 20,
    cacheReadTokens: 30,
    cacheWriteTokens: 40,
    createdAt: new Date(FIRST_EVENT_AT + second * 1000).toISOString(),
  };
}

function sync(
  context: Context,
  updatedAt: string,
  tokenEvents: SyncedAgentSessionTokenEvent[]
) {
  const session: SyncedAgentSession = buildSession({
    externalSessionId: EXTERNAL_SESSION_ID,
    updatedAt,
    tokenEvents,
  });
  return agentSessionsService.upsertSessions(context, buildBatch([session]));
}

function readRows(context: Context) {
  return withDb((db) =>
    db.agentSessionTokenEvent.findMany({
      where: {
        session: {
          computeTargetId: context.computeTargetId,
          externalSessionId: EXTERNAL_SESSION_ID,
        },
      },
      orderBy: { externalEventId: "asc" },
      select: {
        id: true,
        externalEventId: true,
        inputTokens: true,
        eventCreatedAt: true,
        createdAt: true,
      },
    })
  );
}
