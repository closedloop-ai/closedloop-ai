import pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pgDocumentStorage } from "../storage/document-storage";

afterEach(() => {
  vi.restoreAllMocks();
});

function stubbedPool() {
  const pool = new pg.Pool();
  const end = vi.spyOn(pool, "end").mockResolvedValue(undefined);
  const query = vi
    .spyOn(pool, "query")
    .mockImplementation(() => Promise.resolve({ rows: [], rowCount: 0 }));
  return { pool, end, query };
}

describe("pgDocumentStorage", () => {
  describe("without a probe pool", () => {
    it("pings through the store pool", async () => {
      const { pool, query } = stubbedPool();

      await expect(pgDocumentStorage(pool).ping()).resolves.toBeUndefined();
      expect(query).toHaveBeenCalledWith("SELECT 1");
    });

    it("ends the store pool exactly once on close", async () => {
      const { pool, end } = stubbedPool();

      await expect(pgDocumentStorage(pool).close()).resolves.toBeUndefined();
      expect(end).toHaveBeenCalledTimes(1);
    });
  });

  describe("with a probe pool", () => {
    it("pings through the probe pool and never touches the store pool", async () => {
      const store = stubbedPool();
      const probe = stubbedPool();

      await expect(
        pgDocumentStorage(store.pool, probe.pool).ping()
      ).resolves.toBeUndefined();
      expect(probe.query).toHaveBeenCalledWith("SELECT 1");
      expect(store.query).not.toHaveBeenCalled();
    });

    it("ends both pools on close and resolves to undefined", async () => {
      const store = stubbedPool();
      const probe = stubbedPool();

      await expect(
        pgDocumentStorage(store.pool, probe.pool).close()
      ).resolves.toBeUndefined();
      expect(store.end).toHaveBeenCalledTimes(1);
      expect(probe.end).toHaveBeenCalledTimes(1);
    });
  });
});
