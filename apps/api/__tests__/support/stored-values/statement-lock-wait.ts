import { withDb } from "@repo/database";

const LOCK_WAIT_POLLS = 5000;

export async function untilStatementWaitsOnLock(
  fragment: string,
  during: Promise<unknown>
): Promise<void> {
  let settled = false;
  during.then(
    () => {
      settled = true;
    },
    () => {
      settled = true;
    }
  );
  for (let poll = 0; !settled && poll < LOCK_WAIT_POLLS; poll++) {
    const [row] = await withDb(
      (db) =>
        db.$queryRaw<{ waiting: boolean }[]>`
        SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity
          WHERE pid <> pg_backend_pid() AND datname = current_database()
            AND wait_event_type = 'Lock'
            AND strpos(query, ${fragment}) > 0
        ) AS waiting
      `
    );
    if (row?.waiting) {
      return;
    }
    await new Promise((resolve) => setImmediate(resolve));
  }
  throw new Error(`no statement containing "${fragment}" waited on a lock`);
}
