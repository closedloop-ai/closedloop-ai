import { UNRECOGNIZED_SESSION_STATUS } from "./agent-session-displayed-status-parity.test-fixtures.ts";
import { SESSION_STATUS } from "./types/session-status.ts";

const HOUR_MS = 3_600_000;

export type DurationSortParityCase = {
  readonly name: string;
  readonly id: string;
  readonly rawStatus: string;
  readonly servedStatuses: readonly string[];
  readonly startedBeforeMs: number;
  readonly silentForMs: number;
  readonly endedAfterStartMs: number | null;
  readonly awaitingInputSinceBeforeMs: number | null;
  readonly displayedSpanMs: number | null;
};

export const DURATION_SORT_PARITY_CASES: readonly DurationSortParityCase[] = [
  {
    name: "a terminal session measures start -> its own end",
    id: "d-terminal-3h",
    rawStatus: SESSION_STATUS.INACTIVE,
    servedStatuses: [SESSION_STATUS.INACTIVE],
    startedBeforeMs: 40 * HOUR_MS,
    silentForMs: 37 * HOUR_MS,
    awaitingInputSinceBeforeMs: null,
    endedAfterStartMs: 3 * HOUR_MS,
    displayedSpanMs: 3 * HOUR_MS,
  },
  {
    name: "a short terminal session measures its own smaller span",
    id: "d-terminal-30m",
    rawStatus: SESSION_STATUS.INACTIVE,
    servedStatuses: [SESSION_STATUS.INACTIVE],
    startedBeforeMs: 40 * HOUR_MS,
    silentForMs: 39.5 * HOUR_MS,
    awaitingInputSinceBeforeMs: null,
    endedAfterStartMs: 0.5 * HOUR_MS,
    displayedSpanMs: 0.5 * HOUR_MS,
  },
  {
    name: "a live session still inside the staleness window measures start -> now",
    id: "d-running-2h",
    rawStatus: SESSION_STATUS.ACTIVE,
    servedStatuses: [SESSION_STATUS.ACTIVE],
    startedBeforeMs: 2 * HOUR_MS,
    silentForMs: 0,
    awaitingInputSinceBeforeMs: null,
    endedAfterStartMs: null,
    displayedSpanMs: 2 * HOUR_MS,
  },
  {
    name: "ISS-10364: a long-silent session with no end instant keeps timing",
    id: "d-stale-40h",
    rawStatus: SESSION_STATUS.ACTIVE,
    servedStatuses: [SESSION_STATUS.ACTIVE, "stale"],
    startedBeforeMs: 40 * HOUR_MS,
    silentForMs: 30 * HOUR_MS,
    awaitingInputSinceBeforeMs: null,
    endedAfterStartMs: null,
    displayedSpanMs: 40 * HOUR_MS,
  },
  {
    name: "an ended active row is not bounded by its own end — it keeps timing",
    id: "d-stale-ended-1h",
    rawStatus: SESSION_STATUS.ACTIVE,
    servedStatuses: [SESSION_STATUS.ACTIVE],
    startedBeforeMs: 40 * HOUR_MS,
    silentForMs: 39 * HOUR_MS,
    awaitingInputSinceBeforeMs: null,
    endedAfterStartMs: 1 * HOUR_MS,
    displayedSpanMs: 40 * HOUR_MS,
  },
  {
    name: "a terminal session with no end instant renders blank",
    id: "d-terminal-no-end",
    rawStatus: SESSION_STATUS.INACTIVE,
    servedStatuses: [SESSION_STATUS.INACTIVE],
    startedBeforeMs: 5 * HOUR_MS,
    silentForMs: 4 * HOUR_MS,
    awaitingInputSinceBeforeMs: null,
    endedAfterStartMs: null,
    displayedSpanMs: null,
  },
  {
    name: "a session awaiting input past the staleness cutoff keeps timing",
    id: "d-awaiting-40h",
    rawStatus: SESSION_STATUS.ACTIVE,
    servedStatuses: [SESSION_STATUS.ACTIVE, "waiting"],
    startedBeforeMs: 40 * HOUR_MS,
    silentForMs: 30 * HOUR_MS,
    awaitingInputSinceBeforeMs: 30 * HOUR_MS,
    endedAfterStartMs: null,
    displayedSpanMs: 40 * HOUR_MS,
  },
  {
    name: "ISS-10364: an unrecognized status with no end instant keeps timing",
    id: "d-unknown-no-end",
    rawStatus: UNRECOGNIZED_SESSION_STATUS,
    servedStatuses: [UNRECOGNIZED_SESSION_STATUS],
    startedBeforeMs: 6 * HOUR_MS,
    silentForMs: 1 * HOUR_MS,
    awaitingInputSinceBeforeMs: null,
    endedAfterStartMs: null,
    displayedSpanMs: 6 * HOUR_MS,
  },
];

export function expectedDurationSortIds(
  dir: "asc" | "desc",
  tiebreak: (a: DurationSortParityCase, b: DurationSortParityCase) => number
): string[] {
  return [...DURATION_SORT_PARITY_CASES]
    .sort((a, b) => {
      const aBlank = a.displayedSpanMs === null;
      const bBlank = b.displayedSpanMs === null;
      if (aBlank !== bBlank) {
        return aBlank ? 1 : -1;
      }
      if (a.displayedSpanMs !== null && b.displayedSpanMs !== null) {
        const delta = a.displayedSpanMs - b.displayedSpanMs;
        if (delta !== 0) {
          return dir === "asc" ? delta : -delta;
        }
      }
      return tiebreak(a, b);
    })
    .map((c) => c.id);
}
