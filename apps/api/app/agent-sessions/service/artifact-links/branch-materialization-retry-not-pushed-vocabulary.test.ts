import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CloudBranchNonMaterializationKind } from "@/app/branches/branch-write-eligibility";
import {
  isRetryableBranchMaterializationCause,
  terminalReasonFromBranchMaterializationCause,
} from "./branch-materialization-retry";
import { BranchMaterializationRetryTerminalReason } from "./branch-materialization-retry-monitor";

describe("branch materialization NotPushed terminal-vocabulary parity (ISS-8284)", () => {
  it("routes NotPushed to the retryable branch the drain tests first", () => {
    expect(
      isRetryableBranchMaterializationCause(
        CloudBranchNonMaterializationKind.NotPushed
      )
    ).toBe(true);
  });

  it("still maps NotPushed to a real terminal reason if that ordering ever changes", () => {
    expect(
      terminalReasonFromBranchMaterializationCause(
        CloudBranchNonMaterializationKind.NotPushed
      )
    ).toBe(BranchMaterializationRetryTerminalReason.NotPushed);
  });
});

describe("branch materialization terminal-reason storage parity (ISS-8284)", () => {
  it("accepts every runtime terminal reason in the migrated CHECK vocabulary", async () => {
    const storable = await migratedReasonLiterals();

    for (const reason of Object.values(
      BranchMaterializationRetryTerminalReason
    )) {
      expect(storable).toContain(reason);
    }
  });
});

const MIGRATION_NAME =
  "20260917153000_iss8284_branch_materialization_retry_reason_not_pushed";
const REASON_CONSTRAINT = "branch_materialization_retries_reason_check";
const REASON_LITERAL_REGEX = /'([^']*)'/g;

async function migratedReasonLiterals(): Promise<string[]> {
  const sql = await readFile(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../../../../packages/database/prisma/migrations",
      MIGRATION_NAME,
      "migration.sql"
    ),
    "utf8"
  );
  const markerIndex = sql.indexOf(`ADD CONSTRAINT "${REASON_CONSTRAINT}"`);
  if (markerIndex < 0) {
    throw new Error(`Missing ${REASON_CONSTRAINT} constraint`);
  }
  const end = sql.indexOf(";", markerIndex);
  return [...sql.slice(markerIndex, end).matchAll(REASON_LITERAL_REGEX)].map(
    ([, literal]) => literal
  );
}
