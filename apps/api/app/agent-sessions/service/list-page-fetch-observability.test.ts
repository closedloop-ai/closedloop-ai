import {
  ListQueryExecution,
  ListQuerySource,
} from "@repo/api/src/types/list-query-observability";
import { Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  getRequestListQueryLogFields,
  recordRequestListQuerySource,
  runWithRequestSpanAttribution,
} from "@/lib/observability/request-span-attribution";

const READ_STOP_PATTERN = /stop after strategy selection/;

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@repo/database", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@repo/database")>();
  const withDb = Object.assign(mocks.read, { tx: mocks.transaction });
  return { ...actual, withDb };
});

import { readSessionListOffsetPage } from "./session-list-compiled-read";

describe("PRD-721 AC-5 / DT-FS-14 API list execution observability", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.read.mockRejectedValue(new Error("stop after strategy selection"));
    mocks.transaction.mockRejectedValue(
      new Error("stop after strategy selection")
    );
  });

  it("records DatabasePage before the production read", async () => {
    let fields: Record<string, string | number> = {};

    await runWithRequestSpanAttribution(async () => {
      recordRequestListQuerySource(ListQuerySource.Legacy);
      await expect(
        readSessionListOffsetPage(
          { organizationId: "org-1", filters: {} },
          { offset: 0, limit: 20 }
        )
      ).rejects.toThrow(READ_STOP_PATTERN);
      fields = getRequestListQueryLogFields();
    });

    expect(fields).toMatchObject({
      list_query_source: ListQuerySource.Legacy,
      list_query_execution: ListQueryExecution.DatabasePage,
    });
  });
});

describe("ISS-6892 the compiled offset page and its total share one snapshot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens one RepeatableRead transaction and runs no read outside it", async () => {
    const readSites: string[] = [];
    const openedTransactions: unknown[] = [];
    let depth = 0;
    const db = {
      $queryRaw: vi
        .fn()
        .mockResolvedValueOnce([{ id: "sess-1" }])
        .mockResolvedValue([{ total: 1 }]),
      sessionDetail: {
        findMany: vi.fn().mockResolvedValue([{ artifactId: "sess-1" }]),
      },
    };
    mocks.transaction.mockImplementation(
      async (callback: () => unknown, options: unknown) => {
        openedTransactions.push(options);
        depth += 1;
        try {
          return await callback();
        } finally {
          depth -= 1;
        }
      }
    );
    mocks.read.mockImplementation((callback: (client: unknown) => unknown) => {
      readSites.push(depth > 0 ? "in-tx" : "outside-tx");
      return callback(db);
    });

    const page = await readSessionListOffsetPage(
      { organizationId: "org-1", filters: { quality: "substantive" } },
      { offset: 0, limit: 20 }
    );

    expect(openedTransactions).toEqual([
      expect.objectContaining({
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      }),
    ]);
    expect(readSites).toEqual(["in-tx", "in-tx", "in-tx", "in-tx"]);
    expect(page).toEqual({
      items: [{ artifactId: "sess-1" }],
      total: 1,
      idleCount: 1,
    });
  });
});
