import { withDb } from "@repo/database";
import { toIsoDateOnly } from "@/lib/date-only";
import type { DeliveryPointWindow } from "@/lib/delivery-points/delivery-point-attribution";
import type { BackfillCursors } from "./day-plan";

export type BackfillDayOutcome = {
  readonly day: string;
  readonly succeeded: boolean;
  readonly failureReason: string | null;
  readonly rowsWritten: number;
};

export type OrganizationBackfillState = {
  readonly cursors: BackfillCursors;
  readonly attemptedDays: readonly string[];
};

export async function readOrganizationBackfillState(
  organizationId: string,
  attemptedDayLimit: number
): Promise<OrganizationBackfillState> {
  const limit = Math.max(1, Math.floor(attemptedDayLimit));
  const cursorRow = await withDb((db) =>
    db.penseroBackfillCursor.findUnique({
      where: { organizationId },
      select: { backwardCursor: true, recheckCursor: true },
    })
  );
  const recheckCursor = cursorRow?.recheckCursor ?? null;

  const afterCursor = await withDb((db) =>
    db.penseroBackfillDay.findMany({
      where: {
        organizationId,
        ...(recheckCursor ? { day: { gt: recheckCursor } } : {}),
      },
      select: { day: true },
      orderBy: { day: "asc" },
      take: limit,
    })
  );

  const days = new Set(afterCursor.map((row) => toIsoDateOnly(row.day)));
  if (days.size < limit) {
    const wrapped = await withDb((db) =>
      db.penseroBackfillDay.findMany({
        where: { organizationId },
        select: { day: true },
        orderBy: { day: "asc" },
        take: limit - days.size,
      })
    );
    for (const row of wrapped) {
      days.add(toIsoDateOnly(row.day));
    }
  }

  return {
    cursors: {
      backwardCursor: cursorRow?.backwardCursor
        ? toIsoDateOnly(cursorRow.backwardCursor)
        : null,
      recheckCursor: recheckCursor ? toIsoDateOnly(recheckCursor) : null,
    },
    attemptedDays: [...days].sort(),
  };
}

export async function recordBackfillDayAttempt(
  organizationId: string,
  attemptedAt: Date,
  outcome: BackfillDayOutcome
): Promise<void> {
  const day = new Date(`${outcome.day}T00:00:00.000Z`);
  const successFields = outcome.succeeded
    ? {
        lastSuccessAt: attemptedAt,
        lastFailureReason: null,
        lastRowsWritten: outcome.rowsWritten,
      }
    : { lastFailureReason: outcome.failureReason };

  await withDb((db) =>
    db.penseroBackfillDay.upsert({
      where: { organizationId_day: { organizationId, day } },
      create: {
        organizationId,
        day,
        lastAttemptAt: attemptedAt,
        attemptCount: 1,
        lastSuccessAt: outcome.succeeded ? attemptedAt : null,
        lastFailureReason: outcome.succeeded ? null : outcome.failureReason,
        lastRowsWritten: outcome.succeeded ? outcome.rowsWritten : 0,
      },
      update: {
        lastAttemptAt: attemptedAt,
        attemptCount: { increment: 1 },
        ...successFields,
      },
    })
  );
}

export async function writeBackfillCursors(
  organizationId: string,
  cursors: BackfillCursors
): Promise<void> {
  const backwardCursor = toDateOrNull(cursors.backwardCursor);
  const recheckCursor = toDateOrNull(cursors.recheckCursor);

  await withDb((db) =>
    db.penseroBackfillCursor.upsert({
      where: { organizationId },
      create: { organizationId, backwardCursor, recheckCursor },
      update: { recheckCursor },
    })
  );

  if (!backwardCursor) {
    return;
  }
  await withDb((db) =>
    db.penseroBackfillCursor.updateMany({
      where: {
        organizationId,
        OR: [
          { backwardCursor: null },
          { backwardCursor: { gt: backwardCursor } },
        ],
      },
      data: { backwardCursor },
    })
  );
}

function toDateOrNull(day: string | null): Date | null {
  return day ? new Date(`${day}T00:00:00.000Z`) : null;
}

export async function hasFailedPenseroBackfillDay(
  organizationId: string,
  window?: DeliveryPointWindow
): Promise<boolean> {
  const row = await withDb((db) =>
    db.penseroBackfillDay.findFirst({
      where: { organizationId, lastSuccessAt: null, ...dayRange(window) },
      select: { id: true },
    })
  );
  return row !== null;
}

function dayRange(window: DeliveryPointWindow | undefined) {
  if (!(window?.start || window?.end)) {
    return {};
  }
  return {
    day: {
      ...(window.start ? { gte: utcDay(window.start) } : {}),
      ...(window.end ? { lte: utcDay(window.end) } : {}),
    },
  };
}

function utcDay(instant: Date): Date {
  return new Date(`${toIsoDateOnly(instant)}T00:00:00.000Z`);
}
