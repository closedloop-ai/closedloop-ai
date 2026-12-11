import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DB_QUERY_TIMEOUT_MS } from "../pool-config";
import {
  type BlackholePostgres,
  startBlackholePostgres,
} from "./support/blackhole-postgres";
import { errorMessage, track } from "./support/track-settlement";

/**
 * ISS-14878 (folded into ISS-10819): pg's client-side `query_timeout` against
 * a server that stops answering mid-connection. A real pg 8.20.0 client talks
 * TCP to `startBlackholePostgres`; only `setTimeout` and `Date` are faked, so
 * the socket I/O is real and the timeout is pg's own timer.
 */

const QUERY_READ_TIMEOUT = "Query read timeout";

let server: BlackholePostgres;
let pool: pg.Pool;

beforeEach(async () => {
  server = await startBlackholePostgres();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  pool = new pg.Pool({
    host: "127.0.0.1",
    port: server.port,
    user: "app",
    database: "app",
    max: 1,
    query_timeout: DB_QUERY_TIMEOUT_MS,
  });
});

afterEach(async () => {
  vi.useRealTimers();
  await server.close();
});

describe("query_timeout on a connection whose server stopped answering", () => {
  it("rejects a pooled query at the timeout and destroys the dead connection", async () => {
    await pool.query("SELECT 1");
    server.blackhole();
    const closed = server.nextClose();

    const query = track(pool.query("SELECT 2"));
    await vi.advanceTimersByTimeAsync(DB_QUERY_TIMEOUT_MS - 1);
    expect(query.outcome).toBe("pending");

    await vi.advanceTimersByTimeAsync(1);
    expect(query.outcome).toBe("rejected");
    expect(errorMessage(query.error)).toBe(QUERY_READ_TIMEOUT);

    await closed;
    expect(server.openSockets()).toBe(0);
    expect(pool.totalCount).toBe(0);
  });

  it("rejects an interactive transaction's statement at the timeout, but Prisma's rollback returns the connection to the pool open", async () => {
    // Establishes the design's open question (ISS-10819 design §4) for the
    // PrismaPg transaction path, in the order Prisma 7.10.1 closes a failed
    // transaction: a ROLLBACK statement, then `rollback()`, which releases the
    // client WITHOUT an error. pg's read timeout never clears the hung query,
    // so the ROLLBACK waits a second timeout and pg-pool keeps the client.
    const adapter = await new PrismaPg(pool).connect();
    const tx = await adapter.startTransaction();
    server.blackhole();

    const statement = track(
      tx.queryRaw({ sql: "SELECT 2", args: [], argTypes: [] })
    );
    await vi.advanceTimersByTimeAsync(DB_QUERY_TIMEOUT_MS - 1);
    expect(statement.outcome).toBe("pending");
    await vi.advanceTimersByTimeAsync(1);
    expect(statement.outcome).toBe("rejected");

    const rollbackStatement = track(
      tx.executeRaw({ sql: "ROLLBACK", args: [], argTypes: [] })
    );
    await vi.advanceTimersByTimeAsync(DB_QUERY_TIMEOUT_MS);
    expect(rollbackStatement.outcome).toBe("rejected");
    await tx.rollback();

    expect(pool.idleCount).toBe(1);
    expect(server.openSockets()).toBe(1);

    const nextBorrower = track(pool.query("SELECT 3"));
    await vi.advanceTimersByTimeAsync(DB_QUERY_TIMEOUT_MS);
    expect(errorMessage(nextBorrower.error)).toBe(QUERY_READ_TIMEOUT);
    expect(pool.totalCount).toBe(0);
  });
});
