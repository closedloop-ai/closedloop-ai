import { describe, expect, it, vi } from "vitest";
import { DB_FANOUT_MAX_CONCURRENCY } from "./db-fanout";
import {
  chunkQueryIds,
  countInIdChunks,
  LINK_BRANCH_QUERY_CHUNK_SIZE,
  readInIdChunks,
} from "./session-pr-links-chunking";

describe("chunkQueryIds", () => {
  it("never emits a chunk wider than the shared IN-list bound", () => {
    const ids = Array.from(
      { length: LINK_BRANCH_QUERY_CHUNK_SIZE * 2 + 1 },
      (_unused, index) => `id-${index}`
    );

    const chunks = chunkQueryIds(ids);

    expect(chunks).toHaveLength(3);
    expect(
      chunks.every((chunk) => chunk.length <= LINK_BRANCH_QUERY_CHUNK_SIZE)
    ).toBe(true);
    expect(chunks.flat()).toEqual(ids);
  });

  it("emits nothing for an empty id list", () => {
    expect(chunkQueryIds([])).toEqual([]);
  });
});

describe("readInIdChunks", () => {
  const OVER_SPREAD_LIMIT_ROW_COUNT = 200_000;
  const bigRowSet = Array.from(
    { length: OVER_SPREAD_LIMIT_ROW_COUNT },
    (_unused, i) => ({ i })
  );

  it("accumulates 200,000 rows from a single chunk instead of throwing (RangeError regression)", async () => {
    const read = vi.fn(async (_chunk: string[]) => bigRowSet);

    const rows = await readInIdChunks(["id-1"], read);

    expect(rows).toHaveLength(OVER_SPREAD_LIMIT_ROW_COUNT);
  });

  it("returns rows in chunk order and preserves each chunk's row order", async () => {
    const ids = Array.from(
      { length: LINK_BRANCH_QUERY_CHUNK_SIZE * 2 + 1 },
      (_unused, index) => `id-${index}`
    );
    const read = vi.fn(async (chunk: string[]) => chunk.map((id) => ({ id })));

    const rows = await readInIdChunks(ids, read);

    expect(rows).toEqual(ids.map((id) => ({ id })));
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("calls read zero times and returns [] for an empty id list", async () => {
    const read = vi.fn(async (_chunk: string[]) => []);

    const rows = await readInIdChunks([], read);

    expect(read).not.toHaveBeenCalled();
    expect(rows).toEqual([]);
  });

  it("runs chunks concurrently rather than one at a time", async () => {
    const ids = overBoundIds();
    const expectedPeak = expectedPeakInFlight(chunkQueryIds(ids).length);
    let entered = 0;
    let inFlight = 0;
    let peakInFlight = 0;
    let releaseAll = () => {};
    const allEntered = new Promise<void>((resolve) => {
      releaseAll = resolve;
    });
    const read = vi.fn(async (chunk: string[]) => {
      entered += 1;
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      if (entered === expectedPeak) {
        releaseAll();
      }
      await allEntered;
      inFlight -= 1;
      return chunk.map((id) => ({ id }));
    });

    const rows = await readInIdChunks(ids, read);

    expect(peakInFlight).toBe(expectedPeak);
    expect(rows).toEqual(ids.map((id) => ({ id })));
  }, 10_000);

  it("returns rows in chunk order when later chunks resolve first", async () => {
    const ids = Array.from(
      { length: LINK_BRANCH_QUERY_CHUNK_SIZE * 2 + 1 },
      (_unused, index) => `id-${index}`
    );
    const pending: (() => void)[] = [];
    const read = vi.fn(
      (chunk: string[]) =>
        new Promise<{ id: string }[]>((resolve) => {
          pending.push(() => resolve(chunk.map((id) => ({ id }))));
        })
    );

    const rowsPromise = readInIdChunks(ids, read);
    await waitForCallCount(read, 3);
    for (const resolveChunk of [...pending].reverse()) {
      resolveChunk();
    }

    expect(await rowsPromise).toEqual(ids.map((id) => ({ id })));
  }, 10_000);
});

describe("countInIdChunks", () => {
  it("sums every chunk's count and runs the chunks concurrently", async () => {
    const ids = overBoundIds();
    const expectedPeak = expectedPeakInFlight(chunkQueryIds(ids).length);
    let entered = 0;
    let inFlight = 0;
    let peakInFlight = 0;
    let releaseAll = () => {};
    const allEntered = new Promise<void>((resolve) => {
      releaseAll = resolve;
    });
    const count = vi.fn(async (chunk: string[]) => {
      entered += 1;
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      if (entered === expectedPeak) {
        releaseAll();
      }
      await allEntered;
      inFlight -= 1;
      return chunk.length;
    });

    const total = await countInIdChunks(ids, count);

    expect(peakInFlight).toBe(expectedPeak);
    expect(total).toBe(ids.length);
  }, 10_000);

  it("counts zero times and returns 0 for an empty id list", async () => {
    const count = vi.fn(async (_chunk: string[]) => 0);

    expect(await countInIdChunks([], count)).toBe(0);
    expect(count).not.toHaveBeenCalled();
  });
});

async function waitForCallCount(
  spy: { mock: { calls: unknown[] } },
  times: number
): Promise<void> {
  for (let turn = 0; turn < 1000; turn += 1) {
    if (spy.mock.calls.length >= times) {
      return;
    }
    await Promise.resolve();
  }
  throw new Error(
    `expected ${times} calls, saw ${spy.mock.calls.length} after 1000 microtask turns`
  );
}

function expectedPeakInFlight(totalChunks: number): number {
  return Math.min(totalChunks, DB_FANOUT_MAX_CONCURRENCY);
}

function overBoundIds(): string[] {
  return Array.from(
    {
      length: LINK_BRANCH_QUERY_CHUNK_SIZE * (DB_FANOUT_MAX_CONCURRENCY + 1),
    },
    (_unused, index) => `id-${index}`
  );
}
