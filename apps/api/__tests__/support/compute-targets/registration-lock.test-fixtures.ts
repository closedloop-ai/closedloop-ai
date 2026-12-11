import { setTimeout as delay } from "node:timers/promises";
import { withDb } from "@repo/database";

export async function waitForRegistrationLockWaiters(minimum: number) {
  for (let poll = 0; poll < 100; poll++) {
    const [sample] = await withDb(
      (db) => db.$queryRaw<{ count: bigint }[]>`
      SELECT count(*) AS count FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'
    `
    );
    if (sample && sample.count >= BigInt(minimum)) {
      return true;
    }
    await delay(10);
  }
  return false;
}
