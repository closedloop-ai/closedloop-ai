import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  buildRecord,
  DEADLINE_AT,
  EXPECTED_DEADLINE,
  IMMEDIATELY,
  NEVER,
  READ_ID,
  READ_STARTED_AT,
  readBackEntry,
  readBackFixture,
  SETTLED_EARLY_AT,
  statsFixture,
} from "./soak/soak-oracle-test-support";
import {
  classifyTimeoutPhase,
  newPageReadStats,
  PAGE_READ_DEADLINE_MS,
  PageReadTimeoutPhase,
  raceReadAgainstDeadline,
  recordPageReadSample,
} from "./soak/soak-page-read";

const LATE_START_OFFSET_MS = 500;
const LATE_STARTED_AT = DEADLINE_AT + LATE_START_OFFSET_MS;
const PRE_RENDERER_FAIL_LINE =
  /3 timeouts \(3 pre-renderer 0 in-renderer 0 above-renderer 0 unknown, dispatch p50 10500ms\)/;

describe("ISS-6102: a read that had not reached the renderer says so", () => {
  test("COUNTERFACTUAL — a start instant PAST the deadline with nothing settled is PRE-renderer, not in-renderer", () => {
    const phase = classifyTimeoutPhase(
      { readId: READ_ID, startedAt: LATE_STARTED_AT, settledAt: null },
      EXPECTED_DEADLINE
    );

    assert.equal(phase, PageReadTimeoutPhase.PreRenderer);
    assert.notEqual(
      phase,
      PageReadTimeoutPhase.InRenderer,
      "the pre-fix classifier read the null settle instant and stopped there, reporting a read still in the outbound hop as time spent below the renderer"
    );
  });

  test("COUNTERFACTUAL — a start instant past the deadline is PRE-renderer even once the call has settled", () => {
    assert.equal(
      classifyTimeoutPhase(
        {
          readId: READ_ID,
          startedAt: LATE_STARTED_AT,
          settledAt: LATE_STARTED_AT + 900,
        },
        EXPECTED_DEADLINE
      ),
      PageReadTimeoutPhase.PreRenderer,
      "a call that had not begun at the deadline lost none of its budget below the renderer, whenever it later settled"
    );
  });

  test("the deadline instant itself belongs to the renderer, and one millisecond later does not", () => {
    assert.equal(
      classifyTimeoutPhase(
        { readId: READ_ID, startedAt: DEADLINE_AT, settledAt: null },
        EXPECTED_DEADLINE
      ),
      PageReadTimeoutPhase.InRenderer,
      "a read that had begun by the deadline instant was in the renderer"
    );
    assert.equal(
      classifyTimeoutPhase(
        { readId: READ_ID, startedAt: DEADLINE_AT + 1, settledAt: null },
        EXPECTED_DEADLINE
      ),
      PageReadTimeoutPhase.PreRenderer,
      "and one millisecond later it had not"
    );
  });

  test("a read that began ON TIME and was still outstanding is untouched", () => {
    assert.equal(
      classifyTimeoutPhase(
        {
          readId: READ_ID,
          startedAt: READ_STARTED_AT + 9500,
          settledAt: READ_STARTED_AT + 10_500,
        },
        EXPECTED_DEADLINE
      ),
      PageReadTimeoutPhase.InRenderer
    );
    assert.equal(
      classifyTimeoutPhase(
        {
          readId: READ_ID,
          startedAt: READ_STARTED_AT,
          settledAt: SETTLED_EARLY_AT,
        },
        EXPECTED_DEADLINE
      ),
      PageReadTimeoutPhase.AboveRenderer
    );
  });

  test("COUNTERFACTUAL — an UNUSABLE start instant still keeps its phase, and is not guessed pre-renderer", () => {
    for (const startedAt of [
      null,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      0,
      -1,
    ] as const) {
      assert.equal(
        classifyTimeoutPhase(
          { readId: READ_ID, startedAt, settledAt: SETTLED_EARLY_AT },
          EXPECTED_DEADLINE
        ),
        PageReadTimeoutPhase.AboveRenderer,
        `startedAt ${startedAt} is not an instant, and the settle instant answers the phase without it`
      );
      assert.equal(
        classifyTimeoutPhase(
          { readId: READ_ID, startedAt, settledAt: null },
          EXPECTED_DEADLINE
        ),
        PageReadTimeoutPhase.InRenderer,
        `startedAt ${startedAt} must not turn an outstanding call into a pre-renderer one`
      );
    }
  });

  test("COUNTERFACTUAL — a late start on ANOTHER read's mark is still UNKNOWN", () => {
    assert.equal(
      classifyTimeoutPhase(
        {
          readId: "page-read-6",
          startedAt: LATE_STARTED_AT,
          settledAt: null,
        },
        EXPECTED_DEADLINE
      ),
      PageReadTimeoutPhase.Unknown
    );
  });
});

describe("ISS-6102: the pre-renderer phase reaches the sample, the stats and the row", () => {
  test("COUNTERFACTUAL — the race classifies a late-starting read pre-renderer AND measures the hop that cost it", async () => {
    const sample = await raceReadAgainstDeadline({
      evaluation: NEVER(),
      readId: READ_ID,
      startedAt: READ_STARTED_AT,
      now: () => DEADLINE_AT + 700,
      sleep: IMMEDIATELY,
      readRendererMark: () =>
        Promise.resolve({
          readId: READ_ID,
          startedAt: LATE_STARTED_AT,
          settledAt: null,
        }),
    });

    assert.equal(sample.timedOut, true);
    assert.equal(sample.timeoutPhase, PageReadTimeoutPhase.PreRenderer);
    assert.equal(
      sample.dispatchMs,
      PAGE_READ_DEADLINE_MS + LATE_START_OFFSET_MS,
      "the dispatch hop outran the whole read budget, which is the evidence the phase is claiming"
    );

    const stats = newPageReadStats();
    recordPageReadSample(stats, sample);

    assert.equal(stats.timeoutPhases.preRenderer, 1);
    assert.equal(stats.timeoutPhases.inRenderer, 0);
    assert.equal(stats.timeoutPhases.unknown, 0);
    assert.equal(stats.timeoutDispatchUnmeasured, 0);
  });

  test("COUNTERFACTUAL — the pre-renderer count reaches the record and the criterion-4 failure line", () => {
    const record = buildRecord({
      stats: statsFixture({ syncedSessionIds: ["session-a"] }),
      readBack: readBackFixture([readBackEntry("session-a")]),
      pageReads: {
        ...newPageReadStats(),
        timeouts: 3,
        expectedTotal: 2962,
        timeoutPhases: {
          preRenderer: 3,
          inRenderer: 0,
          aboveRenderer: 0,
          unknown: 0,
        },
        timeoutDispatchLatenciesMs: [10_400, 10_500, 10_600],
      },
    });

    assert.equal(record.pageReads.timeoutPhases.preRenderer, 3);
    assert.equal(record.invariants.readsAnswer, false);
    const reason = record.failReasons.find((entry) =>
      entry.startsWith("page_reads:")
    );
    assert.ok(reason, JSON.stringify(record.failReasons));
    assert.match(reason, PRE_RENDERER_FAIL_LINE);
  });
});
