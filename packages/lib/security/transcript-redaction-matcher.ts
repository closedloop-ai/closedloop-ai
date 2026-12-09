import {
  PEM_TERMINATED_PATTERN,
  SECRET_PATTERNS,
  SECRET_PRETEST,
} from "./redact-secrets";

import {
  compileTranscriptPattern,
  type Program,
  type State,
} from "./transcript-redaction-compiler";

export function compileTranscriptRules() {
  return {
    pretest: compileTranscriptPattern(SECRET_PRETEST),
    pemEnd: compileTranscriptPattern(PEM_TERMINATED_PATTERN),
    rules: SECRET_PATTERNS.map((rule) => ({
      rule,
      program: compileTranscriptPattern(rule.regex),
    })),
  };
}

export async function* matchTranscriptPattern(
  program: Program,
  input: TranscriptPatternInput,
  checkpoints: TranscriptCheckpoints,
  memory: TranscriptWorkingMemory
): AsyncGenerator<TranscriptMatch> {
  const width = Math.ceil(program.states.length / 8);
  const count = Math.ceil((input.length + 1) / MATCH_BLOCK_UNITS);
  const release = memory.hold(
    (MATCH_BLOCK_UNITS + 1) * (width + 2) + 3 * width
  );
  try {
    const evaluate = makePositionEvaluator(program, width);
    await checkpointSuffixes(evaluate, input, checkpoints, count, width);
    let pending: PendingMatch | undefined;
    for (let block = 0; block < count; block++) {
      const start = block * MATCH_BLOCK_UNITS;
      const end = Math.min(start + MATCH_BLOCK_UNITS, input.length + 1);
      const following = await checkpoints.read(
        (count - block - 1) * width,
        width
      );
      const text = await readMatchText(input, start, end);
      const rows = buildReplayTable(
        evaluate,
        text,
        start,
        end,
        following,
        width
      );
      for (let at = start; at < end; at++) {
        const rowStart = (at - start) * width;
        const row = rows.subarray(rowStart, rowStart + width);
        if (pending) {
          if (advanceMatch(program, pending, at, row)) {
            continue;
          }
          yield { start: pending.start, end: at, captures: pending.captures };
          pending = undefined;
        }
        if (validState(row, program.entry)) {
          pending = {
            start: at,
            state: program.entry,
            captures: new Array<number>(2 * program.captures).fill(-1),
          };
          if (!advanceMatch(program, pending, at, row)) {
            throw unsupported();
          }
        }
      }
    }
    if (pending) {
      throw unsupported();
    }
  } finally {
    release();
  }
}

export async function mightMatch(
  program: Program,
  input: TranscriptPatternInput,
  memory: TranscriptWorkingMemory
): Promise<boolean> {
  return (await possiblePrograms([program], input, memory)).has(program);
}

export async function possiblePrograms(
  programs: readonly Program[],
  input: TranscriptPatternInput,
  memory: TranscriptWorkingMemory
): Promise<Set<Program>> {
  const possible = new Set(
    programs.filter(
      (program) => program.anchors.length === 0 && program.screens.length === 0
    )
  );
  const candidates = new Set(
    programs
      .filter((program) => !possible.has(program))
      .map((program) => ({
        program,
        anchors: program.ignoreCase
          ? program.anchors.map((anchor) => anchor.toLowerCase())
          : program.anchors,
        screens: new Set(program.screens.map(([regex]) => regex)),
        anchorFound: program.anchors.length === 0,
      }))
  );
  let overlap = 0;
  for (const { anchors, program } of candidates) {
    for (const anchor of anchors) {
      overlap = Math.max(overlap, anchor.length - 1);
    }
    for (const [, width] of program.screens) {
      overlap = Math.max(overlap, width - 1);
    }
  }
  const release = memory.hold((MATCH_BLOCK_UNITS + overlap) * 4);
  try {
    for (
      let end = 0;
      end < input.length && candidates.size > 0;
      end += MATCH_BLOCK_UNITS
    ) {
      const start = Math.max(0, end - overlap);
      const next = Math.min(input.length, end + MATCH_BLOCK_UNITS);
      const text = await input.readText(start, next);
      if (text.length !== next - start) {
        throw new Error("Short transcript redaction read");
      }
      findAnchors(text, candidates, possible);
    }
    return possible;
  } finally {
    release();
  }
}

function findAnchors(
  text: string,
  candidates: Set<{
    program: Program;
    anchors: string[];
    screens: Set<RegExp>;
    anchorFound: boolean;
  }>,
  possible: Set<Program>
): void {
  let lower: string | undefined;
  for (const item of candidates) {
    if (!item.anchorFound) {
      if (item.program.ignoreCase) {
        lower ??= text.toLowerCase();
      }
      const candidate = item.program.ignoreCase ? (lower ?? text) : text;
      item.anchorFound = item.anchors.some((anchor) =>
        candidate.includes(anchor)
      );
    }
    for (const screen of item.screens) {
      if (screen.test(text)) {
        item.screens.delete(screen);
      }
    }
    if (item.anchorFound && item.screens.size === 0) {
      possible.add(item.program);
      candidates.delete(item);
    }
  }
}

export type TranscriptMatch = {
  readonly start: number;
  readonly end: number;
  readonly captures: readonly number[];
};

export type TranscriptPatternInput = {
  readonly length: number;
  readText: (start: number, end: number) => Promise<string>;
};

export type TranscriptCheckpoints = {
  append: (block: Uint8Array) => Promise<void>;
  read: (start: number, length: number) => Promise<Uint8Array>;
};

export type TranscriptWorkingMemory = {
  hold: (bytes: number) => () => void;
};

const MATCH_BLOCK_UNITS = 8 * 1024;

type PendingMatch = {
  start: number;
  state: number;
  captures: number[];
};

async function checkpointSuffixes(
  evaluate: PositionEvaluator,
  input: TranscriptPatternInput,
  checkpoints: TranscriptCheckpoints,
  count: number,
  width: number
): Promise<void> {
  let next = new Uint8Array(width);
  let current = new Uint8Array(width);
  for (let block = count - 1; block >= 0; block--) {
    await checkpoints.append(next);
    const start = block * MATCH_BLOCK_UNITS;
    const end = Math.min(start + MATCH_BLOCK_UNITS, input.length + 1);
    const text = await readMatchText(input, start, end);
    const left = start === 0 ? 0 : 1;
    for (let index = end - start + left - 1; index >= left; index--) {
      evaluate(text, index, next, current);
      const previous = next;
      next = current;
      current = previous;
    }
  }
}

async function readMatchText(
  input: TranscriptPatternInput,
  start: number,
  end: number
): Promise<string> {
  const from = Math.max(0, start - 1);
  const through = Math.min(end, input.length);
  const text = await input.readText(from, through);
  if (text.length !== through - from) {
    throw new Error("Short transcript redaction read");
  }
  return text;
}

function buildReplayTable(
  evaluate: PositionEvaluator,
  text: string,
  start: number,
  end: number,
  following: Uint8Array,
  width: number
): Uint8Array {
  const rows = new Uint8Array((end - start) * width);
  const left = start === 0 ? 0 : 1;
  let next = following;
  evaluate.reset(next);
  for (let index = end - start - 1; index >= 0; index--) {
    const current = rows.subarray(index * width, (index + 1) * width);
    evaluate(text, index + left, next, current);
    next = current;
  }
  return rows;
}

type PositionEvaluator = {
  (text: string, index: number, next: Uint8Array, current: Uint8Array): void;
  reset: (row: Uint8Array) => void;
};

const ASCII_CODES = 128;
const MAX_TRANSITION_ROWS = 256;

function makePositionEvaluator(
  program: Program,
  width: number
): PositionEvaluator {
  const byCode = asciiTransitionTables(program);
  const rows: Uint8Array[] = [];
  const ids = new Map<string, number>();
  const rowId = (row: Uint8Array) => {
    const key = row.join(",");
    const known = ids.get(key);
    if (known !== undefined) {
      return known;
    }
    if (rows.length === MAX_TRANSITION_ROWS) {
      return -1;
    }
    const id = rows.length;
    rows.push(row.slice());
    ids.set(key, id);
    return id;
  };
  let nextId = rowId(new Uint8Array(width));
  let steady: { code: number; boundary: boolean; row: number } | undefined;
  const evaluate = (
    text: string,
    index: number,
    next: Uint8Array,
    current: Uint8Array
  ) => {
    const code = text.charCodeAt(index);
    const boundary = isWord(text.charCodeAt(index - 1)) !== isWord(code);
    if (
      steady?.code === code &&
      steady.boundary === boundary &&
      steady.row === nextId
    ) {
      current.set(next);
      return;
    }
    const transitions = byCode[code];
    const slot = nextId * 2 + Number(boundary);
    const cached = transitions?.[slot];
    if (cached) {
      nextId = cached - 1;
      current.set(rows[nextId]);
      return;
    }
    evaluatePosition(
      program,
      code,
      index === text.length,
      boundary,
      next,
      current
    );
    const currentId = rowId(current);
    if (code >= ASCII_CODES && currentId >= 0 && currentId === nextId) {
      steady = { code, boundary, row: currentId };
    }
    nextId = currentId;
    if (transitions && slot >= 0 && nextId >= 0) {
      transitions[slot] = nextId + 1;
    }
  };
  evaluate.reset = (row: Uint8Array) => {
    nextId = rowId(row);
    steady = undefined;
  };
  return evaluate;
}

function asciiTransitionTables(program: Program): Uint16Array[] {
  const predicates = program.states.filter((state) => state.kind === "char");
  const classes = new Map<string, Uint16Array>();
  return Array.from({ length: ASCII_CODES }, (_, code) => {
    const key = predicates.map((state) => Number(state.matches(code))).join("");
    const known = classes.get(key);
    if (known) {
      return known;
    }
    const transitions = new Uint16Array(2 * MAX_TRANSITION_ROWS);
    classes.set(key, transitions);
    return transitions;
  });
}

function evaluatePosition(
  program: Program,
  code: number,
  isEnd: boolean,
  boundary: boolean,
  next: Uint8Array,
  current: Uint8Array
): void {
  current.fill(0);
  for (const address of program.order) {
    const state = program.states[address];
    if (stateCanMatch(state, code, isEnd, boundary, next, current)) {
      current[Math.floor(address / 8)] += STATE_BIT[address % 8];
    }
  }
}

function stateCanMatch(
  state: State,
  code: number,
  isEnd: boolean,
  boundary: boolean,
  next: Uint8Array,
  current: Uint8Array
): boolean {
  switch (state.kind) {
    case "accept":
      return true;
    case "char":
      return !isEnd && validState(next, state.next) && state.matches(code);
    case "word":
      return boundary && validState(current, state.next);
    case "end":
      return isEnd && validState(current, state.next);
    case "capture":
      return validState(current, state.next);
    case "split":
      return (
        validState(current, state.first) || validState(current, state.second)
      );
    case "ahead":
      return (
        validState(current, state.check) && validState(current, state.next)
      );
    default:
      return unreachable(state);
  }
}

function advanceMatch(
  program: Program,
  pending: PendingMatch,
  at: number,
  row: Uint8Array
): boolean {
  for (;;) {
    const state = program.states[pending.state];
    switch (state.kind) {
      case "accept":
        return false;
      case "char":
        pending.state = state.next;
        return true;
      case "capture":
        pending.captures[state.slot] = at;
        pending.state = state.next;
        break;
      case "split":
        pending.state = validState(row, state.first)
          ? state.first
          : state.second;
        break;
      case "word":
      case "end":
      case "ahead":
        pending.state = state.next;
        break;
      default:
        return unreachable(state);
    }
  }
}

function isWord(code: number): boolean {
  return (
    (code >= 48 && code <= 57) ||
    (code >= 65 && code <= 90) ||
    (code >= 97 && code <= 122) ||
    code === 95
  );
}

function validState(row: Uint8Array, state: number): boolean {
  return STATE_FLAGS[row[Math.floor(state / 8)]][state % 8];
}

const STATE_BIT = [1, 2, 4, 8, 16, 32, 64, 128] as const;
const STATE_FLAGS = Array.from({ length: 256 }, (_, byte) =>
  STATE_BIT.map((bit) => Math.floor(byte / bit) % 2 === 1)
);

function unsupported(): Error {
  return new Error("Unsupported transcript redaction expression");
}

function unreachable(_state: never): never {
  throw unsupported();
}
