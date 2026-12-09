import { fileURLToPath } from "node:url";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { withDb } from "@repo/database";
import { BLOCKED_STATUS } from "../app/documents/blocked-dependent-resolution";
import {
  blockedDependentUnblockService,
  type ReconcileOutcome,
} from "../app/documents/blocked-dependent-unblock-service";
import { type ScriptOutput, scriptOutput } from "./script-progress-output";

export async function organizationsWithBlockedArtifacts(): Promise<string[]> {
  const rows = await withDb((db) =>
    db.artifact.findMany({
      where: { type: ArtifactType.Document, status: BLOCKED_STATUS },
      select: { organizationId: true },
      distinct: ["organizationId"],
      orderBy: { organizationId: "asc" },
    })
  );
  return rows.map((row) => row.organizationId);
}

export async function runReconciliation(params: {
  organizationIds: readonly string[];
  apply: boolean;
  output: ScriptOutput;
}): Promise<ReconcileOutcome[]> {
  const rows: ReconcileOutcome[] = [];
  for (const organizationId of params.organizationIds) {
    const outcome = params.apply
      ? await blockedDependentUnblockService.reconcileStaleBlockedArtifacts({
          organizationId,
        })
      : await blockedDependentUnblockService.previewStaleBlockedArtifacts({
          organizationId,
        });
    rows.push(outcome);

    const moved = movedIds(outcome, params.apply);
    await params.output.log(
      `${organizationId}: scanned ${outcome.scanned} BLOCKED, ${verb(
        params.apply
      )} ${moved.length}${moved.length > 0 ? ` — ${moved.join(", ")}` : ""}`
    );
    if (
      params.apply &&
      outcome.unblockedIds.length !== outcome.resolvedIds.length
    ) {
      await params.output.warn(
        `${organizationId}: ${outcome.resolvedIds.length - outcome.unblockedIds.length} resolved row(s) were NOT written — a concurrent write moved them out of BLOCKED first. Re-run to reconcile.`
      );
    }
  }

  const totalScanned = rows.reduce((sum, row) => sum + row.scanned, 0);
  const totalMoved = rows.reduce(
    (sum, row) => sum + movedIds(row, params.apply).length,
    0
  );
  await params.output.log(
    `TOTAL: ${rows.length} org(s), scanned ${totalScanned}, ${verb(
      params.apply
    )} ${totalMoved}`
  );
  return rows;
}

async function main(): Promise<void> {
  const apply = process.env.APPLY === "1";
  const orgId = process.env.ORG_ID;
  const organizationIds = orgId
    ? [orgId]
    : await organizationsWithBlockedArtifacts();

  if (!apply) {
    await scriptOutput.log(
      "PREVIEW MODE — nothing will be written. Re-run with APPLY=1 to apply."
    );
  }
  await runReconciliation({ organizationIds, apply, output: scriptOutput });
}

function movedIds(outcome: ReconcileOutcome, apply: boolean): string[] {
  return apply ? outcome.unblockedIds : outcome.resolvedIds;
}

function verb(apply: boolean): string {
  return apply ? "unblocked" : "would unblock";
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    scriptOutput.error(error);
    process.exitCode = 1;
  });
}
