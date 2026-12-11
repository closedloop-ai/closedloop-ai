import { ERROR_EVENT_PATTERN } from "@repo/api/src/agent-session-events";
import { FRUSTRATION_RAW_MAX } from "@repo/api/src/frustration-score-contract";

const FRUSTRATION_ERROR_WINDOW = 3;

const FRUSTRATION_WORD_PATTERN =
  /\b(?:stop|again|no+|wrong|broken|revert|undo|please|ugh|argh|seriously|already|still|frustrat\w*)\b/gi;
const ALL_CAPS_RUN_PATTERN = /\b[A-Z]{4,}\b/g;
const REPEATED_PUNCTUATION_PATTERN = /[!?]{2,}/g;

type FrustrationEvent = {
  eventType: string;
};

type FrustrationUserTurn = {
  index: number;
  text: string;
};

type FrustrationTraceSignals = {
  steeringEpisodes?: number | null;
  correctionCount?: number | null;
  phaseLoopbacks?: number | null;
  throttles?: number | null;
};

type ComputeFrustrationRawInput = {
  events: readonly FrustrationEvent[];
  userTurns: readonly FrustrationUserTurn[];
  trace?: FrustrationTraceSignals;
};

export function frustrationScore(text: string): number {
  const words = new Set(
    (text.toLowerCase().match(FRUSTRATION_WORD_PATTERN) ?? []).map((word) =>
      word.trim()
    )
  );
  const shouts = text.match(ALL_CAPS_RUN_PATTERN)?.length ?? 0;
  const pleas = text.match(REPEATED_PUNCTUATION_PATTERN)?.length ?? 0;
  return words.size + shouts + pleas;
}

export function countNearbyErrors(
  events: readonly FrustrationEvent[],
  centerIndex: number
): number {
  const start = Math.max(0, centerIndex - FRUSTRATION_ERROR_WINDOW);
  const end = Math.min(
    events.length - 1,
    centerIndex + FRUSTRATION_ERROR_WINDOW
  );
  let count = 0;
  for (let index = start; index <= end; index += 1) {
    if (index === centerIndex) {
      continue;
    }
    if (ERROR_EVENT_PATTERN.test(events[index].eventType)) {
      count += 1;
    }
  }
  return count;
}

export function computeFrustrationRaw(
  input: ComputeFrustrationRawInput
): number {
  let signal = 0;
  for (const turn of input.userTurns) {
    signal = addSaturating(signal, nonNegativeInt(frustrationScore(turn.text)));
    signal = addSaturating(
      signal,
      nonNegativeInt(countNearbyErrors(input.events, turn.index))
    );
  }
  const trace = input.trace;
  if (trace) {
    signal = addSaturating(signal, nonNegativeInt(trace.steeringEpisodes));
    signal = addSaturating(signal, nonNegativeInt(trace.correctionCount));
    signal = addSaturating(signal, nonNegativeInt(trace.phaseLoopbacks));
    signal = addSaturating(signal, nonNegativeInt(trace.throttles));
  }
  return signal;
}

function nonNegativeInt(value: number | null | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.min(Math.floor(value), FRUSTRATION_RAW_MAX);
}

function addSaturating(current: number, contribution: number): number {
  return Math.min(current + contribution, FRUSTRATION_RAW_MAX);
}

const USER_EVENT_PATTERN = /user|prompt|steer/i;

type FrustrationSourceEvent = {
  eventType: string;
  summary?: string | null;
  data?: unknown;
};

export function deriveFrustrationInput(
  events: readonly FrustrationSourceEvent[],
  trace?: FrustrationTraceSignals
): ComputeFrustrationRawInput {
  const userTurns: FrustrationUserTurn[] = [];
  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (!USER_EVENT_PATTERN.test(event.eventType)) {
      continue;
    }
    const text = frustrationTurnText(event);
    if (text.length === 0) {
      continue;
    }
    userTurns.push({ index, text });
  }
  return { events, userTurns, trace };
}

function frustrationTurnText(event: FrustrationSourceEvent): string {
  if (typeof event.summary === "string" && event.summary.trim().length > 0) {
    return event.summary.trim();
  }
  if (typeof event.data === "string") {
    return event.data.trim();
  }
  return "";
}

export type {
  ComputeFrustrationRawInput,
  FrustrationEvent,
  FrustrationSourceEvent,
  FrustrationTraceSignals,
  FrustrationUserTurn,
};
