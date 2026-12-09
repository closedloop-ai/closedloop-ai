import type { PrismaClient } from "@repo/database";
import { Prisma, withDb } from "@repo/database";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";

const ISOLATION_GUARD_MESSAGE = /cannot honor isolationLevel/;

const mockTxClient: unknown = { _isMockTxClient: true };

const mockPrisma = {
  $transaction: vi.fn((fn: (tx: unknown) => Promise<unknown>) =>
    fn(mockTxClient)
  ),
} as unknown as PrismaClient;

beforeEach(() => {
  (globalThis as unknown as { prisma: unknown }).prisma = mockPrisma;
  vi.mocked(mockPrisma.$transaction as Mock).mockClear();
});

afterEach(() => {
  (globalThis as unknown as { prisma: PrismaClient | null }).prisma = null;
});

describe("withDb AsyncLocalStorage propagation", () => {
  it("(a) nested withDb() inside withDb.tx() receives the transaction client", async () => {
    let capturedDb: unknown = null;

    await withDb.tx(async () => {
      capturedDb = await withDb((db) => Promise.resolve(db));
    });

    expect(capturedDb).toBe(mockTxClient);
  });

  it("(b) nested withDb.tx() reuses the parent transaction — $transaction called exactly once", async () => {
    let innerTxClient: unknown = null;

    await withDb.tx(async () => {
      innerTxClient = await withDb.tx((tx) => Promise.resolve(tx));
    });

    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(innerTxClient).toBe(mockTxClient);
  });

  it("(c) top-level withDb() outside a transaction gets the regular database client", async () => {
    let capturedDb: unknown = null;

    capturedDb = await withDb((db) => Promise.resolve(db));

    expect(capturedDb).toBe(mockPrisma);
  });

  it("(d) withDb.tx() nested inside another withDb.tx() reuses the parent transaction", async () => {
    let outerTx: unknown = null;
    let innerTx: unknown = null;

    await withDb.tx(async (tx) => {
      outerTx = tx;
      await withDb.tx((innerTxArg) => {
        innerTx = innerTxArg;
        return Promise.resolve(undefined);
      });
    });

    expect(outerTx).toBe(mockTxClient);
    expect(innerTx).toBe(mockTxClient);
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("(e) error propagation: nested withDb.tx() that throws causes outer Promise to reject with the same error", async () => {
    const testError = new Error("test-transaction-error");

    await expect(
      withDb.tx(async () => {
        await withDb.tx(() => {
          throw testError;
        });
      })
    ).rejects.toThrow("test-transaction-error");
  });

  it("(f) requesting an isolationLevel inside an ambient transaction fails closed instead of silently joining a weaker snapshot (ISS-4669, whitlockk)", async () => {
    let innerRan = false;

    await expect(
      withDb.tx(async () => {
        await withDb.tx(
          () => {
            innerRan = true;
            return Promise.resolve(undefined);
          },
          {
            isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
          }
        );
      })
    ).rejects.toThrow(ISOLATION_GUARD_MESSAGE);

    expect(innerRan).toBe(false);
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
  });

  it("(f2) a top-level isolationLevel is forwarded to $transaction (outermost snapshot honored)", async () => {
    await withDb.tx(() => Promise.resolve(undefined), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });

    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(
      vi.mocked(mockPrisma.$transaction as Mock).mock.calls[0]?.[1]
    ).toMatchObject({
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  });

  it("(g) plain withDb() called two async levels deep within a withDb.tx() chain receives the transaction client", async () => {
    let deepCapturedDb: unknown = null;

    async function levelTwo() {
      deepCapturedDb = await withDb((db) => Promise.resolve(db));
    }

    async function levelOne() {
      await levelTwo();
    }

    await withDb.tx(async () => {
      await levelOne();
    });

    expect(deepCapturedDb).toBe(mockTxClient);
  });
});
