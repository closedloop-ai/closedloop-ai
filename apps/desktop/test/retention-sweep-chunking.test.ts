import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import { EVENT_INSERT_PARAM_CAP } from "../src/main/database/db-constants.js";
import type {
  Prisma,
  PrismaClient,
} from "../src/main/database/generated/client.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import {
  SWEEP_ID_CHUNK,
  sweepExpiredSessions,
} from "../src/main/database/session-maintenance.js";
import { openTestPrisma } from "./prisma-test-utils.js";
import {
  NOW,
  recordBoundParams,
  type SeedEventRow,
  type SeedSessionRow,
  type SeedTokenEventRow,
  type Store,
  seedEvents,
  seedSessions,
  seedTokenEvents,
} from "./session-sweep-fixtures.js";

const EXPIRED_ACTIVITY = "2026-01-01T00:00:00.000Z";
const RECENT_ACTIVITY = "2026-06-20T00:00:00.000Z";
const MODEL = "claude-opus-4-8";

test("ISS-5492: an expired set larger than SWEEP_ID_CHUNK is purged across chunks, inside the bound-parameter cap", async () => {
  const { db: store, prisma, close } = await openTestPrisma();
  try {
    const TOTAL = SWEEP_ID_CHUNK + 3;
    const sessions: SeedSessionRow[] = [];
    const events: SeedEventRow[] = [];
    const tokenEvents: SeedTokenEventRow[] = [];
    for (let index = 0; index < TOTAL; index += 1) {
      const id = `s${String(index).padStart(4, "0")}`;
      sessions.push({
        id,
        status: SESSION_STATUS.INACTIVE,
        updatedAt: EXPIRED_ACTIVITY,
        lastActivityAt: EXPIRED_ACTIVITY,
        startedAt: EXPIRED_ACTIVITY,
        endsWithError: null,
      });
      events.push({
        id: `${id}-ev`,
        sessionId: id,
        eventType: "UserPromptSubmit",
        createdAt: EXPIRED_ACTIVITY,
      });
      tokenEvents.push({
        sessionId: id,
        model: MODEL,
        createdAt: EXPIRED_ACTIVITY,
      });
    }
    sessions.push({
      id: "retained",
      status: SESSION_STATUS.INACTIVE,
      updatedAt: RECENT_ACTIVITY,
      lastActivityAt: RECENT_ACTIVITY,
      startedAt: RECENT_ACTIVITY,
      endsWithError: null,
    });
    events.push({
      id: "retained-ev",
      sessionId: "retained",
      eventType: "UserPromptSubmit",
      createdAt: RECENT_ACTIVITY,
    });
    tokenEvents.push({
      sessionId: "retained",
      model: MODEL,
      createdAt: RECENT_ACTIVITY,
    });
    await seedSessions(store, sessions);
    await seedEvents(store, events);
    await seedTokenEvents(store, tokenEvents);

    const idListLengths: number[] = [];
    const { purged } = await sweepExpiredSessions(
      recordSweepIdListLengths(prisma, idListLengths),
      NOW
    );
    assert.equal(purged, TOTAL, "every expired session is purged, not chunk 1");

    assert.ok(
      idListLengths.length > 0,
      "the purge issued at least one id-bound statement"
    );
    assert.ok(
      Math.max(...idListLengths) <= EVENT_INSERT_PARAM_CAP,
      `no statement may bind more than ${EVENT_INSERT_PARAM_CAP} ids, saw ${Math.max(...idListLengths)}`
    );
    const onFullChunk = idListLengths.filter(
      (length) => length === SWEEP_ID_CHUNK
    ).length;
    const onPartialChunk = idListLengths.filter(
      (length) => length === TOTAL - SWEEP_ID_CHUNK
    ).length;
    assert.equal(
      onFullChunk + onPartialChunk,
      idListLengths.length,
      "no statement ran on an unchunked id list"
    );
    assert.equal(
      onFullChunk,
      onPartialChunk,
      "every id-bound statement ran once per chunk, not just the raw one"
    );

    assert.equal(await countRows(store, "sessions"), 1);
    assert.equal(await countRows(store, "events"), 1);
    assert.equal(await countRows(store, "token_events"), 1);
    assert.equal(await countBySession(store, "events", "retained"), 1);
    assert.equal(await countBySession(store, "token_events", "retained"), 1);
  } finally {
    await close();
  }
});

async function countRows(store: Store, table: string): Promise<number> {
  const result = await store.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ${table}`
  );
  return Number(result.rows[0]?.n ?? 0);
}

async function countBySession(
  store: Store,
  table: string,
  sessionId: string
): Promise<number> {
  const result = await store.query<{ n: number }>(
    `SELECT COUNT(*) AS n FROM ${table} WHERE session_id = $1`,
    [sessionId]
  );
  return Number(result.rows[0]?.n ?? 0);
}

function recordSweepIdListLengths(
  prisma: DesktopPrisma,
  lengths: number[]
): DesktopPrisma {
  return {
    ...prisma,
    write: (fn, token, opts) =>
      prisma.write(
        (client) => fn(withRecordingTransaction(client, lengths)),
        token,
        opts
      ),
  };
}

function withRecordingTransaction(
  client: PrismaClient,
  lengths: number[]
): PrismaClient {
  return new Proxy(client, {
    get(target, property) {
      if (property === "$transaction") {
        return (body: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
          target.$transaction((tx) =>
            body(withDelegateRecording(recordBoundParams(tx, lengths), lengths))
          );
      }
      const value = Reflect.get(target, property);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function withDelegateRecording(
  tx: Prisma.TransactionClient,
  lengths: number[]
): Prisma.TransactionClient {
  return new Proxy(tx, {
    get(target, property) {
      const value = Reflect.get(target, property);
      if (isDeleteManyDelegate(value)) {
        return new Proxy(value, {
          get(delegate, delegateProperty) {
            if (delegateProperty === "deleteMany") {
              return (args: DeleteManyArgs) => {
                const ids = args.where?.sessionId?.in ?? args.where?.id?.in;
                if (ids) {
                  lengths.push(ids.length);
                }
                return delegate.deleteMany(args);
              };
            }
            const delegateValue = Reflect.get(delegate, delegateProperty);
            return typeof delegateValue === "function"
              ? delegateValue.bind(delegate)
              : delegateValue;
          },
        });
      }
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

function isDeleteManyDelegate(value: unknown): value is DeleteManyDelegate {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { deleteMany?: unknown }).deleteMany === "function"
  );
}

type IdFilter = { in?: readonly string[] };
type DeleteManyArgs = { where?: { id?: IdFilter; sessionId?: IdFilter } };
type DeleteManyDelegate = {
  deleteMany: (args: DeleteManyArgs) => Promise<unknown>;
};
