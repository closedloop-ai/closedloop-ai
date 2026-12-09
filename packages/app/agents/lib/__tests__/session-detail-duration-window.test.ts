import {
  SESSION_STATUS,
  STALE_SESSION_DISPLAY_THRESHOLD_HOURS,
} from "@repo/api/src/types/session-status";
import { resolveSessionDetailDisplayStatus } from "@repo/app/agents/lib/session-detail-display-status";
import {
  DURATION_NO_START_REASON,
  isSessionDetailDurationClockRelevant,
  resolveSessionDetailDurationEmptyReason,
  resolveSessionDetailDurationWindow,
} from "@repo/app/agents/lib/session-detail-duration-window";
import { agentSessionToSessionTableRow } from "@repo/app/agents/lib/session-table-row";
import { resolveSessionWallClockLabel } from "@repo/app/shared/lib/session-trace/timeline-duration";
import { describe, expect, it } from "vitest";
import { createAgentSessionListItemFixture } from "../../components/sessions/session-list-fixtures";

const HOUR_MS = 60 * 60 * 1000;
const NOW = new Date("2026-06-11T12:00:00.000Z");
const STARTED_AT = new Date(NOW.getTime() - 3 * HOUR_MS);
const SILENT_SINCE = new Date(
  NOW.getTime() - (STALE_SESSION_DISPLAY_THRESHOLD_HOURS + 6) * HOUR_MS
);
const UNRECOGNIZED_STATUS = "quantum-flux";

type DurationRecord = {
  status: string;
  awaitingInputSince?: Date | null;
  lastActivityAt?: Date | null;
  startedAt?: Date | null;
  endedAt?: Date | null;
};

function listDurationLabelFor(record: DurationRecord): string | null {
  return agentSessionToSessionTableRow(
    createAgentSessionListItemFixture({
      awaitingInputSince: record.awaitingInputSince ?? null,
      endedAt: record.endedAt ?? null,
      lastActivityAt: record.lastActivityAt ?? null,
      startedAt: record.startedAt ?? null,
      status: record.status,
    }),
    null,
    { now: NOW }
  ).durationLabel;
}

function detailDurationLabelFor(record: DurationRecord): string | null {
  return resolveSessionWallClockLabel(
    record.startedAt ?? null,
    resolveSessionDetailDurationWindow({ ...record, now: NOW }),
    NOW.getTime()
  );
}

describe("ISS-5575: the detail Duration window matches the list's", () => {
  it("ISS-10364: keeps timing a silent active run now that the staleness fold is retired", () => {
    const record = {
      endedAt: null,
      lastActivityAt: SILENT_SINCE,
      startedAt: STARTED_AT,
      status: SESSION_STATUS.ACTIVE,
    };

    expect(resolveSessionDetailDurationWindow({ ...record, now: NOW })).toEqual(
      {
        kind: "running",
      }
    );
    expect(detailDurationLabelFor(record)).toBe(listDurationLabelFor(record));
  });

  it("keeps measuring a live run, exactly as the list does", () => {
    const record = {
      endedAt: null,
      lastActivityAt: new Date(NOW.getTime() - HOUR_MS),
      startedAt: STARTED_AT,
      status: SESSION_STATUS.ACTIVE,
    };

    expect(resolveSessionDetailDurationWindow({ ...record, now: NOW })).toEqual(
      {
        kind: "running",
      }
    );
    const label = detailDurationLabelFor(record);
    expect(label).toBe(listDurationLabelFor(record));
    expect(label).not.toBeNull();
  });

  it.each(["unknown", "stale", UNRECOGNIZED_STATUS])(
    "ISS-10364: times an awaiting-input %s run, since the retired fold now answers active",
    (status) => {
      const record = {
        endedAt: null,
        lastActivityAt: SILENT_SINCE,
        startedAt: STARTED_AT,
        status,
      };

      const window = resolveSessionDetailDurationWindow({
        ...record,
        awaitingInputSince: NOW,
        now: NOW,
      });

      expect(window).toEqual({ kind: "running" });
      expect(
        detailDurationLabelFor({ ...record, awaitingInputSince: NOW })
      ).toBe(listDurationLabelFor({ ...record, awaitingInputSince: NOW }));
    }
  );

  it("keeps timing a silent raw-active run that is awaiting input", () => {
    const record = {
      awaitingInputSince: new Date(NOW.getTime() - 30 * HOUR_MS),
      endedAt: null,
      lastActivityAt: SILENT_SINCE,
      now: NOW,
      startedAt: STARTED_AT,
      status: SESSION_STATUS.ACTIVE,
    };

    expect(resolveSessionDetailDurationWindow(record)).toEqual({
      kind: "running",
    });
    const label = detailDurationLabelFor(record);
    expect(label).toBe(listDurationLabelFor(record));
    expect(label).not.toBeNull();
    expect(
      resolveSessionDetailDisplayStatus({ ...record, status: record.status })
    ).toBe(SESSION_STATUS.ACTIVE);
    expect(isSessionDetailDurationClockRelevant(record)).toBe(true);
    expect(emptyReasonFor(record)).toBeNull();
  });

  it("does not project a TERMINAL straggler that still carries the signal", () => {
    const record = {
      awaitingInputSince: new Date(NOW.getTime() - 30 * HOUR_MS),
      endedAt: null,
      lastActivityAt: SILENT_SINCE,
      now: NOW,
      startedAt: STARTED_AT,
      status: SESSION_STATUS.INACTIVE,
    };

    expect(resolveSessionDetailDurationWindow(record)).toEqual({
      kind: "unmeasurable",
    });
  });

  it("ISS-10364: measures a served raw-active row to now, even with a recorded end", () => {
    const endedAt = new Date(NOW.getTime() - HOUR_MS);

    expect(
      resolveSessionDetailDurationWindow({
        awaitingInputSince: new Date(NOW.getTime() - 30 * HOUR_MS),
        endedAt,
        lastActivityAt: SILENT_SINCE,
        now: NOW,
        startedAt: STARTED_AT,
        status: SESSION_STATUS.ACTIVE,
      })
    ).toEqual({ kind: "running" });
  });

  it("ISS-10364: keeps timing a raw-active run even with an unparseable endedAt, on both surfaces", () => {
    const record = {
      awaitingInputSince: new Date(NOW.getTime() - 30 * HOUR_MS),
      endedAt: new Date("not-a-date"),
      lastActivityAt: SILENT_SINCE,
      startedAt: STARTED_AT,
      status: SESSION_STATUS.ACTIVE,
    };

    const label = detailDurationLabelFor(record);
    expect(label).toBe(listDurationLabelFor(record));
    expect(label).not.toBeNull();
    expect(resolveSessionDetailDurationWindow({ ...record, now: NOW })).toEqual(
      {
        kind: "running",
      }
    );
    expect(resolveSessionDetailDisplayStatus({ ...record, now: NOW })).toBe(
      SESSION_STATUS.ACTIVE
    );
    expect(emptyReasonFor(record)).toBeNull();
  });

  it("ISS-10364: keeps a run measured on an unparseable awaitingInputSince, on both surfaces", () => {
    const record = {
      awaitingInputSince: new Date("not-a-date"),
      endedAt: null,
      lastActivityAt: SILENT_SINCE,
      startedAt: STARTED_AT,
      status: SESSION_STATUS.ACTIVE,
    };

    const label = detailDurationLabelFor(record);
    expect(label).toBe(listDurationLabelFor(record));
    expect(label).not.toBeNull();
    expect(resolveSessionDetailDisplayStatus({ ...record, now: NOW })).toBe(
      SESSION_STATUS.ACTIVE
    );
    expect(emptyReasonFor(record)).toBeNull();
  });

  it("keeps a LIVE run measured when only its awaitingInputSince is unparseable", () => {
    const record = {
      awaitingInputSince: new Date("not-a-date"),
      endedAt: null,
      lastActivityAt: new Date(NOW.getTime() - HOUR_MS),
      startedAt: STARTED_AT,
      status: SESSION_STATUS.ACTIVE,
    };

    const label = detailDurationLabelFor(record);
    expect(label).toBe(listDurationLabelFor(record));
    expect(label).not.toBeNull();
  });

  it("ISS-10364: a legacy 'waiting' status folds to Active and keeps its clock running", () => {
    const record = {
      endedAt: null,
      lastActivityAt: SILENT_SINCE,
      startedAt: STARTED_AT,
      status: "waiting",
    };

    expect(resolveSessionDetailDurationWindow({ ...record, now: NOW })).toEqual(
      {
        kind: "running",
      }
    );
    expect(detailDurationLabelFor(record)).toBe(listDurationLabelFor(record));
    expect(isSessionDetailDurationClockRelevant(record)).toBe(true);
  });

  it("leaves an absent status evidence-bounded rather than coercing one", () => {
    expect(
      resolveSessionDetailDurationWindow({
        endedAt: null,
        now: NOW,
        startedAt: STARTED_AT,
        status: null,
      })
    ).toEqual({ kind: "unmeasurable" });
    expect(isSessionDetailDurationClockRelevant({ status: null })).toBe(false);
  });

  it("never reports a running window it would refuse to tick", () => {
    for (const status of [
      SESSION_STATUS.ACTIVE,
      "waiting",
      SESSION_STATUS.INACTIVE,
      SESSION_STATUS.ERROR,
      "unknown",
      "stale",
      UNRECOGNIZED_STATUS,
    ]) {
      const window = resolveSessionDetailDurationWindow({
        endedAt: null,
        lastActivityAt: new Date(NOW.getTime() - HOUR_MS),
        now: NOW,
        startedAt: STARTED_AT,
        status,
      });
      if (window.kind === "running") {
        expect(isSessionDetailDurationClockRelevant({ status })).toBe(true);
      }
    }
  });
});

describe("ISS-5575: the empty Duration says why", () => {
  it("ISS-10364: gives no reason for a silent run that just keeps timing, since the staleness sentence is retired", () => {
    expect(
      emptyReasonFor({
        endedAt: null,
        lastActivityAt: SILENT_SINCE,
        startedAt: STARTED_AT,
        status: SESSION_STATUS.ACTIVE,
      })
    ).toBeNull();
  });

  it("keeps the no-start sentence for a record that genuinely has no start", () => {
    expect(
      emptyReasonFor({
        endedAt: null,
        lastActivityAt: null,
        startedAt: null,
        status: SESSION_STATUS.INACTIVE,
      })
    ).toBe(DURATION_NO_START_REASON);
  });

  it("explains nothing when the Duration is measured", () => {
    expect(
      emptyReasonFor({
        endedAt: null,
        lastActivityAt: new Date(NOW.getTime() - HOUR_MS),
        startedAt: STARTED_AT,
        status: SESSION_STATUS.ACTIVE,
      })
    ).toBeNull();
  });

  it("does not tell an awaiting-input run its agent has gone quiet", () => {
    expect(
      emptyReasonFor({
        awaitingInputSince: new Date(NOW.getTime() - 30 * HOUR_MS),
        endedAt: null,
        lastActivityAt: SILENT_SINCE,
        startedAt: null,
        status: SESSION_STATUS.ACTIVE,
      })
    ).toBe(DURATION_NO_START_REASON);
  });

  it.each([
    { case: "running", endedAt: null, status: SESSION_STATUS.ACTIVE },
    {
      case: "ended",
      endedAt: new Date(NOW.getTime() - HOUR_MS),
      status: SESSION_STATUS.INACTIVE,
    },
  ])(
    "keeps the no-start sentence on a measurable $case window with no start",
    ({ endedAt, status }) => {
      const record = {
        endedAt,
        lastActivityAt: new Date(NOW.getTime() - HOUR_MS),
        now: NOW,
        startedAt: null,
        status,
      };

      expect(resolveSessionDetailDurationWindow(record).kind).not.toBe(
        "unmeasurable"
      );
      expect(
        resolveSessionWallClockLabel(
          record.startedAt,
          resolveSessionDetailDurationWindow(record),
          NOW.getTime()
        )
      ).toBeNull();
      expect(emptyReasonFor(record)).toBe(DURATION_NO_START_REASON);
    }
  );
});

function emptyReasonFor(record: {
  status?: string | null;
  awaitingInputSince?: Date | string | null;
  endedAt?: Date | string | null;
  lastActivityAt?: Date | string | null;
  startedAt?: Date | string | null;
}): string | null {
  return resolveSessionDetailDurationEmptyReason({
    awaitingInputSince: record.awaitingInputSince,
    endedAt: record.endedAt,
    lastActivityAt: record.lastActivityAt,
    now: NOW,
    startedAt: record.startedAt,
    status: record.status,
    window: resolveSessionDetailDurationWindow({ ...record, now: NOW }),
  });
}
