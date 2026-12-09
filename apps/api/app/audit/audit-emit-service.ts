import type { AuditAction, AuditObjectType } from "@repo/api/src/types/audit";
import { AuditActorType } from "@repo/api/src/types/audit";
import { type Prisma, withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { waitUntil } from "@vercel/functions";
import { reportAuditOutboxEnqueueFailure } from "@/lib/observability/audit-outbox-enqueue-telemetry";
import { auditLedgerService } from "./audit-ledger-service";

export type AuditActor = {
  actorType: AuditActorType;
  actorId: string | null;
};

export function userAuditActor(userId: string): AuditActor {
  return { actorType: AuditActorType.User, actorId: userId };
}

export function systemAuditActor(): AuditActor {
  return { actorType: AuditActorType.System, actorId: null };
}

export type AuditEmitInput = {
  organizationId: string;
  actor: AuditActor;
  action: AuditAction;
  objectType: AuditObjectType;
  objectId: string;
  detail?: Prisma.InputJsonValue;
};

export async function emitAuditEvent(input: AuditEmitInput): Promise<void> {
  try {
    await withDb((db) =>
      db.auditOutbox.create({
        data: {
          organizationId: input.organizationId,
          action: input.action,
          actorType: input.actor.actorType,
          actorId: input.actor.actorId,
          objectType: input.objectType,
          objectId: input.objectId,
          detail: input.detail ?? {},
        },
      })
    );
  } catch (error) {
    reportAuditOutboxEnqueueFailure({
      organizationId: input.organizationId,
      action: input.action,
      error,
    });
  }
}

export function dispatchAuditEvent(input: AuditEmitInput): void {
  waitUntil(emitAuditEventAndFlush(input));
}

export async function emitAuditEvents(
  inputs: readonly AuditEmitInput[]
): Promise<void> {
  if (inputs.length === 0) {
    return;
  }
  try {
    await withDb((db) =>
      db.auditOutbox.createMany({
        data: inputs.map((input) => ({
          organizationId: input.organizationId,
          action: input.action,
          actorType: input.actor.actorType,
          actorId: input.actor.actorId,
          objectType: input.objectType,
          objectId: input.objectId,
          detail: input.detail ?? {},
        })),
      })
    );
  } catch (error) {
    for (const group of groupFailedAuditInputs(inputs)) {
      reportAuditOutboxEnqueueFailure({ ...group, error });
    }
  }
}

export function dispatchAuditEvents(inputs: readonly AuditEmitInput[]): void {
  waitUntil(emitAuditEventsAndFlush(inputs));
}

export type AuditOutboxDrainSummary = {
  claimed: number;

  appended: number;

  skipped: number;

  failed: number;

  remaining: number;
};

const DrainRowOutcome = {
  Appended: "appended",

  Skipped: "skipped",

  Failed: "failed",
} as const;

type DrainRowOutcome = (typeof DrainRowOutcome)[keyof typeof DrainRowOutcome];

const DRAIN_BATCH_LIMIT = 200;

export const MAX_DRAIN_ATTEMPTS = 10;

const DRAIN_PASS_BUDGET_MS = 60_000;

type PendingOutboxRow = {
  id: string;
  organizationId: string;
  action: string;
  actorType: string;
  actorId: string | null;
  objectType: string;
  objectId: string;
  detail: Prisma.JsonValue;
  attempts: number;
};

export async function drainAuditOutbox(
  limit = DRAIN_BATCH_LIMIT,
  passBudgetMs = DRAIN_PASS_BUDGET_MS
): Promise<AuditOutboxDrainSummary> {
  const passStart = Date.now();
  const pending = await withDb((db) =>
    db.auditOutbox.findMany({
      where: { attempts: { lt: MAX_DRAIN_ATTEMPTS } },
      orderBy: { createdAt: "asc" },
      take: limit,
      select: {
        id: true,
        organizationId: true,
        action: true,
        actorType: true,
        actorId: true,
        objectType: true,
        objectId: true,
        detail: true,
        attempts: true,
      },
    })
  );

  const summary: AuditOutboxDrainSummary = {
    claimed: pending.length,
    appended: 0,
    skipped: 0,
    failed: 0,
    remaining: 0,
  };

  for (let i = 0; i < pending.length; i += 1) {
    if (i > 0 && Date.now() - passStart >= passBudgetMs) {
      summary.remaining = pending.length - i;
      break;
    }

    const outcome = await appendPendingRow(pending[i]);
    if (outcome === DrainRowOutcome.Appended) {
      summary.appended += 1;
    } else if (outcome === DrainRowOutcome.Skipped) {
      summary.skipped += 1;
    } else {
      summary.failed += 1;
    }
  }

  return summary;
}

async function appendPendingRow(
  row: PendingOutboxRow
): Promise<DrainRowOutcome> {
  try {
    const { claimed } = await auditLedgerService.appendClaimingOutbox(
      row.id,
      {
        organizationId: row.organizationId,
        action: row.action,
        actorType: row.actorType as AuditActorType,
        actorId: row.actorId,
        objectType: row.objectType,
        objectId: row.objectId,
        detail: (row.detail ?? {}) as Prisma.InputJsonValue,
      },
      MAX_DRAIN_ATTEMPTS
    );
    return claimed ? DrainRowOutcome.Appended : DrainRowOutcome.Skipped;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    log.error("[audit-emit] failed to append outbox row", {
      outboxId: row.id,
      organizationId: row.organizationId,
      action: row.action,
      attempts: row.attempts + 1,
      error: message,
    });
    await recordDrainFailure(row.id, message);
    return DrainRowOutcome.Failed;
  }
}

async function recordDrainFailure(id: string, message: string): Promise<void> {
  try {
    await withDb((db) =>
      db.auditOutbox.updateMany({
        where: { id, attempts: { lt: MAX_DRAIN_ATTEMPTS } },
        data: { attempts: { increment: 1 }, lastError: message.slice(0, 500) },
      })
    );
  } catch (updateError) {
    log.error("[audit-emit] failed to record outbox drain failure", {
      outboxId: id,
      error:
        updateError instanceof Error
          ? updateError.message
          : String(updateError),
    });
  }
}

export async function enqueueAuditEvent(input: AuditEmitInput): Promise<void> {
  await withDb((db) =>
    db.auditOutbox.create({
      data: {
        organizationId: input.organizationId,
        action: input.action,
        actorType: input.actor.actorType,
        actorId: input.actor.actorId,
        objectType: input.objectType,
        objectId: input.objectId,
        detail: input.detail ?? {},
      },
      select: { id: true },
    })
  );
}

export async function enqueueAuditEvents(
  inputs: readonly AuditEmitInput[]
): Promise<void> {
  if (inputs.length === 0) {
    return;
  }
  await withDb((db) =>
    db.auditOutbox.createMany({
      data: inputs.map((input) => ({
        organizationId: input.organizationId,
        action: input.action,
        actorType: input.actor.actorType,
        actorId: input.actor.actorId,
        objectType: input.objectType,
        objectId: input.objectId,
        detail: input.detail ?? {},
      })),
    })
  );
}

type FailedAuditInputGroup = {
  organizationId: string;
  action: AuditAction;
  count: number;
};

/** Keep deferred audit work and the log flush in one serverless lifetime. */
async function emitAuditEventAndFlush(input: AuditEmitInput): Promise<void> {
  await emitAuditEvent(input);
  await log.flush();
}

/** Keep deferred bulk audit work and the log flush in one serverless lifetime. */
async function emitAuditEventsAndFlush(
  inputs: readonly AuditEmitInput[]
): Promise<void> {
  await emitAuditEvents(inputs);
  await log.flush();
}

function groupFailedAuditInputs(
  inputs: readonly AuditEmitInput[]
): FailedAuditInputGroup[] {
  const countsByOrganization = new Map<string, Map<AuditAction, number>>();
  for (const input of inputs) {
    let countsByAction = countsByOrganization.get(input.organizationId);
    if (!countsByAction) {
      countsByAction = new Map<AuditAction, number>();
      countsByOrganization.set(input.organizationId, countsByAction);
    }
    countsByAction.set(
      input.action,
      (countsByAction.get(input.action) ?? 0) + 1
    );
  }

  const groups: FailedAuditInputGroup[] = [];
  for (const [organizationId, countsByAction] of countsByOrganization) {
    for (const [action, count] of countsByAction) {
      groups.push({ organizationId, action, count });
    }
  }
  return groups;
}
