import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { armEachStatement, withStatementDeadline } from "../statement-deadline";

type FakeTransaction = Parameters<typeof armEachStatement>[0];

const ARM = /^SET LOCAL statement_timeout = '(\d+)ms'$/;
const STATEMENT_MS = 10_000;

describe("armEachStatement (ISS-14706)", () => {
  let log: string[];
  let tx: FakeTransaction;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T12:00:00.000Z"));
    log = [];
    let connection = Promise.resolve();
    const send = (sql: string) => {
      const ran = connection.then(() => {
        const armed = ARM.exec(sql);
        if (armed) {
          log.push(`ARM ${armed[1]}`);
          return;
        }
        log.push(sql);
        vi.advanceTimersByTime(STATEMENT_MS);
      });
      connection = ran;
      return ran;
    };
    tx = armEachStatement({
      queryRaw: async (query) => {
        await send(query.sql);
        return { columnNames: [], columnTypes: [], rows: [] };
      },
      executeRaw: async (query) => {
        await send(query.sql);
        return 0;
      },
    } as Partial<FakeTransaction> as FakeTransaction);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const query = (sql: string) => ({ sql, args: [], argTypes: [] });

  it("re-arms each statement, concurrent ones included, with the time left at its own start", async () => {
    await withStatementDeadline(Date.now() + 35_000, async () => {
      await tx.queryRaw(query("SELECT page"));
      await Promise.all([
        tx.queryRaw(query("SELECT documents")),
        tx.queryRaw(query("SELECT custom_fields")),
      ]);
      await tx.executeRaw(query("SELECT late"));
    });

    expect(log).toEqual([
      "ARM 35000",
      "SELECT page",
      "ARM 25000",
      "SELECT documents",
      "ARM 15000",
      "SELECT custom_fields",
      "ARM 5000",
      "SELECT late",
    ]);
  });

  it("floors a spent deadline at 1 ms, since 0 means no timeout", async () => {
    await withStatementDeadline(Date.now() + STATEMENT_MS, async () => {
      await tx.queryRaw(query("SELECT first"));
      await tx.queryRaw(query("SELECT second"));
    });

    expect(log).toEqual([
      `ARM ${STATEMENT_MS}`,
      "SELECT first",
      "ARM 1",
      "SELECT second",
    ]);
  });

  it("runs savepoint statements unarmed, so a rollback after a failure is not refused", async () => {
    await withStatementDeadline(Date.now() + 30_000, async () => {
      await tx.executeRaw(query("SAVEPOINT facet"));
      await tx.executeRaw(query("ROLLBACK TO SAVEPOINT facet"));
      await tx.executeRaw(query("RELEASE SAVEPOINT facet"));
    });

    expect(log).toEqual([
      "SAVEPOINT facet",
      "ROLLBACK TO SAVEPOINT facet",
      "RELEASE SAVEPOINT facet",
    ]);
  });

  it("arms a lazy query that starts only when awaited", async () => {
    const lazy: PromiseLike<unknown> = {
      // biome-ignore lint/suspicious/noThenProperty: models Prisma's lazy PrismaPromise
      then: (resolve) => tx.queryRaw(query("SELECT lazy")).then(resolve),
    };

    await withStatementDeadline(Date.now() + 30_000, () => lazy);

    expect(log).toEqual(["ARM 30000", "SELECT lazy"]);
  });

  it("arms a statement whose deadline was opened by another bundled copy of the module", async () => {
    vi.resetModules();
    const otherCopy = await import("../statement-deadline");
    expect(otherCopy.withStatementDeadline).not.toBe(withStatementDeadline);

    await otherCopy.withStatementDeadline(Date.now() + 30_000, async () => {
      await tx.queryRaw(query("SELECT across_bundles"));
    });

    expect(log).toEqual(["ARM 30000", "SELECT across_bundles"]);
  });

  it("leaves a statement outside any deadline unarmed", async () => {
    await tx.queryRaw(query("SELECT unbounded"));

    expect(log).toEqual(["SELECT unbounded"]);
  });
});
