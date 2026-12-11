import assert from "node:assert/strict";
import { test } from "vitest";
import {
  type AnalysisEtaFold,
  createAnalysisEta,
  DEFAULT_ANALYSIS_ETA_POLICY,
} from "../src/main/transcript-sync/transcript-analysis-eta.js";
import { TranscriptInventoryCompleteness } from "../src/main/transcript-sync/transcript-byte-inventory-types.js";
import { ByteProgressKind } from "../src/main/transcript-sync/transcript-byte-progress.js";
import { IMPORT_NO_MOVEMENT_GIVE_UP_MS } from "../src/shared/historical-import-bounds.js";
import {
  AnalysisEtaKind,
  AnalysisEtaUnavailableReason,
  AnalysisParserActivity,
} from "../src/shared/transcript-analysis-eta-contract.js";
import {
  BOUND_REVISION,
  BROKEN_CLOCK_MODES,
  drive,
  expectMeasured,
  inventory,
  LARGE_TOTAL,
  MODEST_TOTAL,
  reasonOf,
  reportFailed,
  reportPaused,
  reportRunning,
  testClock,
  WARM_BYTES,
  WARM_MS,
  WARM_RATE,
  warmToMeasured,
} from "./transcript-analysis-eta-fixtures.js";

test("a fold whose parse lane measured only some of the corpus starts calculating", () => {
  const fold = createAnalysisEta(
    inventory({ parseCompleteness: TranscriptInventoryCompleteness.Partial })
  );

  assert.equal(fold.current().kind, AnalysisEtaKind.Calculating);
});

test("a fold whose parse lane measured nothing at all starts indeterminate", () => {
  const fold = createAnalysisEta(
    inventory({
      parseCompleteness: TranscriptInventoryCompleteness.Unavailable,
    })
  );
  assert.equal(fold.current().kind, AnalysisEtaKind.Unavailable);
  assert.equal(
    reasonOf(fold.current()),
    AnalysisEtaUnavailableReason.ProgressIndeterminate
  );
});

test("a short parse lane holding zero eligible bytes starts indeterminate, not complete", () => {
  const fold = createAnalysisEta(
    inventory({
      eligibleParseBytes: 0,
      parseCompleteness: TranscriptInventoryCompleteness.Partial,
    })
  );

  assert.equal(fold.current().kind, AnalysisEtaKind.Unavailable);
  assert.equal(
    reasonOf(fold.current()),
    AnalysisEtaUnavailableReason.ProgressIndeterminate
  );
});

test("a short parse lane reconciles with the inventory and reaches a measured estimate", () => {
  const clock = testClock();
  const fold = createAnalysisEta(
    inventory({ parseCompleteness: TranscriptInventoryCompleteness.Partial }),
    { clock: clock.clock }
  );

  const { state } = drive(fold, clock, {
    sampleCount: 7,
    totalBytes: MODEST_TOTAL,
  });

  assert.equal(state.kind, AnalysisEtaKind.Measured);
  assert.equal(expectMeasured(state).throughputBytesPerMs, WARM_RATE);
});

test("a complete inventory with nothing to parse starts complete", () => {
  const fold = createAnalysisEta(inventory({ eligibleParseBytes: 0 }));
  assert.equal(fold.current().kind, AnalysisEtaKind.Complete);
});

test("an ordinary fold starts calculating, never measured with a zero", () => {
  const state = createAnalysisEta(inventory()).current();
  assert.equal(state.kind, AnalysisEtaKind.Calculating);
  assert.equal("remainingMs" in state, false);
});

test("the first running report is calculating and carries no remaining time", () => {
  const clock = testClock();
  const fold = createAnalysisEta(inventory(), { clock: clock.clock });
  const state = reportRunning(fold, 0);
  assert.equal(state.kind, AnalysisEtaKind.Calculating);
  assert.equal("remainingMs" in state, false);
});

test("the sample floor alone does not open the gate", () => {
  const clock = testClock();
  const fold = createAnalysisEta(inventory(), { clock: clock.clock });
  const { state } = drive(fold, clock, {
    msPerReport: 1,
    sampleCount: 7,
    totalBytes: MODEST_TOTAL,
  });
  assert.equal(state.kind, AnalysisEtaKind.Calculating);
});

test("the span floor alone does not open the gate", () => {
  const clock = testClock();
  const fold = createAnalysisEta(inventory(), { clock: clock.clock });
  const { state } = drive(fold, clock, {
    msPerReport: 1000,
    sampleCount: 5,
    totalBytes: MODEST_TOTAL,
  });
  assert.equal(state.kind, AnalysisEtaKind.Calculating);
});

test("count and time alone cannot publish a thirty-year estimate", () => {
  const clock = testClock();
  const total = 2_400_000_000;
  const fold = createAnalysisEta(inventory({ eligibleParseBytes: total }), {
    clock: clock.clock,
  });
  const { state } = drive(fold, clock, {
    bytesPerReport: 1,
    msPerReport: 400,
    sampleCount: 7,
    totalBytes: total,
  });
  assert.equal(state.kind, AnalysisEtaKind.Calculating);
});

test("the byte-volume floor is REACHABLE at file-sized deltas", () => {
  const clock = testClock();
  const total = 2_400_000_000;
  const fold = createAnalysisEta(inventory({ eligibleParseBytes: total }), {
    clock: clock.clock,
  });
  const { state } = drive(fold, clock, {
    bytesPerReport: 65_536,
    msPerReport: 200,
    sampleCount: 17,
    totalBytes: total,
  });
  assert.equal(state.kind, AnalysisEtaKind.Measured);
});

test("the byte-volume floor is clamped so a small corpus is representable", () => {
  const clock = testClock();
  const total = 700_000;
  const fold = createAnalysisEta(inventory({ eligibleParseBytes: total }), {
    clock: clock.clock,
  });
  const { state } = drive(fold, clock, {
    bytesPerReport: 50_000,
    sampleCount: 7,
    totalBytes: total,
  });
  assert.equal(state.kind, AnalysisEtaKind.Measured);
});

test("the retained floor of five needs SEVEN accepted samples, not five", () => {
  const clock = testClock();
  const fold = createAnalysisEta(inventory(), { clock: clock.clock });
  const six = drive(fold, clock, { sampleCount: 6, totalBytes: MODEST_TOTAL });
  assert.equal(six.state.kind, AnalysisEtaKind.Calculating);

  clock.advance(WARM_MS);
  const seventh = reportRunning(fold, six.processedBytes + WARM_BYTES);
  assert.equal(seventh.kind, AnalysisEtaKind.Measured);
  assert.equal(expectMeasured(seventh).retainedSampleCount, 5);
});

test("retainedSampleCount reports the trimmed set, not everything accepted", () => {
  const clock = testClock();
  const fold = createAnalysisEta(inventory(), { clock: clock.clock });
  const { state } = drive(fold, clock, {
    sampleCount: 9,
    totalBytes: MODEST_TOTAL,
  });
  assert.equal(expectMeasured(state).retainedSampleCount, 7);
});

test("a single fast outlier barely moves the published estimate", () => {
  const clock = testClock();
  const fold = createAnalysisEta(
    inventory({ eligibleParseBytes: LARGE_TOTAL }),
    { clock: clock.clock }
  );
  const warm = drive(fold, clock, { sampleCount: 7, totalBytes: LARGE_TOTAL });
  const before = expectMeasured(warm.state);

  clock.advance(WARM_MS);
  const burst = reportRunning(
    fold,
    warm.processedBytes + WARM_BYTES * 50,
    LARGE_TOTAL
  );
  const after = expectMeasured(burst);
  assert.equal(after.throughputBytesPerMs, before.throughputBytesPerMs);
  assert.equal(after.remainingBytes, before.remainingBytes - WARM_BYTES * 50);
});

test("a remaining time equals its own inputs exactly", () => {
  const { fold } = warmToMeasured();
  const state = expectMeasured(fold.current());
  assert.equal(state.throughputBytesPerMs, WARM_RATE);
  assert.equal(state.remainingBytes, MODEST_TOTAL - 7 * WARM_BYTES);
  assert.equal(state.rawRemainingMs, state.remainingBytes / WARM_RATE);
  assert.equal(state.remainingMs, state.rawRemainingMs);
  assert.equal(Number.isFinite(state.remainingMs), true);
});

test("a slower lane over the same corpus yields a proportionally longer estimate", () => {
  const fast = warmToMeasured();
  const fastState = expectMeasured(fast.fold.current());

  const clock = testClock();
  const slow = createAnalysisEta(inventory(), { clock: clock.clock });
  drive(slow, clock, {
    msPerReport: WARM_MS * 2,
    sampleCount: 7,
    totalBytes: MODEST_TOTAL,
  });
  const slowState = expectMeasured(slow.current());

  assert.equal(slowState.remainingBytes, fastState.remainingBytes);
  assert.equal(slowState.throughputBytesPerMs, WARM_RATE / 2);
  assert.equal(slowState.remainingMs, fastState.remainingMs * 2);
});

test("a paused lane reports paused and carries no remaining time", () => {
  const { fold, processedBytes } = warmToMeasured();
  const state = reportPaused(fold, processedBytes);
  assert.equal(state.kind, AnalysisEtaKind.Unavailable);
  assert.equal(reasonOf(state), AnalysisEtaUnavailableReason.Paused);
  assert.equal("remainingMs" in state, false);
});

test("a failed lane reports failed and carries no remaining time", () => {
  const { fold, processedBytes } = warmToMeasured();
  const state = reportFailed(fold, processedBytes);
  assert.equal(reasonOf(state), AnalysisEtaUnavailableReason.Failed);
  assert.equal("remainingMs" in state, false);
});

test("a failed lane at full byte progress is failed, never complete", () => {
  const { fold } = warmToMeasured();
  const state = reportFailed(fold, MODEST_TOTAL);
  assert.equal(reasonOf(state), AnalysisEtaUnavailableReason.Failed);
});

test("a paused lane at full byte progress is paused, never complete", () => {
  const { fold } = warmToMeasured();
  const state = reportPaused(fold, MODEST_TOTAL);
  assert.equal(reasonOf(state), AnalysisEtaUnavailableReason.Paused);
});

test("a failed report with an empty parse lane still reports failed", () => {
  const { fold } = warmToMeasured();
  const state = fold.report({
    activity: AnalysisParserActivity.Failed,
    parse: { kind: ByteProgressKind.Empty },
    revision: BOUND_REVISION,
  });
  assert.equal(reasonOf(state), AnalysisEtaUnavailableReason.Failed);
});

test("every non-sampling exit breaks the interval chain", () => {
  const exits: { name: string; drive: (fold: AnalysisEtaFold) => void }[] = [
    {
      drive: (fold) => {
        reportPaused(fold, 7 * WARM_BYTES);
      },
      name: AnalysisEtaUnavailableReason.Paused,
    },
    {
      drive: (fold) => {
        reportFailed(fold, 7 * WARM_BYTES);
      },
      name: AnalysisEtaUnavailableReason.Failed,
    },
    {
      drive: (fold) => {
        fold.report({
          activity: AnalysisParserActivity.Running,
          parse: { kind: ByteProgressKind.Indeterminate },
          revision: BOUND_REVISION,
        });
      },
      name: AnalysisEtaUnavailableReason.ProgressIndeterminate,
    },
    {
      drive: (fold) => {
        reportRunning(fold, 7 * WARM_BYTES, MODEST_TOTAL, BOUND_REVISION - 1);
      },
      name: "stale-revision no-op",
    },
    {
      drive: (fold) => {
        reportRunning(fold, MODEST_TOTAL);
      },
      name: AnalysisEtaKind.Complete,
    },
  ];

  for (const exit of exits) {
    const { fold, clock, processedBytes } = warmToMeasured();
    const before = expectMeasured(fold.current()).retainedSampleCount;
    exit.drive(fold);
    clock.advance(WARM_MS);
    reportRunning(fold, processedBytes + WARM_BYTES);
    assert.equal(
      expectMeasured(fold.current()).retainedSampleCount,
      before,
      `${exit.name} must leave the next running report anchor-only`
    );
  }
});

test("a running report with a zero byte delta keeps the anchor and takes no sample", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  const before = expectMeasured(fold.current()).retainedSampleCount;
  clock.advance(WARM_MS);
  reportRunning(fold, processedBytes);
  assert.equal(expectMeasured(fold.current()).retainedSampleCount, before);

  clock.advance(WARM_MS);
  reportRunning(fold, processedBytes + WARM_BYTES);
  assert.equal(expectMeasured(fold.current()).retainedSampleCount, before + 1);
});

test("a lane reporting regularly with no progress still reaches stalled", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  for (let tick = 0; tick < 12; tick += 1) {
    clock.advance(20_000);
    reportRunning(fold, processedBytes);
  }
  assert.equal(reasonOf(fold.current()), AnalysisEtaUnavailableReason.Stalled);
});

test("the stall bound is the sanctioned no-movement give-up, not a private literal", () => {
  assert.equal(
    DEFAULT_ANALYSIS_ETA_POLICY.stallAfterMs,
    IMPORT_NO_MOVEMENT_GIVE_UP_MS
  );
});

test("the stall boundary is exact: one tick before is healthy, at the bound is stalled", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS - 1);
  assert.equal(
    reportRunning(fold, processedBytes).kind,
    AnalysisEtaKind.Measured
  );

  clock.advance(1);
  assert.equal(
    reasonOf(reportRunning(fold, processedBytes)),
    AnalysisEtaUnavailableReason.Stalled
  );
});

test("current() reaches stalled with no further report — the wedged parser", () => {
  const { fold, clock } = warmToMeasured();
  assert.equal(fold.current().kind, AnalysisEtaKind.Measured);
  clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS);
  assert.equal(reasonOf(fold.current()), AnalysisEtaUnavailableReason.Stalled);
});

test("current() is pure: calling it does not change what the next report does", () => {
  const observed = warmToMeasured();
  const untouched = warmToMeasured();
  observed.clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS);
  untouched.clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS);

  assert.equal(
    reasonOf(observed.fold.current()),
    AnalysisEtaUnavailableReason.Stalled
  );

  const next = (run: typeof observed) => {
    run.clock.advance(WARM_MS);
    return reportRunning(run.fold, run.processedBytes + WARM_BYTES);
  };
  const observedNext = expectMeasured(next(observed));
  const untouchedNext = expectMeasured(next(untouched));
  assert.equal(
    observedNext.retainedSampleCount,
    untouchedNext.retainedSampleCount
  );
  assert.equal(observedNext.remainingMs, untouchedNext.remainingMs);
});

test("current() never relabels a terminal state as stalled", () => {
  const terminals: { name: string; drive: (fold: AnalysisEtaFold) => void }[] =
    [
      {
        drive: (fold) => {
          reportRunning(fold, MODEST_TOTAL);
        },
        name: AnalysisEtaKind.Complete,
      },
      {
        drive: (fold) => {
          reportPaused(fold, 7 * WARM_BYTES);
        },
        name: AnalysisEtaUnavailableReason.Paused,
      },
      {
        drive: (fold) => {
          reportFailed(fold, 7 * WARM_BYTES);
        },
        name: AnalysisEtaUnavailableReason.Failed,
      },
      {
        drive: (fold) => {
          reportRunning(fold, 7 * WARM_BYTES, MODEST_TOTAL, BOUND_REVISION + 1);
        },
        name: AnalysisEtaUnavailableReason.Superseded,
      },
      {
        drive: (fold) => {
          fold.report({
            activity: AnalysisParserActivity.Running,
            parse: { kind: ByteProgressKind.Indeterminate },
            revision: BOUND_REVISION,
          });
        },
        name: AnalysisEtaUnavailableReason.ProgressIndeterminate,
      },
    ];

  for (const terminal of terminals) {
    const { fold, clock } = warmToMeasured();
    terminal.drive(fold);
    const before = fold.current();
    clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS * 2);
    assert.deepEqual(
      fold.current(),
      before,
      `${terminal.name} must survive a long wait unchanged`
    );
  }
});

test("a clock that breaks mid-run stops report() sampling and leaves the state put", () => {
  for (const mode of BROKEN_CLOCK_MODES) {
    const { fold, clock, processedBytes } = warmToMeasured();
    const before = expectMeasured(fold.current());
    clock.advance(WARM_MS);
    clock.breakWith(mode);
    assert.deepEqual(
      reportRunning(fold, processedBytes + WARM_BYTES),
      before,
      `a ${mode} clock must not move the estimate`
    );
  }
});

test("current() with a clock that breaks mid-run cannot invent a stall", () => {
  for (const mode of BROKEN_CLOCK_MODES) {
    const { fold, clock } = warmToMeasured();
    const before = expectMeasured(fold.current());
    clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS * 2);
    clock.breakWith(mode);
    assert.deepEqual(
      fold.current(),
      before,
      `a ${mode} clock must not produce a stall`
    );
  }
});

test("the stalled span is never counted as active analysis time", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  const before = expectMeasured(fold.current()).activeElapsedMs;
  clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS);
  assert.equal(
    reasonOf(reportRunning(fold, processedBytes)),
    AnalysisEtaUnavailableReason.Stalled
  );
  clock.advance(WARM_MS);
  const resumed = expectMeasured(
    reportRunning(fold, processedBytes + WARM_BYTES)
  );
  assert.equal(resumed.activeElapsedMs, before + WARM_MS);
});

test("repeated stalls do not compound into an inflated estimate", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  const before = expectMeasured(fold.current());
  let consumed = processedBytes;
  for (let cycle = 0; cycle < 2; cycle += 1) {
    clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS);
    assert.equal(
      reasonOf(reportRunning(fold, consumed)),
      AnalysisEtaUnavailableReason.Stalled
    );
    clock.advance(WARM_MS);
    consumed += WARM_BYTES;
    reportRunning(fold, consumed);
  }
  const after = expectMeasured(fold.current());
  assert.equal(after.throughputBytesPerMs, WARM_RATE);
  assert.ok(
    after.remainingMs < before.remainingMs,
    "two stall cycles must not raise the estimate at all"
  );
});

test("an outage ended by a progressing report is discarded, not measured", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  const before = expectMeasured(fold.current());
  let consumed = processedBytes;
  for (let cycle = 0; cycle < 2; cycle += 1) {
    clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS);
    consumed += WARM_BYTES;
    reportRunning(fold, consumed);
    clock.advance(WARM_MS);
    consumed += WARM_BYTES;
    reportRunning(fold, consumed);
  }
  const after = expectMeasured(fold.current());
  assert.equal(after.activeElapsedMs, before.activeElapsedMs + 2 * WARM_MS);
  assert.equal(after.throughputBytesPerMs, WARM_RATE);
});

test("a backward clock reading changes nothing and cannot fabricate a stall", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  const before = expectMeasured(fold.current());
  const rewindMs = IMPORT_NO_MOVEMENT_GIVE_UP_MS + 80_000;
  clock.advance(-rewindMs);
  reportRunning(fold, processedBytes + WARM_BYTES);
  clock.advance(rewindMs + WARM_MS);
  const recovered = fold.current();
  assert.equal(
    recovered.kind,
    AnalysisEtaKind.Measured,
    "a recovered clock must not read as stalled"
  );
  assert.equal(
    expectMeasured(recovered).activeElapsedMs,
    before.activeElapsedMs
  );
});

test("an interval spanning a pause contributes no sample, and resume does not re-warm", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  const before = expectMeasured(fold.current());
  reportPaused(fold, processedBytes);
  clock.advance(60_000);
  const after = expectMeasured(reportRunning(fold, processedBytes));
  assert.equal(after.retainedSampleCount, before.retainedSampleCount);
  assert.equal(after.activeElapsedMs, before.activeElapsedMs);
});

test("a pause LONGER than the stall bound then a resume reports measured, not stalled", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  reportPaused(fold, processedBytes);
  clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS * 2);
  assert.equal(
    reportRunning(fold, processedBytes).kind,
    AnalysisEtaKind.Measured
  );
});

test("a FAILURE longer than the stall bound then a resume reports measured, not stalled", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  reportFailed(fold, processedBytes);
  clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS * 2);
  assert.equal(
    reportRunning(fold, processedBytes).kind,
    AnalysisEtaKind.Measured
  );
});

test("resume after a stall keeps the window and does not re-warm", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  const before = expectMeasured(fold.current()).retainedSampleCount;
  clock.advance(IMPORT_NO_MOVEMENT_GIVE_UP_MS);
  assert.equal(
    reasonOf(reportRunning(fold, processedBytes)),
    AnalysisEtaUnavailableReason.Stalled
  );
  clock.advance(WARM_MS);
  const state = expectMeasured(
    reportRunning(fold, processedBytes + WARM_BYTES)
  );
  assert.equal(state.retainedSampleCount, before + 1);
  assert.equal(state.throughputBytesPerMs, WARM_RATE);
});

test("an indeterminate parse lane reports indeterminate and an empty one reports complete", () => {
  const { fold } = warmToMeasured();
  assert.equal(
    reasonOf(
      fold.report({
        activity: AnalysisParserActivity.Running,
        parse: { kind: ByteProgressKind.Indeterminate },
        revision: BOUND_REVISION,
      })
    ),
    AnalysisEtaUnavailableReason.ProgressIndeterminate
  );
  assert.equal(
    fold.report({
      activity: AnalysisParserActivity.Running,
      parse: { kind: ByteProgressKind.Empty },
      revision: BOUND_REVISION,
    }).kind,
    AnalysisEtaKind.Complete
  );
});

test("a same-revision parse lane whose total disagrees with the inventory is refused, never completed", () => {
  const { fold, processedBytes } = warmToMeasured();
  const smallerTotal = processedBytes + WARM_BYTES;
  assert.ok(smallerTotal < MODEST_TOTAL, "the stale total must be the smaller");

  const state = reportRunning(fold, smallerTotal, smallerTotal, BOUND_REVISION);

  assert.equal(state.kind, AnalysisEtaKind.Unavailable);
  assert.equal(
    reasonOf(state),
    AnalysisEtaUnavailableReason.ProgressIndeterminate
  );
});

test("a same-revision parse lane with a larger total is refused rather than divided by the wrong denominator", () => {
  const { fold, processedBytes } = warmToMeasured();

  const state = reportRunning(
    fold,
    processedBytes,
    MODEST_TOTAL * 2,
    BOUND_REVISION
  );

  assert.equal(
    reasonOf(state),
    AnalysisEtaUnavailableReason.ProgressIndeterminate
  );
  assert.equal("remainingMs" in state, false);
});

test("the fold measures again once the parse lane agrees with the inventory total", () => {
  const { fold, clock, processedBytes } = warmToMeasured();
  reportRunning(fold, processedBytes, MODEST_TOTAL * 2, BOUND_REVISION);

  clock.advance(WARM_MS);
  const state = reportRunning(fold, processedBytes + WARM_BYTES, MODEST_TOTAL);

  assert.equal(state.kind, AnalysisEtaKind.Measured);
});
