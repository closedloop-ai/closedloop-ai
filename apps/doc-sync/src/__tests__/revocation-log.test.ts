import { log } from "@repo/observability/log";
import { REVOCATION_RETENTION_MS } from "@repo/realtime-contract/revocations";
import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DOC_SYNC_REVOCATION_DROPPED_EVENT,
  DOC_SYNC_REVOCATIONS_LOAD_FAILED_EVENT,
  DOC_SYNC_REVOCATIONS_LOADED_EVENT,
  loadRevocationsOrExit,
  pgRevocationLog,
} from "../storage/revocation-log";
import { ORG } from "../test-support/test-tokens";

const NOW = 5_000_000;
const LIVE = [
  { target: { userId: "user-a" }, at: NOW - 1000 },
  { target: { orgId: ORG }, at: NOW },
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe("loading the revocation log at boot", () => {
  it("reads it as of now and returns what it holds", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    const read = vi.fn(() => Promise.resolve(LIVE));
    const exit = vi.fn();

    const loaded = await loadRevocationsOrExit(
      { read },
      { exit, flushLogs: () => Promise.resolve(), now: () => NOW }
    );

    expect(loaded).toEqual(LIVE);
    expect(read).toHaveBeenCalledWith(NOW);
    expect(exit).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith("Doc sync revocations loaded", {
      event: DOC_SYNC_REVOCATIONS_LOADED_EVENT,
      count: LIVE.length,
    });
  });

  it("refuses to boot when the store is unreachable: logs the fatal, flushes, then exits 1", async () => {
    const order: string[] = [];
    const error = vi.spyOn(log, "error").mockImplementation(() => {
      order.push("log");
    });
    const unreachable = Object.assign(new Error("connect ECONNREFUSED"), {
      code: "ECONNREFUSED",
    });

    const loaded = await loadRevocationsOrExit(
      { read: () => Promise.reject(unreachable) },
      {
        exit: (code) => {
          order.push(`exit ${code}`);
        },
        flushLogs: () => {
          order.push("flush");
          return Promise.resolve();
        },
      }
    );

    expect(loaded).toBeUndefined();
    expect(order).toEqual(["log", "flush", "exit 1"]);
    expect(error).toHaveBeenCalledWith(
      "Doc sync refused to boot: revocation log read failed",
      {
        event: DOC_SYNC_REVOCATIONS_LOAD_FAILED_EVENT,
        fatal: true,
        code: "ECONNREFUSED",
      }
    );
  });
});

function stubbedPool(
  answer: (text: string, values: unknown[] | undefined) => unknown
) {
  const pool = new pg.Pool();
  const query = vi
    .spyOn(pool, "query")
    .mockImplementation((text: unknown, values?: unknown) => {
      const result = answer(
        String(text),
        Array.isArray(values) ? values : undefined
      );
      return result instanceof Error
        ? Promise.reject(result)
        : Promise.resolve(result);
    });
  return { pool, query };
}

describe("pgRevocationLog.append", () => {
  it("upserts the revoke by target, then trims everything at or before one retention window earlier", async () => {
    const { pool, query } = stubbedPool(() => ({ rows: [], rowCount: 0 }));
    const target = { userId: "user-a" };

    await pgRevocationLog(pool).append({ target, at: NOW });

    expect(query).toHaveBeenCalledTimes(2);
    expect(String(query.mock.calls[0]?.[0])).toContain(
      "INSERT INTO revocation"
    );
    expect(query.mock.calls[0]?.[1]).toEqual([JSON.stringify(target), NOW]);
    expect(query.mock.calls[1]).toEqual([
      "DELETE FROM revocation WHERE at_ms <= $1",
      [NOW - REVOCATION_RETENTION_MS],
    ]);
  });

  it("resolves when the trim fails, because the revoke is durable once the upsert commits", async () => {
    const { pool, query } = stubbedPool((text) =>
      text.startsWith("DELETE") ? new Error("trim failed") : { rows: [] }
    );

    await expect(
      pgRevocationLog(pool).append({ target: { orgId: ORG }, at: NOW })
    ).resolves.toBeUndefined();
    expect(query).toHaveBeenCalledTimes(2);
  });

  it("rejects when the upsert fails, without trimming", async () => {
    const failure = new Error("upsert failed");
    const { pool, query } = stubbedPool(() => failure);

    await expect(
      pgRevocationLog(pool).append({ target: { orgId: ORG }, at: NOW })
    ).rejects.toBe(failure);
    expect(query).toHaveBeenCalledTimes(1);
  });
});

describe("pgRevocationLog.read", () => {
  it("asks for rows inside the retention window and returns the ones that parse", async () => {
    const { pool, query } = stubbedPool(() => ({
      rows: LIVE.map((entry) => ({ entry })),
    }));

    await expect(pgRevocationLog(pool).read(NOW)).resolves.toEqual(LIVE);
    expect(query.mock.calls[0]?.[1]).toEqual([NOW - REVOCATION_RETENTION_MS]);
  });

  it("drops a malformed row with a warning that carries its byte size and not its content, and keeps the others", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const malformed = { target: { userId: "secret-user" }, at: "not-a-number" };
    const { pool } = stubbedPool(() => ({
      rows: [{ entry: malformed }, { entry: LIVE[0] }],
    }));

    await expect(pgRevocationLog(pool).read(NOW)).resolves.toEqual([LIVE[0]]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith("Doc sync revocation log row dropped", {
      event: DOC_SYNC_REVOCATION_DROPPED_EVENT,
      bytes: Buffer.byteLength(JSON.stringify(malformed), "utf8"),
    });
  });
});
