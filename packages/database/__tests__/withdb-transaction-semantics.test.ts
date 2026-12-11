import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AmbientTransactionOptionsDiscard,
  observeAmbientTransactionOptionDiscards,
} from "../ambient-transaction-observer";
import { withDb } from "../index";
import { DB_TRANSACTION_MAX_WAIT_MS } from "../pool-config";

const globalForPrisma = globalThis as unknown as {
  prisma: unknown;
  pool: unknown;
  signer: unknown;
};

const AMBIENT_ISOLATION_REFUSAL = /cannot honor isolationLevel/;
const REPEATABLE_READ = /RepeatableRead/;

type FakeTx = { id: string };

let previousPrisma: unknown;
let transactionCalls: unknown[];

beforeEach(() => {
  previousPrisma = globalForPrisma.prisma;
  transactionCalls = [];
  globalForPrisma.prisma = {
    $transaction: (fn: (tx: FakeTx) => Promise<unknown>, options?: unknown) => {
      transactionCalls.push(options);
      return fn({ id: "outer-tx" });
    },
  };
});

afterEach(() => {
  globalForPrisma.prisma = previousPrisma;
  vi.restoreAllMocks();
});

describe("withDb — outside a transaction", () => {
  it("hands the callback the pooled client", async () => {
    const seen = await withDb((db) => Promise.resolve(db));

    expect(seen).toBe(globalForPrisma.prisma);
  });

  it("returns the callback's value", async () => {
    expect(await withDb(() => Promise.resolve(42))).toBe(42);
  });

  it("supports a synchronous callback", async () => {
    expect(await withDb(() => "sync")).toBe("sync");
  });
});

describe("withDb.tx — opening a transaction", () => {
  it("opens one and runs the callback inside it", async () => {
    const seen = await withDb.tx((tx) => Promise.resolve(tx));

    expect(seen).toEqual({ id: "outer-tx" });
    expect(transactionCalls).toHaveLength(1);
  });

  it("forwards transaction options to Prisma", async () => {
    await withDb.tx(() => Promise.resolve(null), {
      maxWait: 111,
      timeout: 222,
    });

    expect(transactionCalls[0]).toMatchObject({ maxWait: 111, timeout: 222 });
  });

  it("forwards an isolationLevel when it IS the outermost transaction", async () => {
    await withDb.tx(() => Promise.resolve(null), {
      isolationLevel: "Serializable" as never,
    });

    expect(transactionCalls[0]).toMatchObject({
      isolationLevel: "Serializable",
    });
  });
});

describe("withDb / withDb.tx — joining an ambient transaction", () => {
  it("gives a nested withDb the AMBIENT tx, not a pooled client", async () => {
    const seen = await withDb.tx((outer) =>
      withDb((inner) => Promise.resolve({ outer, inner }))
    );

    expect(seen.inner).toBe(seen.outer);
    expect(transactionCalls).toHaveLength(1);
  });

  it("gives a nested withDb.tx the same tx without opening another", async () => {
    const seen = await withDb.tx((outer) =>
      withDb.tx((inner) => Promise.resolve({ outer, inner }))
    );

    expect(seen.inner).toBe(seen.outer);
    expect(transactionCalls).toHaveLength(1);
  });

  it("ignores maxWait/timeout on the nested call", async () => {
    await withDb.tx(() =>
      withDb.tx(() => Promise.resolve(null), { maxWait: 999, timeout: 999 })
    );

    expect(transactionCalls).toHaveLength(1);
    expect(transactionCalls[0]).toEqual({
      maxWait: DB_TRANSACTION_MAX_WAIT_MS,
    });
  });

  describe("reporting the discarded budget", () => {
    let seen: AmbientTransactionOptionsDiscard[];
    let stopObserving: () => void;

    beforeEach(() => {
      seen = [];
      stopObserving = observeAmbientTransactionOptionDiscards((discard) => {
        seen.push(discard);
      });
    });

    afterEach(() => {
      stopObserving();
    });

    it("reports the options the ambient join could not honor", async () => {
      await withDb.tx(() =>
        withDb.tx(() => Promise.resolve(null), { maxWait: 111, timeout: 222 })
      );

      expect(seen).toHaveLength(1);
      expect(seen[0]?.discarded).toEqual({ maxWait: 111, timeout: 222 });
    });

    it("carries a stack so the nested call site can be named", async () => {
      await withDb.tx(() =>
        withDb.tx(() => Promise.resolve(null), { timeout: 222 })
      );

      expect(seen[0]?.stack).toContain("withDb.tx ambient join");
    });

    it("reports once per nested call, so a fan-out is counted", async () => {
      await withDb.tx(async () => {
        await withDb.tx(() => Promise.resolve(null), { timeout: 1 });
        await withDb.tx(() => Promise.resolve(null), { timeout: 2 });
      });

      expect(seen.map((discard) => discard.discarded.timeout)).toEqual([1, 2]);
    });

    it("stays silent for a nested call that asked for no budget", async () => {
      await withDb.tx(() => withDb.tx(() => Promise.resolve(null)));

      expect(seen).toEqual([]);
    });

    it("stays silent for the OUTERMOST transaction's own options", async () => {
      await withDb.tx(() => Promise.resolve(null), { timeout: 999 });

      expect(seen).toEqual([]);
    });

    it("stops reporting once the observer is removed", async () => {
      stopObserving();

      await withDb.tx(() =>
        withDb.tx(() => Promise.resolve(null), { timeout: 222 })
      );

      expect(seen).toEqual([]);
    });
  });

  it("THROWS when an isolationLevel is requested inside an ambient transaction", async () => {
    await expect(
      withDb.tx(() =>
        withDb.tx(() => Promise.resolve(null), {
          isolationLevel: "Serializable" as never,
        })
      )
    ).rejects.toThrow(AMBIENT_ISOLATION_REFUSAL);
  });

  it("names the requested level in the refusal", async () => {
    await expect(
      withDb.tx(() =>
        withDb.tx(() => Promise.resolve(null), {
          isolationLevel: "RepeatableRead" as never,
        })
      )
    ).rejects.toThrow(REPEATABLE_READ);
  });

  it("does not run the nested callback when it refuses", async () => {
    const nested = vi.fn().mockResolvedValue(null);

    await withDb
      .tx(() => withDb.tx(nested, { isolationLevel: "Serializable" as never }))
      .catch(() => undefined);

    expect(nested).not.toHaveBeenCalled();
  });

  it("propagates the ambient tx through an intermediate await", async () => {
    const seen = await withDb.tx(async (outer) => {
      await Promise.resolve();
      return withDb((inner) => Promise.resolve({ outer, inner }));
    });

    expect(seen.inner).toBe(seen.outer);
  });
});

describe("withDb.inTransaction", () => {
  it("is false outside a transaction and inside a plain withDb", async () => {
    expect(withDb.inTransaction()).toBe(false);
    expect(await withDb(() => withDb.inTransaction())).toBe(false);
  });

  it("is true inside withDb.tx, including a joined nested call", async () => {
    const seen = await withDb.tx(async () => [
      withDb.inTransaction(),
      await withDb(() => withDb.inTransaction()),
      await withDb.tx(() => Promise.resolve(withDb.inTransaction())),
    ]);

    expect(seen).toEqual([true, true, true]);
    expect(withDb.inTransaction()).toBe(false);
  });
});
