import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CODE_REVIEW_FINDINGS_FOLD_BUDGET } from "@repo/lib/code-review/findings-funnel-ingest";
import { beforeEach, describe, test, vi } from "vitest";
import {
  envelopeNaming,
  envelopeWithConfirmedCount,
  findingsRows,
  importWithEnvelope,
  NOW,
  openDb,
  paddedEnvelope,
  twoRunSession,
  WORKER_COMPONENT_KEY,
  writeRunEnvelope,
} from "./helpers/code-review-findings-locator.js";
import { makeSession } from "./normalized-session-test-utils.js";

const durableErrors = vi.hoisted((): string[] => []);
vi.mock("../src/main/logging/durable-log-sink.js", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  writePersistentLog: (level: string, tag: string, message: string) => {
    if (level === "error") {
      durableErrors.push(`[${tag}] ${message}`);
    }
  },
}));

beforeEach(() => {
  durableErrors.length = 0;
});

describe("ISS-11238 desktop code-review findings attribution", () => {
  test("a run naming a producing component persists its funnel on the row", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11238-stamp-"));
    const db = await openDb(dir);
    try {
      const rows = await importWithEnvelope(
        dir,
        db,
        "session-11238-attributed",
        envelopeNaming("auditor")
      );
      const worker = rows.find(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.ok(worker, "the reviewer's invocation row must persist");
      assert.notEqual(worker.findings_emitted, null);
      assert.notEqual(worker.findings_invalidated, null);
      assert.equal(Number(worker.findings_emitted), 2);
      assert.equal(Number(worker.findings_invalidated), 1);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an absent envelope still persists the candidate, unattributed", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11238-absent-"));
    const db = await openDb(dir);
    try {
      const rows = await importWithEnvelope(
        dir,
        db,
        "session-11238-absent",
        null
      );
      const worker = rows.find(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.ok(worker, "the candidate must persist with no envelope on disk");
      assert.equal(worker.findings_emitted, null);
      assert.equal(worker.findings_invalidated, null);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an unreadable envelope still persists the candidate, unattributed", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11238-corrupt-"));
    const db = await openDb(dir);
    try {
      const rows = await importWithEnvelope(
        dir,
        db,
        "session-11238-corrupt",
        '{"verified": [{"reviewer": "auditor"'
      );
      const worker = rows.find(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.ok(worker, "the candidate must persist past a corrupt envelope");
      assert.equal(worker.findings_emitted, null);
      assert.equal(worker.findings_invalidated, null);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a reviewer this build cannot place persists the candidate, unattributed", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11238-unknown-"));
    const db = await openDb(dir);
    try {
      const rows = await importWithEnvelope(
        dir,
        db,
        "session-11238-unknown",
        envelopeNaming("reviewer_from_a_newer_plugin")
      );
      const worker = rows.find(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.ok(worker, "the candidate must persist for an unknown producer");
      assert.equal(worker.findings_emitted, null);
      assert.equal(worker.findings_invalidated, null);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("two producers of one component take their own funnels, in sequence order", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11238-two-"));
    const db = await openDb(dir);
    try {
      const rows = await importWithEnvelope(
        dir,
        db,
        "session-11238-two-producers",
        envelopeNaming("auditor", "bha_p0"),
        [WORKER_COMPONENT_KEY, WORKER_COMPONENT_KEY]
      );
      const workers = rows.filter(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.equal(workers.length, 2, "both invocations must persist");
      assert.deepEqual(
        workers.map((row) => [
          Number(row.findings_emitted),
          Number(row.findings_invalidated),
        ]),
        [
          [2, 1],
          [3, 1],
        ]
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a surplus producer leaves the one invocation with a single funnel", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11238-surplus-"));
    const db = await openDb(dir);
    try {
      const rows = await importWithEnvelope(
        dir,
        db,
        "session-11238-surplus",
        envelopeNaming("auditor", "bha_p0"),
        [WORKER_COMPONENT_KEY]
      );
      const workers = rows.filter(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.equal(workers.length, 1);
      const worker = workers[0];
      assert.ok(worker);
      assert.equal(Number(worker.findings_emitted), 2);
      assert.equal(Number(worker.findings_invalidated), 1);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a graph-role producer falls back to the default worker key", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11238-graph-"));
    const db = await openDb(dir);
    try {
      const rows = await importWithEnvelope(
        dir,
        db,
        "session-11238-graph-role",
        envelopeNaming("bhb"),
        [WORKER_COMPONENT_KEY]
      );
      const worker = rows.find(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.ok(worker);
      assert.equal(Number(worker.findings_emitted), 2);
      assert.equal(Number(worker.findings_invalidated), 1);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a run past the first read batch is still read", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11238-batched-"));
    const db = await openDb(dir);
    try {
      const cwd = path.join(dir, "repo");
      const runIds = Array.from(
        { length: 12 },
        (_unused, index) => `cr-${String(index + 1).padStart(3, "0")}`
      );
      const lastRunId = runIds.at(-1);
      assert.ok(lastRunId);
      for (const runId of runIds) {
        await mkdir(path.join(cwd, ".closedloop-ai", "code-review", runId), {
          recursive: true,
        });
      }
      await writeFile(
        path.join(
          cwd,
          ".closedloop-ai",
          "code-review",
          lastRunId,
          "review_result.json"
        ),
        envelopeNaming("auditor"),
        "utf8"
      );
      const session = makeSession({
        sessionId: "session-11238-batched",
        cwd,
        startedAt: NOW,
        endedAt: "2026-09-26T12:30:00.000Z",
        toolUses: runIds.map((runId) => ({
          id: `toolu_${runId}`,
          providerToolUseId: `toolu_${runId}`,
          name: "Read",
          kind: "builtin" as const,
          timestamp: NOW,
          input: {
            file_path: path.join(
              cwd,
              ".closedloop-ai",
              "code-review",
              runId,
              "review_result.json"
            ),
          },
        })),
        subagents: [
          {
            id: "sub-reviewer-1",
            name: WORKER_COMPONENT_KEY,
            type: WORKER_COMPONENT_KEY,
            normalizedName: WORKER_COMPONENT_KEY,
            rawName: WORKER_COMPONENT_KEY,
            startedAt: NOW,
          },
        ],
      });
      await db.importer.importSession(session, "claude");
      const worker = (await findingsRows(db, "session-11238-batched")).find(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.ok(worker);
      assert.equal(Number(worker.findings_emitted), 2);
      assert.equal(Number(worker.findings_invalidated), 1);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
  test("a re-import whose earlier envelope is gone keeps that row's carried funnel and re-places the readable one", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11238-reimport-"));
    const db = await openDb(dir);
    const cwd = path.join(dir, "repo");
    const sessionId = "session-11238-reimport";
    const firstRunId = "cr-a100";
    const secondRunId = "cr-b200";
    try {
      await mkdir(cwd, { recursive: true });
      await writeRunEnvelope(
        cwd,
        firstRunId,
        envelopeWithConfirmedCount("auditor", 2)
      );
      await writeRunEnvelope(
        cwd,
        secondRunId,
        envelopeWithConfirmedCount("bha_p0", 4)
      );
      const session = twoRunSession(sessionId, cwd, [firstRunId, secondRunId]);
      await db.importer.importSession(session, "claude");
      const seeded = (await findingsRows(db, sessionId)).filter(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.deepEqual(
        seeded.map((row) => [
          Number(row.findings_emitted),
          Number(row.findings_invalidated),
        ]),
        [
          [3, 1],
          [5, 1],
        ],
        "the first import must seat two DIFFERENT funnels, or this case proves nothing"
      );

      await rm(path.join(cwd, ".closedloop-ai", "code-review", firstRunId), {
        recursive: true,
        force: true,
      });
      await db.importer.importSession(session, "claude");
      const reimported = (await findingsRows(db, sessionId)).filter(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.deepEqual(
        reimported.map((row) => [
          Number(row.findings_emitted),
          Number(row.findings_invalidated),
        ]),
        [
          [3, 1],
          [5, 1],
        ]
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an envelope past the findings-count budget persists the candidate unattributed rather than folding a prefix", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11310-countcap-"));
    const logged: string[] = [];
    const db = await openDb(dir, (message) => logged.push(message));
    try {
      const rows = await importWithEnvelope(
        dir,
        db,
        "session-11310-count-capped",
        JSON.stringify({
          review_id: "review-11310",
          verified: [
            { reviewer: "auditor", verifier_verdict: "CONFIRMED" },
            { reviewer: "auditor", verifier_verdict: "CONFIRMED" },
          ],
          rejected: [{ reviewer: "auditor", verifier_verdict: "REJECTED" }],
          pending_verification: Array.from(
            { length: CODE_REVIEW_FINDINGS_FOLD_BUDGET },
            () => 0
          ),
        })
      );
      const worker = rows.find(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.ok(
        worker,
        "the candidate must persist past a count-capped envelope"
      );
      assert.equal(worker.findings_emitted, null);
      assert.equal(worker.findings_invalidated, null);
      const disclosure = durableErrors.filter((message) =>
        message.includes(`${CODE_REVIEW_FINDINGS_FOLD_BUDGET}-finding`)
      );
      assert.equal(disclosure.length, 2, durableErrors.join("\n"));
      assert.ok(
        (disclosure[0] ?? "").includes(
          `the ${CODE_REVIEW_FINDINGS_FOLD_BUDGET}-finding fold budget withheld 1 code-review run envelope(s) carrying ${CODE_REVIEW_FINDINGS_FOLD_BUDGET + 3} finding(s) in total`
        ),
        disclosure[0]
      );
      assert.ok(
        (disclosure[0] ?? "").includes("absent, not zero and not truncated"),
        disclosure[0]
      );
      assert.ok(
        (disclosure[1] ?? "").includes(
          `1 of those envelope(s) exceed the ${CODE_REVIEW_FINDINGS_FOLD_BUDGET}-finding budget on their own rather than having run it out`
        ),
        disclosure.join("\n")
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("a run starved by an earlier one discloses the envelope that spent the budget", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11310-starved-"));
    const logged: string[] = [];
    const db = await openDb(dir, (message) => logged.push(message));
    const cwd = path.join(dir, "repo");
    const spenderRunId = "cr-a100";
    const starvedRunId = "cr-b200";
    const spenderEntries = Math.floor(CODE_REVIEW_FINDINGS_FOLD_BUDGET * 0.9);
    const starvedEntries =
      CODE_REVIEW_FINDINGS_FOLD_BUDGET - spenderEntries + 1;
    try {
      await mkdir(cwd, { recursive: true });
      await writeRunEnvelope(
        cwd,
        spenderRunId,
        paddedEnvelope("auditor", spenderEntries)
      );
      await writeRunEnvelope(
        cwd,
        starvedRunId,
        paddedEnvelope("bha_p0", starvedEntries)
      );
      await db.importer.importSession(
        twoRunSession("session-11310-starved", cwd, [
          spenderRunId,
          starvedRunId,
        ]),
        "claude"
      );
      const budgetLines = durableErrors.filter((message) =>
        message.includes(`${CODE_REVIEW_FINDINGS_FOLD_BUDGET}-finding`)
      );
      assert.equal(budgetLines.length, 2, durableErrors.join("\n"));
      const victimLine = budgetLines[0] ?? "";
      assert.ok(
        victimLine.includes(
          `withheld 1 code-review run envelope(s) carrying ${starvedEntries} finding(s) in total`
        ),
        victimLine
      );
      assert.ok(victimLine.includes(starvedRunId), victimLine);
      assert.ok(!victimLine.includes(spenderRunId), victimLine);
      assert.ok(
        !budgetLines.some((message) =>
          message.includes("on their own rather than having run it out")
        ),
        budgetLines.join("\n")
      );
      const spenderLine = budgetLines[1] ?? "";
      assert.ok(
        spenderLine.includes(
          `1 of those envelope(s) fit the ${CODE_REVIEW_FINDINGS_FOLD_BUDGET}-finding budget on their own and were withheld because it was already spent by`
        ),
        spenderLine
      );
      assert.ok(spenderLine.includes(spenderRunId), spenderLine);
      assert.ok(spenderLine.includes(`(${spenderEntries})`), spenderLine);
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an envelope inside the findings-count budget still attributes its funnel", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11310-undercap-"));
    const logged: string[] = [];
    const db = await openDb(dir, (message) => logged.push(message));
    try {
      const rows = await importWithEnvelope(
        dir,
        db,
        "session-11310-under-cap",
        JSON.stringify({
          review_id: "review-11310-under",
          verified: [
            { reviewer: "auditor", verifier_verdict: "CONFIRMED" },
            { reviewer: "auditor", verifier_verdict: "CONFIRMED" },
          ],
          rejected: [{ reviewer: "auditor", verifier_verdict: "REJECTED" }],
          pending_verification: Array.from(
            { length: CODE_REVIEW_FINDINGS_FOLD_BUDGET - 3 },
            () => 0
          ),
        })
      );
      const worker = rows.find(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.ok(worker, "the candidate must persist");
      assert.equal(Number(worker.findings_emitted), 3);
      assert.equal(Number(worker.findings_invalidated), 1);
      assert.deepEqual(
        [...logged, ...durableErrors].filter((message) =>
          message.includes(`${CODE_REVIEW_FINDINGS_FOLD_BUDGET}-finding`)
        ),
        []
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  test("an envelope past the size gate persists the candidate unattributed rather than parsing it", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss11238-oversize-"));
    const logged: string[] = [];
    const db = await openDb(dir, (message) => logged.push(message));
    try {
      const rows = await importWithEnvelope(
        dir,
        db,
        "session-11238-oversize",
        envelopeWithConfirmedCount("auditor", 2, "p".repeat(9 * 1024 * 1024))
      );
      const worker = rows.find(
        (row) => row.component_key === WORKER_COMPONENT_KEY
      );
      assert.ok(worker, "the candidate must persist past an oversize envelope");
      assert.equal(worker.findings_emitted, null);
      assert.equal(worker.findings_invalidated, null);
      const byteDisclosure = logged.filter((message) =>
        message.includes("bytes and were not parsed")
      );
      assert.equal(byteDisclosure.length, 1, logged.join("\n"));
      assert.ok(
        (byteDisclosure[0] ?? "").includes(
          "absent, not zero and not truncated"
        ),
        byteDisclosure[0]
      );
      assert.deepEqual(
        [...logged, ...durableErrors].filter((message) =>
          message.includes(`${CODE_REVIEW_FINDINGS_FOLD_BUDGET}-finding`)
        ),
        []
      );
    } finally {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
