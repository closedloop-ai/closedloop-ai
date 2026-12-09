import {
  pemReplacement,
  redactSecrets,
  SECRET_PRETEST,
  type SecretReplacementPart,
} from "./redact-secrets";
import type { Program } from "./transcript-redaction-compiler";
import {
  compileTranscriptRules,
  matchTranscriptPattern,
  mightMatch,
  possiblePrograms,
  type TranscriptCheckpoints,
  type TranscriptMatch,
  type TranscriptPatternInput,
  type TranscriptWorkingMemory,
} from "./transcript-redaction-matcher";

export async function* streamRedactedTranscript(
  chunks: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  options: TranscriptStreamingOptions
): AsyncGenerator<Uint8Array> {
  const decoder = new TextDecoder();
  const reader = new TranscriptLineReader(options);
  const release = options.memory.hold(12 * TRANSCRIPT_STREAM_CHUNK_BYTES);
  try {
    for await (const chunk of chunks) {
      for (let at = 0; at < chunk.length; at += TRANSCRIPT_STREAM_CHUNK_BYTES) {
        const part = chunk.subarray(at, at + TRANSCRIPT_STREAM_CHUNK_BYTES);
        yield* reader.push(decoder.decode(part, { stream: true }));
      }
    }
    yield* reader.push(decoder.decode());
  } finally {
    try {
      await reader.dispose();
    } finally {
      release();
    }
  }
}

export function createTranscriptWorkingMemory(): TranscriptBufferAccount {
  let retained = 0;
  let peak = 0;
  return {
    hold(bytes) {
      const total = retained + bytes;
      if (total > TRANSCRIPT_WORKING_BUFFER_LIMIT) {
        throw new Error(
          "Transcript redaction exceeds its working buffer limit"
        );
      }
      retained = total;
      peak = Math.max(peak, retained);
      return () => {
        retained -= bytes;
      };
    },
    peakBytes: () => peak,
  };
}

export type TranscriptScratchFile = TranscriptCheckpoints & {
  dispose: () => Promise<void>;
};

export type TranscriptStreamingOptions = {
  openScratch: () => Promise<TranscriptScratchFile>;
  memory: TranscriptWorkingMemory;
  signal?: AbortSignal;
};

export type TranscriptBufferAccount = TranscriptWorkingMemory & {
  peakBytes: () => number;
};

export const TRANSCRIPT_STREAM_CHUNK_BYTES = 64 * 1024;
export const TRANSCRIPT_WORKING_BUFFER_LIMIT = 4 * 1024 * 1024;
const TEXT_BLOCK = 8 * 1024;
const UTF16_WIDTH = 2;
const LF = "\n";

class TranscriptLineReader {
  private small = "";
  private large: ScratchText | undefined;
  private readonly options: TranscriptStreamingOptions;
  private readonly encoder = new TextEncoder();

  constructor(options: TranscriptStreamingOptions) {
    this.options = options;
  }

  async *push(text: string): AsyncGenerator<Uint8Array> {
    let from = 0;
    for (;;) {
      this.options.signal?.throwIfAborted();
      const newline = text.indexOf(LF, from);
      if (newline === -1) {
        await this.append(text.slice(from));
        return;
      }
      await this.append(text.slice(from, newline + 1));
      if (this.large) {
        const line = this.large;
        this.large = undefined;
        yield* redactLargeLine(line, this.options);
      } else {
        const line = this.small;
        this.small = "";
        yield this.encoder.encode(redactSecrets(line));
      }
      from = newline + 1;
    }
  }

  async dispose(): Promise<void> {
    this.small = "";
    await this.large?.dispose();
  }

  private async append(text: string): Promise<void> {
    if (text.length === 0) {
      return;
    }
    if (this.large) {
      await this.large.appendText(text);
      return;
    }
    if (this.small.length + text.length <= TRANSCRIPT_STREAM_CHUNK_BYTES) {
      this.small += text;
      return;
    }
    this.large = new ScratchText(
      await this.options.openScratch(),
      this.options.signal
    );
    await this.large.appendText(this.small);
    this.small = "";
    await this.large.appendText(text);
  }
}

class ScratchText implements TranscriptPatternInput {
  length = 0;
  private readonly file: TranscriptScratchFile;
  private readonly signal: AbortSignal | undefined;

  constructor(file: TranscriptScratchFile, signal?: AbortSignal) {
    this.file = file;
    this.signal = signal;
  }

  async appendText(text: string): Promise<void> {
    for (let from = 0; from < text.length; from += TEXT_BLOCK) {
      this.signal?.throwIfAborted();
      const count = Math.min(TEXT_BLOCK, text.length - from);
      const bytes = new Uint8Array(UTF16_WIDTH * count);
      const view = new DataView(bytes.buffer);
      for (let i = 0; i < count; i++) {
        view.setUint16(i * UTF16_WIDTH, text.charCodeAt(from + i), true);
      }
      await this.file.append(bytes);
      this.length += count;
    }
  }

  async readText(start: number, end: number): Promise<string> {
    this.signal?.throwIfAborted();
    const bytes = await this.file.read(
      start * UTF16_WIDTH,
      (end - start) * UTF16_WIDTH
    );
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const units = new Uint16Array(end - start);
    for (let i = 0; i < units.length; i++) {
      units[i] = view.getUint16(i * UTF16_WIDTH, true);
    }
    return String.fromCharCode(...units);
  }

  async copyTo(target: ScratchText, start: number, end: number): Promise<void> {
    for (let from = start; from < end; from += TEXT_BLOCK) {
      await target.appendText(
        await this.readText(from, Math.min(end, from + TEXT_BLOCK))
      );
    }
  }

  dispose(): Promise<void> {
    return this.file.dispose();
  }
}

let compiledRules: ReturnType<typeof compileTranscriptRules> | undefined;

async function* redactLargeLine(
  line: ScratchText,
  options: TranscriptStreamingOptions
): AsyncGenerator<Uint8Array> {
  let current = line;
  try {
    compiledRules ??= compileTranscriptRules();
    const programs = compiledRules;
    if (await passesPretest(programs.pretest, line, options)) {
      current = await applyRules(current, programs, options);
    }
    yield* utf8Chunks(current);
  } finally {
    try {
      await current.dispose();
    } finally {
      if (current !== line) {
        await line.dispose();
      }
    }
  }
}

async function applyRules(
  input: ScratchText,
  programs: ReturnType<typeof compileTranscriptRules>,
  options: TranscriptStreamingOptions
): Promise<ScratchText> {
  let current = input;
  let possible = await possiblePrograms(
    programs.rules.map(({ program }) => program),
    current,
    options.memory
  );
  try {
    for (const [index, { rule, program }] of programs.rules.entries()) {
      if (!possible.has(program)) {
        continue;
      }
      const replaced = await applyRule(
        current,
        program,
        rule.replacement,
        programs.pemEnd,
        options
      );
      if (replaced) {
        const previous = current;
        current = replaced;
        if (previous !== input) {
          await previous.dispose();
        }
        possible = await possiblePrograms(
          programs.rules.slice(index + 1).map((remaining) => remaining.program),
          current,
          options.memory
        );
      }
    }
    return current;
  } catch (error) {
    if (current !== input) {
      await current.dispose();
    }
    throw error;
  }
}

async function hasPattern(
  program: Program,
  input: TranscriptPatternInput,
  options: TranscriptStreamingOptions
): Promise<boolean> {
  if (!(await mightMatch(program, input, options.memory))) {
    return false;
  }
  const checkpoints = await options.openScratch();
  try {
    for await (const _match of matchTranscriptPattern(
      program,
      input,
      checkpoints,
      options.memory
    )) {
      return true;
    }
    return false;
  } finally {
    await checkpoints.dispose();
  }
}

async function passesPretest(
  program: Program,
  input: TranscriptPatternInput,
  options: TranscriptStreamingOptions
): Promise<boolean> {
  if (
    program.states.every(
      (state) =>
        state.kind !== "end" && state.kind !== "word" && state.kind !== "ahead"
    )
  ) {
    for (let from = 0; from < input.length; from += TEXT_BLOCK) {
      const text = await input.readText(
        from,
        Math.min(from + TEXT_BLOCK, input.length)
      );
      if (SECRET_PRETEST.test(text)) {
        return true;
      }
    }
  }
  return hasPattern(program, input, options);
}

async function applyRule(
  source: ScratchText,
  program: Program,
  replacement: readonly SecretReplacementPart[],
  pemEnd: Program,
  options: TranscriptStreamingOptions
): Promise<ScratchText | undefined> {
  const checkpoints = await options.openScratch();
  let target: ScratchText | undefined;
  try {
    try {
      let from = 0;
      for await (const match of matchTranscriptPattern(
        program,
        source,
        checkpoints,
        options.memory
      )) {
        target ??= new ScratchText(await options.openScratch(), options.signal);
        await source.copyTo(target, from, match.start);
        for (const part of replacement) {
          await appendReplacement(
            { source, target, match, pemEnd, options },
            part
          );
        }
        from = match.end;
      }
      if (target) {
        await source.copyTo(target, from, source.length);
      }
      return target;
    } catch (error) {
      await target?.dispose();
      throw error;
    }
  } finally {
    await checkpoints.dispose();
  }
}

type ReplacementContext = {
  source: ScratchText;
  target: ScratchText;
  match: TranscriptMatch;
  pemEnd: Program;
  options: TranscriptStreamingOptions;
};

async function appendReplacement(
  context: ReplacementContext,
  part: SecretReplacementPart
): Promise<void> {
  const { source, target, match, pemEnd, options } = context;
  if (typeof part === "string") {
    await target.appendText(part);
  } else if ("group" in part) {
    const start = match.captures[2 * part.group];
    const end = match.captures[2 * part.group + 1];
    if (start >= 0) {
      await source.copyTo(target, start, end);
    }
  } else if ("matchPrefix" in part) {
    await source.copyTo(target, match.start, match.start + part.matchPrefix);
  } else {
    const terminated = await hasPattern(
      pemEnd,
      {
        length: match.end - match.start,
        readText: (start, end) =>
          source.readText(match.start + start, match.start + end),
      },
      options
    );
    await target.appendText(pemReplacement(terminated));
  }
}

async function* utf8Chunks(input: ScratchText): AsyncGenerator<Uint8Array> {
  const encoder = new TextEncoder();
  let carry = "";
  for (let from = 0; from < input.length; from += TEXT_BLOCK) {
    const next = Math.min(input.length, from + TEXT_BLOCK);
    const text = carry + (await input.readText(from, next));
    const last = text.charCodeAt(text.length - 1);
    if (last >= 0xd8_00 && last <= 0xdb_ff && next < input.length) {
      carry = text.slice(-1);
      yield encoder.encode(text.slice(0, -1));
    } else {
      carry = "";
      yield encoder.encode(text);
    }
  }
}
