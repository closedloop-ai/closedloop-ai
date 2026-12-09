import { toLocalDateOnly } from "@/lib/date-only";

const MS_PER_DAY = 86_400_000;

export async function runDailyBucketedQuery<T>(
  requestedZone: string | undefined,
  runQuery: (zone: string | undefined) => Promise<T[]>
): Promise<{ rows: T[]; bucketedZone: string | undefined }> {
  try {
    return { rows: await runQuery(requestedZone), bucketedZone: requestedZone };
  } catch (error) {
    if (!requestedZone) {
      throw error;
    }
    const msg = error instanceof Error ? error.message : String(error);
    if (!msg.toLowerCase().includes("time zone")) {
      throw error;
    }
    return { rows: await runQuery(undefined), bucketedZone: undefined };
  }
}

export function makeDayKey(timeZone?: string): (date: Date) => string {
  return (date) => toLocalDateOnly(date, timeZone);
}

export function eachDayKey(
  start: Date,
  end: Date,
  timeZone?: string
): string[] {
  const toKey = makeDayKey(timeZone);
  const keys: string[] = [];
  const cursor = new Date(`${toKey(start)}T00:00:00.000Z`);
  const endDay = new Date(`${toKey(end)}T00:00:00.000Z`).getTime();
  while (cursor.getTime() <= endDay) {
    keys.push(cursor.toISOString().slice(0, 10));
    cursor.setTime(cursor.getTime() + MS_PER_DAY);
  }
  return keys;
}
