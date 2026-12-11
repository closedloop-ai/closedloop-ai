import { type Prisma, withDb } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readStoredSessionShares } from "./document-cost-stored-shares";

vi.mock("@repo/database", async (importActual) => {
  const actual = await importActual<typeof import("@repo/database")>();
  return { ...actual, withDb: vi.fn() };
});

const queryRaw = vi.fn(
  (_statement: Prisma.Sql): Promise<unknown[]> => Promise.resolve([])
);

const ORGANIZATION_ID = "68df578d-c667-7e21-8131-c2dd9071b493";
const SESSION_ID = "019ef509-5774-7618-922c-753000d5f079";
const NOW = new Date("2026-10-02T12:00:00.000Z");
const MID_DAY_START = "2026-10-01T15:00:00.000Z";

beforeEach(() => {
  queryRaw.mockClear();
  vi.mocked(withDb).mockImplementation((run) =>
    Promise.resolve(run({ $queryRaw: queryRaw } as never))
  );
});

describe("the stored-share window's lower bound", () => {
  it("floors a mid-day startDate to its UTC day before comparing bucket_start", async () => {
    await readStoredSessionShares(
      ORGANIZATION_ID,
      [SESSION_ID],
      [],
      { startDate: MID_DAY_START },
      NOW
    );

    const bounded = queryRaw.mock.calls
      .map(([statement]) => statement)
      .filter((statement) => statement.values.includes(MID_DAY_START));
    expect(bounded.length).toBeGreaterThan(0);
    for (const statement of bounded) {
      expect(statement.sql).toContain(
        "s.bucket_start >= date_trunc('day', ?::timestamp)"
      );
    }
  });
});
