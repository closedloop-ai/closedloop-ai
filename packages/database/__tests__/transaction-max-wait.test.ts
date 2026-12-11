import { PrismaPg } from "@prisma/adapter-pg";
import type pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gateDbAcquisitions } from "../acquisition-budget";
import { PrismaClient } from "../generated/client";
import { withDb } from "../index";
import {
  DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS,
  DB_TRANSACTION_MAX_WAIT_MS,
} from "../pool-config";
import { isPoolUnreachable } from "../pool-reachability";
import {
  __resetPoolTelemetryForTests,
  instrumentPool,
  setPoolTelemetrySink,
} from "../pool-telemetry";
import { retryAcquisitionsWhileUnreachable } from "../unreachable-retry";
import {
  createScriptedPool,
  type ScriptedServer,
  ServerMode,
} from "./support/scripted-pg-client";
import { track } from "./support/track-settlement";

/**
 * ISS-10819 ruling 5: interactive transactions keep Prisma's default 2s
 * `maxWait` as their acquire bound. Prisma 7.10.1 races the adapter's
 * `startTransaction` (adapter-pg: `pool.connect()`, then BEGIN) against an
 * abort timer of `maxWait` and throws P2028 when it fires; the acquisition is
 * not cancelled, so `withDb.tx` bounds the acquisition's retries by the same
 * `maxWait`. A real PrismaClient over the production chain, with the server
 * refusing connections, shows `withDb.tx` still failing at 2s with P2028, and
 * the acquisition beneath it starting no connection after that.
 */

const globalForPrisma = globalThis as unknown as { prisma: unknown };

let server: ScriptedServer;
let rawPool: pg.Pool;
let prisma: PrismaClient;
let previousPrisma: unknown;

beforeEach(async () => {
  __resetPoolTelemetryForTests();
  setPoolTelemetrySink(() => undefined);
  // Refused handshakes fail at once, so the retry is already looping well
  // inside the 2s; without it the refusal would reach Prisma at 0ms.
  server = { mode: ServerMode.Refuse, handshakes: 0 };
  rawPool = createScriptedPool(server, 1);
  prisma = new PrismaClient({
    adapter: new PrismaPg(
      instrumentPool(
        gateDbAcquisitions(
          retryAcquisitionsWhileUnreachable(rawPool, {
            retryAuthFailures: true,
          })
        )
      )
    ),
  });
  // Loads the query compiler with real timers; under fake ones it never finishes.
  await prisma.$connect();
  previousPrisma = globalForPrisma.prisma;
  globalForPrisma.prisma = prisma;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.spyOn(Math, "random").mockReturnValue(MIDPOINT);
});

/** Pins each retry pause at the measured delay. */
const MIDPOINT = 0.5;

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  globalForPrisma.prisma = previousPrisma;
  await prisma.$disconnect();
  __resetPoolTelemetryForTests();
});

describe("withDb.tx against an unreachable pool", () => {
  it("fails at Prisma's 2s maxWait while the acquisition is still retrying", async () => {
    const transaction = track(withDb.tx(async () => 1));

    await vi.advanceTimersByTimeAsync(DB_TRANSACTION_MAX_WAIT_MS - 1);
    expect(transaction.outcome).toBe("pending");
    expect(isPoolUnreachable(rawPool)).toBe(true);

    await vi.advanceTimersByTimeAsync(1);
    expect(transaction.outcome).toBe("rejected");
    expect(transaction.error).toMatchObject({
      code: "P2028",
      message: expect.stringContaining(
        "Unable to start a transaction in the given time."
      ),
    });
  });

  it("starts no connection once Prisma has stopped waiting for it", async () => {
    track(withDb.tx(async () => 1));
    await vi.advanceTimersByTimeAsync(DB_TRANSACTION_MAX_WAIT_MS);
    const handshakesByMaxWait = server.handshakes;
    expect(handshakesByMaxWait).toBeGreaterThan(1);

    await vi.advanceTimersByTimeAsync(DB_POOL_UNREACHABLE_ACQUIRE_BUDGET_MS);

    expect(server.handshakes).toBe(handshakesByMaxWait);
  });
});
