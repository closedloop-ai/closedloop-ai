import { withDb } from "@repo/database";
import { vi } from "vitest";

export function countTransactions(): { opened: number; calls: number } {
  const counts = { opened: 0, calls: 0 };
  const original = withDb.tx;
  let depth = 0;
  vi.spyOn(withDb, "tx").mockImplementation(async (run, options) => {
    counts.calls += 1;
    if (depth === 0) {
      counts.opened += 1;
    }
    depth += 1;
    try {
      return await original(run, options);
    } finally {
      depth -= 1;
    }
  });
  return counts;
}
