import { headAttachmentObject, headAttachmentsBucket } from "@repo/aws";
import { keys as awsKeys } from "@repo/aws/keys";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { getSafeAttachmentStorageErrorMessage } from "./attachment-storage-key-redaction";
import { ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS } from "./attachments-service";

const ROW_PAGE_SIZE = 200;

const MAX_ROWS_SCANNED_PER_RUN = 2000;

const MAX_DELETIONS_PER_RUN = 500;

const MIN_ABSENCE_CONFIRMATION_GAP_SECONDS = 3600;

export type AttachmentRowReconcileResult = {
  summary: string;
  scanned: number;
  newlyAbsent: number;
  orphansConfirmed: number;
  orphansDeleted: number;
  recovered: number;
  ambiguous: number;
  truncated: boolean;
  dryRun: boolean;
  exitCode: 0 | 1;
};

export type AttachmentRowReconcileOptions = {
  now?: Date;
  apply?: boolean;
  maxDeletions?: number;
  maxRowsScanned?: number;
};

type CandidateRow = { id: string; key: string };

const HeadOutcome = {
  Absent: "absent",
  Present: "present",
  Ambiguous: "ambiguous",
} as const;
type HeadOutcome = (typeof HeadOutcome)[keyof typeof HeadOutcome];

type SweepTotals = {
  scanned: number;
  newlyAbsent: number;
  orphansConfirmed: number;
  orphansDeleted: number;
  recovered: number;
  ambiguous: number;
  truncated: boolean;
  firstAmbiguousError?: string;
};

type PhaseContext = {
  bucket: string;
  cutoff: Date;
  confirmBefore: Date;
  now: Date;
  dryRun: boolean;
  maxDeletions: number;
  maxRowsScanned: number;
};

function clampPositive(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.max(1, Math.floor(value));
}

async function classifyRow(
  row: CandidateRow,
  bucket: string
): Promise<{ outcome: HeadOutcome; error?: string }> {
  try {
    const head = await headAttachmentObject(row.key, bucket);
    return {
      outcome: head === null ? HeadOutcome.Absent : HeadOutcome.Present,
    };
  } catch (error) {
    return {
      outcome: HeadOutcome.Ambiguous,
      error: getSafeAttachmentStorageErrorMessage(error),
    };
  }
}

function findMarkedRows(
  context: PhaseContext,
  take: number
): Promise<CandidateRow[]> {
  return withDb((db) =>
    db.fileAttachment.findMany({
      where: {
        bucket: context.bucket,
        createdAt: { lt: context.cutoff },
        reconcileAbsent: true,
        reconciledAt: { lt: context.confirmBefore },
      },
      select: { id: true, key: true },
      orderBy: [{ reconciledAt: "asc" }, { id: "asc" }],
      take,
    })
  );
}

function findUnmarkedPage(
  context: PhaseContext,
  take: number
): Promise<CandidateRow[]> {
  return withDb((db) =>
    db.fileAttachment.findMany({
      where: {
        bucket: context.bucket,
        createdAt: { lt: context.cutoff },
        reconcileAbsent: false,
        reconciledAt: { lt: context.now },
      },
      select: { id: true, key: true },
      orderBy: [{ reconciledAt: "asc" }, { id: "asc" }],
      take,
    })
  );
}

async function stampRows(params: {
  ids: string[];
  reconcileAbsent?: boolean;
  now: Date;
}): Promise<void> {
  const { ids, reconcileAbsent, now } = params;
  if (ids.length === 0) {
    return;
  }
  await withDb((db) =>
    db.fileAttachment.updateMany({
      where: { id: { in: ids } },
      data: {
        reconciledAt: now,
        ...(reconcileAbsent === undefined ? {} : { reconcileAbsent }),
      },
    })
  );
}

async function deleteConfirmedOrphans(
  ids: string[],
  context: PhaseContext
): Promise<number> {
  const result = await withDb((db) =>
    db.fileAttachment.deleteMany({
      where: {
        id: { in: ids },
        createdAt: { lt: context.cutoff },
        reconcileAbsent: true,
        reconciledAt: { lt: context.confirmBefore },
      },
    })
  );
  return result.count;
}

async function runConfirmPhase(
  context: PhaseContext,
  totals: SweepTotals
): Promise<void> {
  const candidates = await findMarkedRows(context, context.maxDeletions + 1);
  if (candidates.length > context.maxDeletions) {
    totals.truncated = true;
  }
  const rows = candidates.slice(0, context.maxDeletions);

  const confirmedIds: string[] = [];
  const recoveredIds: string[] = [];

  for (const row of rows) {
    const { outcome, error } = await classifyRow(row, context.bucket);
    totals.scanned += 1;
    if (outcome === HeadOutcome.Absent) {
      confirmedIds.push(row.id);
    } else if (outcome === HeadOutcome.Present) {
      recoveredIds.push(row.id);
    } else {
      totals.ambiguous += 1;
      totals.firstAmbiguousError ??= error;
    }
  }

  totals.orphansConfirmed += confirmedIds.length;
  totals.recovered += recoveredIds.length;

  await stampRows({
    ids: recoveredIds,
    reconcileAbsent: false,
    now: context.now,
  });

  if (context.dryRun || confirmedIds.length === 0) {
    return;
  }
  for (let start = 0; start < confirmedIds.length; start += ROW_PAGE_SIZE) {
    const batch = confirmedIds.slice(start, start + ROW_PAGE_SIZE);
    totals.orphansDeleted += await deleteConfirmedOrphans(batch, context);
  }
}

async function runDiscoveryPhase(
  context: PhaseContext,
  totals: SweepTotals
): Promise<void> {
  let examined = 0;

  while (examined < context.maxRowsScanned) {
    const take = Math.min(ROW_PAGE_SIZE, context.maxRowsScanned - examined);
    const rows = await findUnmarkedPage(context, take);
    if (rows.length === 0) {
      return;
    }

    const absentIds: string[] = [];
    const presentIds: string[] = [];
    const ambiguousIds: string[] = [];

    for (const row of rows) {
      const { outcome, error } = await classifyRow(row, context.bucket);
      examined += 1;
      totals.scanned += 1;
      if (outcome === HeadOutcome.Absent) {
        absentIds.push(row.id);
      } else if (outcome === HeadOutcome.Present) {
        presentIds.push(row.id);
      } else {
        ambiguousIds.push(row.id);
        totals.ambiguous += 1;
        totals.firstAmbiguousError ??= error;
      }
    }

    totals.newlyAbsent += absentIds.length;

    await stampRows({
      ids: absentIds,
      reconcileAbsent: true,
      now: context.now,
    });
    await stampRows({ ids: presentIds, now: context.now });
    await stampRows({ ids: ambiguousIds, now: context.now });
  }

  totals.truncated = true;
}

function buildSummary(totals: SweepTotals, dryRun: boolean): string {
  const action = dryRun
    ? `would delete ${totals.orphansConfirmed} (dry run — no rows removed)`
    : `deleted ${totals.orphansDeleted}`;
  const coverage = totals.truncated
    ? "PARTIAL survey — a per-run cap was reached and candidates remain for the next run"
    : "full survey — no candidates left unexamined";
  return `Scanned ${totals.scanned} attachment row(s) older than ${ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS}s; marked ${totals.newlyAbsent} newly absent, confirmed ${totals.orphansConfirmed} absent on a second run, ${action}; ${totals.recovered} recovered, ${totals.ambiguous} indeterminate and skipped; ${coverage}`;
}

function emptyTotals(): SweepTotals {
  return {
    scanned: 0,
    newlyAbsent: 0,
    orphansConfirmed: 0,
    orphansDeleted: 0,
    recovered: 0,
    ambiguous: 0,
    truncated: false,
  };
}

function toResult(
  totals: SweepTotals,
  params: { summary: string; dryRun: boolean; exitCode: 0 | 1 }
): AttachmentRowReconcileResult {
  return {
    summary: params.summary,
    scanned: totals.scanned,
    newlyAbsent: totals.newlyAbsent,
    orphansConfirmed: totals.orphansConfirmed,
    orphansDeleted: totals.orphansDeleted,
    recovered: totals.recovered,
    ambiguous: totals.ambiguous,
    truncated: totals.truncated,
    dryRun: params.dryRun,
    exitCode: params.exitCode,
  };
}

export const attachmentRowReconcileService = {
  async runRowReconcileSweep(
    options: AttachmentRowReconcileOptions = {}
  ): Promise<AttachmentRowReconcileResult> {
    const bucket = awsKeys().FILE_ATTACHMENTS_BUCKET;
    const dryRun = options.apply !== true;
    const totals = emptyTotals();

    if (!bucket) {
      return toResult(totals, {
        summary:
          "FILE_ATTACHMENTS_BUCKET not configured; row reconcile skipped",
        dryRun,
        exitCode: 0,
      });
    }

    const now = options.now ?? new Date();
    const context: PhaseContext = {
      bucket,
      cutoff: new Date(
        now.getTime() - ATTACHMENT_UPLOAD_SIGNED_URL_EXPIRY_SECONDS * 1000
      ),
      confirmBefore: new Date(
        now.getTime() - MIN_ABSENCE_CONFIRMATION_GAP_SECONDS * 1000
      ),
      now,
      dryRun,
      maxDeletions: clampPositive(options.maxDeletions, MAX_DELETIONS_PER_RUN),
      maxRowsScanned: clampPositive(
        options.maxRowsScanned,
        MAX_ROWS_SCANNED_PER_RUN
      ),
    };

    try {
      await headAttachmentsBucket(bucket);
    } catch (err) {
      const message = getSafeAttachmentStorageErrorMessage(err);
      log.error("[reconcile-attachment-rows] bucket probe failed", {
        error: message,
      });
      return toResult(totals, {
        summary: `Attachment row reconcile aborted: the attachments bucket is not accessible, so no row can be classified: ${message}`,
        dryRun,
        exitCode: 1,
      });
    }

    try {
      await runConfirmPhase(context, totals);
      await runDiscoveryPhase(context, totals);

      if (totals.ambiguous > 0) {
        log.warn(
          "[reconcile-attachment-rows] rows skipped with indeterminate S3 state",
          {
            ambiguous: totals.ambiguous,
            error: totals.firstAmbiguousError,
            scanned: totals.scanned,
          }
        );
      }

      return toResult(totals, {
        summary: buildSummary(totals, dryRun),
        dryRun,
        exitCode: 0,
      });
    } catch (err) {
      const message = getSafeAttachmentStorageErrorMessage(err);
      log.error("[reconcile-attachment-rows] row reconcile sweep failed", {
        error: message,
        scanned: totals.scanned,
        newlyAbsent: totals.newlyAbsent,
        orphansConfirmed: totals.orphansConfirmed,
        orphansDeleted: totals.orphansDeleted,
        ambiguous: totals.ambiguous,
        cutoff: context.cutoff.toISOString(),
      });
      return toResult(totals, {
        summary: `Attachment row reconcile sweep failed after scanning ${totals.scanned} row(s), deleting ${totals.orphansDeleted}: ${message}`,
        dryRun,
        exitCode: 1,
      });
    }
  },
};
