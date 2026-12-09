import assert from "node:assert/strict";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { AgentComponentFindingsDisposition } from "@repo/api/src/types/agent-component-findings-disposition";
import { CODE_REVIEW_FINDINGS_FOLD_BUDGET } from "@repo/lib/code-review/findings-funnel-ingest";
import { describe, test } from "vitest";
import {
  envelopeWithConfirmedCount,
  findingsRows,
  importWithEnvelope,
  locatorTempDir,
  openDb,
  paddedEnvelope,
  RUN_ID,
  reviewSession,
  twoRunSession,
  WORKER_COMPONENT_KEY,
  writeEnvelope,
  writeRunEnvelope,
} from "./helpers/code-review-findings-locator.js";

function workerRow(
  rows: readonly {
    component_key: string;
    findings_emitted: bigint | number | null;
    findings_invalidated: bigint | number | null;
    findings_disposition: string | null;
  }[]
) {
  const worker = rows.find((row) => row.component_key === WORKER_COMPONENT_KEY);
  if (worker === undefined) {
    throw new Error(
      `the reviewer's invocation row must persist; got ${rows.length} row(s)`
    );
  }
  return worker;
}

describe("ISS-11325 persisted findings disposition", () => {
  test("a run this pass read says the counts are its own, and a pass that withheld nothing says nothing", async () => {
    const dir = await locatorTempDir("iss11325-measured-");
    const db = await openDb(dir);
    try {
      const workers = (
        await importWithEnvelope(
          dir,
          db,
          "session-11325-measured",
          envelopeWithConfirmedCount("auditor", 2),
          [WORKER_COMPONENT_KEY, WORKER_COMPONENT_KEY]
        )
      ).filter((row) => row.component_key === WORKER_COMPONENT_KEY);
      if (workers.length !== 2) {
        throw new Error(
          `both reviewer invocations must persist; got ${workers.length}`
        );
      }
      const placed = workers.filter((row) => row.findings_emitted !== null);
      const unplaced = workers.filter((row) => row.findings_emitted === null);
      assert.equal(placed.length, 1);
      assert.equal(unplaced.length, 1);

      assert.equal(Number(placed[0]?.findings_emitted), 3);
      assert.equal(placed[0]?.findings_disposition, "measured-this-run");
      assert.equal(
        placed[0]?.findings_disposition,
        AgentComponentFindingsDisposition.MeasuredThisRun
      );

      assert.equal(unplaced[0]?.findings_disposition, null);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a funnel carried forward from an earlier run says so rather than reading as current", async () => {
    const dir = await locatorTempDir("iss11325-carried-");
    const db = await openDb(dir);
    const sessionId = "session-11325-carried";
    try {
      const cwd = path.join(dir, "repo");
      await mkdir(cwd, { recursive: true });
      await writeEnvelope(cwd, envelopeWithConfirmedCount("auditor", 2));
      await db.importer.importSession(reviewSession(sessionId, cwd), "claude");
      const seeded = workerRow(await findingsRows(db, sessionId));
      assert.equal(Number(seeded.findings_emitted), 3);
      assert.equal(seeded.findings_disposition, "measured-this-run");

      await rm(path.join(cwd, ".closedloop-ai"), {
        recursive: true,
        force: true,
      });
      await db.importer.importSession(reviewSession(sessionId, cwd), "claude");
      const reimported = workerRow(await findingsRows(db, sessionId));
      assert.equal(Number(reimported.findings_emitted), 3);
      assert.equal(Number(reimported.findings_invalidated), 1);
      assert.equal(reimported.findings_disposition, "carried-forward");
      assert.equal(
        reimported.findings_disposition,
        AgentComponentFindingsDisposition.CarriedForward
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an envelope nothing could read says unreadable, not merely absent", async () => {
    const dir = await locatorTempDir("iss11325-unreadable-");
    const db = await openDb(dir);
    try {
      const worker = workerRow(
        await importWithEnvelope(dir, db, "session-11325-unreadable", null)
      );
      assert.equal(worker.findings_emitted, null);
      assert.equal(worker.findings_invalidated, null);
      assert.equal(worker.findings_disposition, "withheld-unreadable");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an envelope past the byte gate says byte-gated, not unreadable", async () => {
    const dir = await locatorTempDir("iss11325-bytes-");
    const db = await openDb(dir);
    try {
      const worker = workerRow(
        await importWithEnvelope(
          dir,
          db,
          "session-11325-bytes",
          envelopeWithConfirmedCount("auditor", 2, "p".repeat(9 * 1024 * 1024))
        )
      );
      assert.equal(worker.findings_emitted, null);
      assert.equal(worker.findings_disposition, "withheld-byte-gated");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an envelope past the findings-count budget says count-capped, not byte-gated", async () => {
    const dir = await locatorTempDir("iss11325-count-");
    const db = await openDb(dir);
    try {
      const worker = workerRow(
        await importWithEnvelope(
          dir,
          db,
          "session-11325-count",
          paddedEnvelope("auditor", CODE_REVIEW_FINDINGS_FOLD_BUDGET + 1)
        )
      );
      assert.equal(worker.findings_emitted, null);
      assert.equal(worker.findings_disposition, "withheld-count-capped");
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("two different withholding reasons in one pass say so instead of naming one of them", async () => {
    const dir = await locatorTempDir("iss11325-ambiguous-");
    const db = await openDb(dir);
    try {
      const cwd = path.join(dir, "repo");
      await mkdir(cwd, { recursive: true });
      const oversizeRunId = "cr-oversize";
      await writeRunEnvelope(
        cwd,
        oversizeRunId,
        envelopeWithConfirmedCount("auditor", 2, "p".repeat(9 * 1024 * 1024))
      );
      await writeRunEnvelope(
        cwd,
        RUN_ID,
        paddedEnvelope("bha_p0", CODE_REVIEW_FINDINGS_FOLD_BUDGET + 1)
      );
      await db.importer.importSession(
        twoRunSession("session-11325-ambiguous", cwd, [oversizeRunId, RUN_ID]),
        "claude"
      );
      const workers = (
        await findingsRows(db, "session-11325-ambiguous")
      ).filter((row) => row.component_key === WORKER_COMPONENT_KEY);
      assert.equal(workers.length, 2);
      for (const worker of workers) {
        assert.equal(worker.findings_emitted, null);
        assert.equal(worker.findings_disposition, "withheld-ambiguous-reason");
      }
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
