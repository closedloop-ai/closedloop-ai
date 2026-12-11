import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  buildRecord,
  DEADLINE_AT,
  IMMEDIATELY,
  NEVER,
  OK_PAGE_DATA,
  okSample,
  READ_ID,
  READ_STARTED_AT,
  readBackEntry,
  readBackFixture,
  SETTLED_EARLY_AT,
  statsFixture,
  timeoutSample,
} from "./soak/soak-oracle-test-support";
import {
  newPageReadStats,
  PageReadTimeoutPhase,
  raceReadAgainstDeadline,
  recordPageReadSample,
} from "./soak/soak-page-read";
import type { PageReadStats } from "./soak/soak-types";

const BARE_20MS_DISPATCH = /dispatch p50 20ms\)/;
const ONE_IN_HUNDRED_DISPATCH_FAIL_LINE =
  /100 timeouts \(0 pre-renderer 100 in-renderer 0 above-renderer 0 unknown, dispatch p50 20ms \(1\/100 measured\)\)/;
const COVERAGE_SUFFIX = /\d+\/\d+ measured/;
const OK_DISPATCH_COVERAGE_NOTE = /^page_read_dispatch_unmeasured:/;

function recordFromPageReads(stats: PageReadStats) {
  return buildRecord({
    stats: statsFixture({ syncedSessionIds: ["session-a"] }),
    readBack: readBackFixture([readBackEntry("session-a")]),
    pageReads: stats,
  });
}

function findPageReadsFailLine(record: ReturnType<typeof recordFromPageReads>) {
  return record.failReasons.find((entry) => entry.startsWith("page_reads:"));
}

describe("ISS-6102: a dispatch percentile never outruns the population it was measured over", () => {
  test("COUNTERFACTUAL — 1 measured 20ms dispatch beside 99 unreadable marks reports its coverage, not a bare p50", () => {
    const stats = newPageReadStats();
    recordPageReadSample(
      stats,
      timeoutSample(20, PageReadTimeoutPhase.InRenderer)
    );
    for (let index = 0; index < 99; index += 1) {
      recordPageReadSample(
        stats,
        timeoutSample(null, PageReadTimeoutPhase.InRenderer)
      );
    }

    assert.equal(stats.timeouts, 100);
    assert.equal(stats.timeoutPhases.unknown, 0);
    assert.equal(stats.timeoutDispatchUnmeasured, 99);

    const record = recordFromPageReads(stats);
    assert.equal(record.pageReads.timeoutDispatchP50Ms, 20);
    assert.equal(record.pageReads.timeoutDispatchMeasured, 1);
    assert.equal(record.pageReads.timeoutDispatchUnmeasured, 99);
    assert.equal(
      record.pageReads.timeoutDispatchMeasured +
        record.pageReads.timeoutDispatchUnmeasured,
      record.pageReads.timeouts,
      "a timeout counted in the total but in neither dispatch tally would put the coverage claim back out of reach"
    );

    const reason = findPageReadsFailLine(record);
    assert.ok(reason, JSON.stringify(record.failReasons));
    assert.match(reason, ONE_IN_HUNDRED_DISPATCH_FAIL_LINE);
    assert.doesNotMatch(
      reason,
      BARE_20MS_DISPATCH,
      "the pre-fix line stated 20ms with nothing behind it; a percentile over 1% of the population must never be presented as the population's"
    );
  });

  test("COUNTERFACTUAL — a usable settledAt with an unusable startedAt is counted as unmeasured, not lost", async () => {
    const sample = await raceReadAgainstDeadline({
      evaluation: NEVER(),
      readId: READ_ID,
      startedAt: READ_STARTED_AT,
      now: () => DEADLINE_AT,
      sleep: IMMEDIATELY,
      readRendererMark: () =>
        Promise.resolve({
          readId: READ_ID,
          startedAt: Number.NaN,
          settledAt: SETTLED_EARLY_AT,
        }),
    });

    assert.equal(sample.dispatchMs, null);
    assert.equal(sample.timeoutPhase, PageReadTimeoutPhase.AboveRenderer);

    const stats = newPageReadStats();
    recordPageReadSample(stats, sample);

    assert.equal(
      stats.timeoutDispatchUnmeasured,
      1,
      "the omission has to be visible in a counter; keeping only the phase is how it escaped"
    );
    assert.deepEqual(stats.timeoutDispatchLatenciesMs, []);
    assert.equal(
      stats.timeoutPhases.aboveRenderer,
      1,
      "and the sound phase must survive: reclassifying it `unknown` to signal the missing NUMBER would discard a measurement the settle instant fully supports"
    );
    assert.equal(stats.timeoutPhases.unknown, 0);
  });

  test("COUNTERFACTUAL — a fully measured population reports a plain percentile, with no coverage noise", () => {
    const stats = newPageReadStats();
    for (const dispatchMs of [10, 20, 30]) {
      recordPageReadSample(
        stats,
        timeoutSample(dispatchMs, PageReadTimeoutPhase.InRenderer)
      );
    }

    assert.equal(stats.timeoutDispatchUnmeasured, 0);

    const record = recordFromPageReads(stats);
    assert.equal(record.pageReads.timeoutDispatchP50Ms, 20);
    assert.equal(record.pageReads.timeoutDispatchMeasured, 3);
    assert.equal(record.pageReads.timeoutDispatchUnmeasured, 0);

    const reason = findPageReadsFailLine(record);
    assert.ok(reason, JSON.stringify(record.failReasons));
    assert.match(reason, BARE_20MS_DISPATCH);
    assert.doesNotMatch(
      reason,
      COVERAGE_SUFFIX,
      "a complete population states its percentile and nothing else"
    );
  });
});

describe("ISS-6102: the SETTLED reads' dispatch percentile carries its coverage too", () => {
  test("COUNTERFACTUAL — 1 measured 20ms dispatch beside 99 unmeasured ok reads publishes its coverage, not a bare p50", () => {
    const stats = newPageReadStats();
    recordPageReadSample(stats, okSample(20));
    for (let index = 0; index < 99; index += 1) {
      recordPageReadSample(stats, okSample(null));
    }

    assert.equal(stats.ok, 100);
    assert.equal(stats.dispatchUnmeasured, 99);
    assert.deepEqual(stats.dispatchLatenciesMs, [20]);

    const record = recordFromPageReads(stats);
    assert.equal(record.pageReads.dispatchP50Ms, 20);
    assert.equal(record.pageReads.dispatchMeasured, 1);
    assert.equal(record.pageReads.dispatchUnmeasured, 99);
    assert.equal(
      record.pageReads.dispatchMeasured + record.pageReads.dispatchUnmeasured,
      record.pageReads.ok,
      "an ok read counted in the total but in neither dispatch tally would put the coverage claim back out of reach"
    );
    assert.notEqual(
      record.pageReads.dispatchMeasured,
      record.pageReads.ok,
      "the fixture has to be PARTIALLY measured or it proves nothing about partial coverage"
    );
    assert.equal(record.invariants.readsAnswer, true);
    assert.ok(
      record.notes.some((note) => OK_DISPATCH_COVERAGE_NOTE.test(note)),
      `a passing cycle must still state its ok-dispatch coverage: ${JSON.stringify(record.notes)}`
    );
    assert.ok(record.notes.includes("page_read_dispatch_unmeasured:99/100"));
  });

  test("COUNTERFACTUAL — a fully measured ok population states a plain percentile and adds no note", () => {
    const stats = newPageReadStats();
    for (const dispatchMs of [10, 20, 30]) {
      recordPageReadSample(stats, okSample(dispatchMs));
    }

    assert.equal(stats.ok, 3);
    assert.equal(stats.dispatchUnmeasured, 0);

    const record = recordFromPageReads(stats);
    assert.equal(record.pageReads.dispatchP50Ms, 20);
    assert.equal(record.pageReads.dispatchMeasured, 3);
    assert.equal(record.pageReads.dispatchUnmeasured, 0);
    assert.equal(record.pageReads.dispatchMeasured, record.pageReads.ok);
    assert.deepEqual(
      record.notes.filter((note) => OK_DISPATCH_COVERAGE_NOTE.test(note)),
      [],
      "a complete population states its percentile and nothing else"
    );
  });

  test("COUNTERFACTUAL — a settled read whose instants order backwards is counted as unmeasured, not dropped", async () => {
    const sample = await raceReadAgainstDeadline({
      evaluation: Promise.resolve({
        value: OK_PAGE_DATA,
        rendererMs: 18,
        rendererStartedAt: READ_STARTED_AT - 25,
      }),
      readId: READ_ID,
      startedAt: READ_STARTED_AT,
      now: () => READ_STARTED_AT + 40,
      sleep: NEVER,
      readRendererMark: () => Promise.resolve(null),
    });

    assert.equal(sample.timedOut, false);
    assert.equal(sample.dispatchMs, null);

    const stats = newPageReadStats();
    recordPageReadSample(stats, sample);

    assert.equal(stats.ok, 1);
    assert.equal(
      stats.dispatchUnmeasured,
      1,
      "an ok read that measured no dispatch has to be visible in a counter; being merely absent from the series is how the omission escaped"
    );
    assert.deepEqual(stats.dispatchLatenciesMs, []);
    assert.equal(
      stats.timeoutDispatchUnmeasured,
      0,
      "and it must not leak into the timeout population's tally — the two coverages are read against different denominators"
    );
  });
});
