import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, it, test } from "vitest";
import { AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY } from "../src/main/agent-sync/agent-component-invocation-sync-constants.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  SyncLaneId,
  SyncLaneRemainderBasis,
  SyncLaneStallKind,
} from "../src/shared/sync-burndown-contract.js";
import { seedOwedTemplateSession } from "./support/sync-burndown-fixtures.js";
import {
  buildHarness,
  emptySample,
  type Harness,
  messages,
} from "./sync-burndown-reporter-harness.js";

const COMPUTE_TARGET_ID = "ct-1";
const SESSION_SOURCE_KEY = "agent_sessions:ct-1";
const COMPONENT_SOURCE_KEY = "agent_components:v3:ct-1";
const SAMPLE_NOW = "2026-08-06T12:00:00.000Z";
const GATE_SHUT_RE = /LANE GATE SHUT/;

function unpairedBurndownQuery() {
  return {
    sessionSourceKey: SESSION_SOURCE_KEY,
    invocationSourceKey: null,
    invocationTemplateSourceKey: AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    componentSourceKey: COMPONENT_SOURCE_KEY,
    transcriptComputeTargetId: COMPUTE_TARGET_ID,
    identity: null,
    nowIso: SAMPLE_NOW,
  };
}

test("ISS-8768: an unpaired machine reports the template backlog it owes, not zero", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss8768-unpaired-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => SAMPLE_NOW,
    });
    try {
      const owedSessions = 7;
      for (let index = 0; index < owedSessions; index += 1) {
        await seedOwedTemplateSession(db, `tmpl-${index}`);
      }

      const readSyncBurndown = db.syncSource.readSyncBurndown;
      assert.ok(readSyncBurndown, "the sync source exposes the burn-down read");
      const sample = await readSyncBurndown(unpairedBurndownQuery());

      assert.equal(
        sample.invocationOutbox.pendingTemplateSessions,
        owedSessions,
        `an unpaired machine owes its WHOLE template backlog (${owedSessions}), and reporting 0 is what hid three weeks of undelivered work`
      );
      assert.equal(
        sample.invocationOutbox.pending,
        0,
        "no rows exist under a delivery key that was never negotiated"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-8768: a paired-but-OFFLINE machine does not report an inflated backlog", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss8768-offline-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => SAMPLE_NOW,
    });
    try {
      for (let index = 0; index < 7; index += 1) {
        await seedOwedTemplateSession(db, `tmpl-${index}`);
      }
      await db.run(
        `INSERT INTO agent_component_invocation_sync_cursors
           (source_key, external_session_id, external_generation_id,
            source_sequence, updated_at)
         VALUES (?, ?, ?, 1, ?)`,
        `${AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY}:ct-1`,
        "tmpl-0",
        "tmpl-0-gen",
        "2026-08-01T00:00:00.000Z"
      );

      const readSyncBurndown = db.syncSource.readSyncBurndown;
      assert.ok(readSyncBurndown, "the sync source exposes the burn-down read");
      const sample = await readSyncBurndown(unpairedBurndownQuery());

      assert.equal(
        sample.invocationOutbox.pendingTemplateSessions,
        0,
        "an offline machine's backlog is not computable without its target, and a guess would page on a blip"
      );
      assert.equal(
        sample.invocationOutbox.remainderBasis,
        SyncLaneRemainderBasis.Unqueried,
        "nothing was read on this branch, so its zeros are placeholders and must not be republished as a measurement"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-8768 (davetho review): a never-paired identity's backlog is not suppressed by a DIFFERENT identity's promoted cursor", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss8768-cross-account-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => SAMPLE_NOW,
    });
    try {
      const owedSessions = 7;
      for (let index = 0; index < owedSessions; index += 1) {
        await seedOwedTemplateSession(db, `tmpl-${index}`);
      }
      await db.run(
        `INSERT INTO agent_component_invocation_sync_cursors
           (source_key, external_session_id, external_generation_id,
            source_sequence, updated_at)
         VALUES (?, ?, ?, 1, ?)`,
        `${AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY}:ct-A`,
        "tmpl-0",
        "tmpl-0-gen",
        "2026-08-01T00:00:00.000Z"
      );

      const readSyncBurndown = db.syncSource.readSyncBurndown;
      assert.ok(readSyncBurndown, "the sync source exposes the burn-down read");
      const sample = await readSyncBurndown({
        ...unpairedBurndownQuery(),
        sessionSourceKey: null,
      });

      assert.equal(
        sample.invocationOutbox.pendingTemplateSessions,
        owedSessions,
        "account A's cursor must not read as proof that account B has paired — B still owes its whole backlog"
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-10082: the store labels every short-circuited lane read as unqueried", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss10082-unqueried-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => SAMPLE_NOW,
    });
    try {
      const readSyncBurndown = db.syncSource.readSyncBurndown;
      assert.ok(readSyncBurndown, "the sync source exposes the burn-down read");
      const sample = await readSyncBurndown({
        ...unpairedBurndownQuery(),
        sessionSourceKey: null,
        componentSourceKey: null,
      });

      assert.equal(
        sample.sessionOutbox.remainderBasis,
        SyncLaneRemainderBasis.Unqueried,
        "`readSessionOutbox` and `readSessionParked` are both skipped on a null key, so the fold's zeros are placeholders"
      );
      assert.equal(
        sample.componentInventory.remainderBasis,
        SyncLaneRemainderBasis.Unqueried,
        "`readComponentInventoryCounts` returns before touching the cursor row"
      );
      assert.equal(
        sample.transcript.unmeasuredRows,
        0,
        "the unscoped lanes still read, so a blanket `unqueried` would be wrong"
      );

      const scoped = await readSyncBurndown(unpairedBurndownQuery());
      assert.equal(
        scoped.sessionOutbox.remainderBasis,
        SyncLaneRemainderBasis.Counted,
        "with a key the session reads DO run, so labelling them unqueried would strand a measurable lane at remaining_unknown forever"
      );
      assert.equal(
        scoped.componentInventory.remainderBasis,
        SyncLaneRemainderBasis.Counted
      );
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

describe("SyncBurndownReporter — gate-shut backlog (ISS-8768)", () => {
  function gatedSessionSample() {
    const sample = emptySample();
    sample.sessionOutbox = {
      pending: 985,
      readyPending: 985,
      deadLettered: 0,
      withheld: 0,
      oldestPendingSinceIso: "2026-08-10T18:36:27.817Z",
      unmeasuredRows: 0,
      parkedPending: 0,
      remainderBasis: SyncLaneRemainderBasis.Counted,
    };
    return sample;
  }

  const sessionStalls = (harness: Harness) =>
    harness.stalls.filter((stall) => stall.lane === SyncLaneId.SessionMetadata);

  it("raises a monitored stall for a consented lane whose gate is shut", async () => {
    const harness = buildHarness({
      sample: gatedSessionSample(),
      running: false,
      consented: true,
    });
    harness.reporter.start();

    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    const stalls = sessionStalls(harness);
    assert.equal(
      stalls.length,
      1,
      "a consented machine that is not delivering must reach the monitored sink, once per episode"
    );
    assert.equal(
      stalls[0]?.kind,
      SyncLaneStallKind.GateShutWithBacklog,
      "the operator acts on a shut gate differently from a lane that is running and stuck"
    );
    assert.equal(
      stalls[0]?.itemsRemaining,
      985,
      "the alert must carry the real backlog, not a fabricated zero"
    );
    assert.match(messages(harness.lines), GATE_SHUT_RE);
  });

  it("stays silent when the machine is not consented to deliver", async () => {
    const harness = buildHarness({
      sample: gatedSessionSample(),
      running: false,
      consented: false,
    });
    harness.reporter.start();

    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    assert.equal(
      sessionStalls(harness).length,
      0,
      "a shut gate is the CORRECT state for a machine whose user turned delivery off; alerting on it would be noise on every deliberately-local install"
    );
    assert.doesNotMatch(messages(harness.lines), GATE_SHUT_RE);
  });

  it("does not page a metadata-tier machine for its deliberately-local transcripts", async () => {
    const sample = gatedSessionSample();
    sample.transcript.inFlightFiles = 12;
    const harness = buildHarness({
      sample,
      running: false,
      consentedLanes: (lane) => lane !== SyncLaneId.TranscriptArchive,
    });
    harness.reporter.start();

    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    assert.equal(
      harness.stalls.filter(
        (stall) => stall.lane === SyncLaneId.TranscriptArchive
      ).length,
      0,
      "a transcript backlog on a machine that never consented to ship transcripts is the chosen configuration, not a defect"
    );
    assert.equal(
      sessionStalls(harness).length,
      1,
      "and the session lane, which the SAME machine did consent to, still reports"
    );
  });

  it("re-arms once the gate opens, so a recurrence is reported again", async () => {
    const harness = buildHarness({
      sample: gatedSessionSample(),
      running: false,
      consented: true,
    });
    harness.reporter.start();
    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    assert.equal(sessionStalls(harness).length, 1);

    harness.setRunning(true);
    await harness.reporter.sampleOnce();
    harness.setRunning(false);
    for (let pass = 0; pass < 4; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    assert.equal(
      sessionStalls(harness).length,
      2,
      "a gate that shuts again after a genuine recovery is a new episode, not a suppressed one"
    );
  });

  function gatedComponentSample(rowsRemaining: number | null) {
    const sample = emptySample();
    sample.componentInventory = {
      rowsRemaining,
      deadLetteredCount: 0,
      remainderBasis:
        rowsRemaining === null
          ? SyncLaneRemainderBasis.Unqueried
          : SyncLaneRemainderBasis.Counted,
    };
    return sample;
  }

  const componentStalls = (harness: Harness) =>
    harness.stalls.filter(
      (stall) => stall.lane === SyncLaneId.ComponentInventory
    );

  it("does not re-page an unbroken gate-shut outage when one sample's backlog is merely unmeasurable", async () => {
    const harness = buildHarness({
      sample: gatedComponentSample(412),
      running: false,
      consented: true,
    });
    harness.reporter.start();

    for (let pass = 0; pass < 3; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    assert.equal(
      componentStalls(harness).length,
      1,
      "the first episode crosses the threshold and reports"
    );

    harness.setSample(gatedComponentSample(null));
    await harness.reporter.sampleOnce();

    harness.setSample(gatedComponentSample(412));
    for (let pass = 0; pass < 3; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    assert.equal(
      componentStalls(harness).length,
      1,
      "an unmeasurable sample must not re-arm the episode latch for a gate that was never actually reopened"
    );
  });

  it("throttles the recurring gate-shut WARN log to hourly after the first occurrence", async () => {
    const harness = buildHarness({
      sample: gatedSessionSample(),
      running: false,
      consented: true,
      intervalMs: 20 * 60 * 1000,
    });
    harness.reporter.start();

    for (let pass = 0; pass < 10; pass += 1) {
      await harness.reporter.sampleOnce();
    }
    harness.reporter.stop();

    const gateShutLogLines = harness.lines.filter((line) =>
      GATE_SHUT_RE.test(line.message)
    );
    assert.equal(
      gateShutLogLines.length,
      3,
      "sample 3 (first occurrence) plus hourly re-prints at samples 6 and 9 — never every sample"
    );
    assert.equal(
      sessionStalls(harness).length,
      1,
      "the monitored alert must still dedupe per episode; only the local log line's cadence changes"
    );
  });
});

test("ISS-10082: a never-promoted install's REAL backlog still raises the gate-shut alert", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss10082-never-promoted-"));
  try {
    const db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "metered_api",
      now: () => SAMPLE_NOW,
    });
    try {
      const owedSessions = 7;
      for (let index = 0; index < owedSessions; index += 1) {
        await seedOwedTemplateSession(db, `tmpl-${index}`);
      }
      const readSyncBurndown = db.syncSource.readSyncBurndown;
      assert.ok(readSyncBurndown, "the sync source exposes the burn-down read");
      const sample = await readSyncBurndown(unpairedBurndownQuery());

      assert.equal(
        sample.invocationOutbox.remainderBasis,
        SyncLaneRemainderBasis.Counted,
        "the never-promoted branch runs a real probe, so its remainder is measured — this is the fact that distinguishes it from the offline branch, which shares its null key"
      );

      const harness = buildHarness({
        sample,
        running: false,
        consented: true,
      });
      harness.setSourceKeys({ invocation: null });
      harness.reporter.start();
      for (let pass = 0; pass < 4; pass += 1) {
        await harness.reporter.sampleOnce();
      }
      harness.reporter.stop();

      const invocationStalls = harness.stalls.filter(
        (stall) => stall.lane === SyncLaneId.InvocationParts
      );
      assert.equal(
        invocationStalls.length,
        1,
        "a consented, never-promoted, gated-off machine owing 7 sessions must still page — this is the 3,031-row silent backlog ISS-8768 was built after"
      );
      assert.equal(
        invocationStalls[0]?.kind,
        SyncLaneStallKind.GateShutWithBacklog
      );
      assert.equal(
        invocationStalls[0]?.itemsRemaining,
        owedSessions,
        "the alert carries the measured backlog; nulling it here is what silently retires the alert"
      );
      assert.match(messages(harness.lines), GATE_SHUT_RE);
    } finally {
      await db.close();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
