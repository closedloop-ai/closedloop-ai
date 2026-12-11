import { basename } from "node:path";
import { z } from "zod";
import { type AgentIdentity, claudeAgent } from "./claude-agent.ts";
import { ClaudeLineage, type Replay } from "./claude-lineage.ts";
import { claudeRecords } from "./claude-reader.ts";
import {
  type CodexState,
  codexRecords,
  inheritedCodexRecord,
  unprovedForkBoundary,
} from "./codex-reader.ts";
import { HookRewriteHold } from "./hook-rewrite.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import { LineFramer } from "./line-framer.ts";
import {
  DiagnosticReason,
  Harness,
  type Position,
  RecordKind,
  type TranscriptRecord,
} from "./model.ts";
import { type CaptureExtent, rawLines } from "./raw-lines.ts";
import type { SegmentTape } from "./segment-tape.ts";
import {
  decode,
  envelope,
  location,
  object,
  str,
} from "./transcript-fields.ts";

export type ReaderOptions = {
  harness?: Harness;
  byteLimit?: number;
  onExtent?: (extent: CaptureExtent) => void;
  claudeLineage?: ClaudeLineage;
  claudeAgent?: AgentIdentity;
  claudeReplay?: Replay;
  path?: string;
  segmentTape?: SegmentTape;
};

export class TranscriptCursor {
  private readonly options: ReaderOptions;
  private readonly framer = new LineFramer();
  private readonly codex: CodexState = {};
  private line = 0;
  private harness?: Harness;
  private claudeThread?: string;
  private cwd?: string;
  private readonly hold = receiptFeatures.hookRewrite
    ? new HookRewriteHold()
    : undefined;

  constructor(options: ReaderOptions = {}) {
    this.options = options;
    this.harness = options.harness;
  }

  *append(chunk: Uint8Array): Generator<TranscriptRecord> {
    for (const line of this.framer.append(chunk)) {
      yield* this.completeLine(line);
    }
  }

  *finish(): Generator<TranscriptRecord> {
    const tail = this.framer.flush();
    if (tail) {
      yield* this.completeLine(tail);
    }
    yield* this.release();
  }

  *release(): Generator<TranscriptRecord> {
    for (const held of this.hold?.release() ?? []) {
      yield* this.claudeRow(held.row, held.line);
    }
  }

  *completeLine(raw: string): Generator<TranscriptRecord> {
    this.line += 1;
    if (!raw.trim()) {
      return;
    }
    const decoded = decode(raw);
    const row = envelope.safeParse(decoded).data;
    if (!row) {
      yield* this.release();
      this.options.segmentTape?.boundary(this.line);
      yield {
        kind: RecordKind.Diagnostic,
        line: this.line,
        reason:
          decoded === undefined
            ? DiagnosticReason.MalformedJson
            : DiagnosticReason.MalformedRecord,
      };
      return;
    }
    this.harness ??= identify(row.type, row.fields);
    if (!this.harness) {
      yield {
        kind: RecordKind.Diagnostic,
        line: this.line,
        reason: DiagnosticReason.UnknownRecord,
      };
      return;
    }
    if (this.harness === Harness.Codex) {
      yield* this.codexOwnedRecords(
        row.type,
        row.fields,
        location(row.fields, this.line, this.cwd)
      );
      return;
    }
    if (!this.hold) {
      yield* this.claudeRow(row, this.line);
      return;
    }
    for (const held of this.hold.accept(row, this.line)) {
      yield* this.claudeRow(held.row, held.line);
    }
  }

  private *claudeRow(
    row: { type: string; fields: Record<string, unknown> },
    line: number
  ): Generator<TranscriptRecord> {
    const at = location(row.fields, line, this.cwd);
    if (inheritedClaudeRecord(row.fields, this.options.claudeReplay)) {
      return;
    }
    this.options.segmentTape?.observe(row.type, row.fields, line);
    const id =
      str(row.fields.sessionId ?? row.fields.session_id) ?? this.claudeThread;
    const explicitStart = isSessionStart(row.type, row.fields);
    this.cwd = at.cwd;
    if (id && (!this.claudeThread || explicitStart)) {
      const resumed = this.claudeThread !== undefined;
      this.claudeThread = id;
      yield {
        ...at,
        kind: RecordKind.Thread,
        ...(this.options.claudeAgent ?? { id, sessionId: id }),
        forkedFromId: this.options.claudeReplay?.parentId,
        resumed,
      };
    }
    if (explicitStart) {
      return;
    }
    yield* withRawStamp(claudeRecords(row.type, row.fields, at), at);
  }

  private *codexOwnedRecords(
    type: string,
    fields: Record<string, unknown>,
    at: Position
  ): Generator<TranscriptRecord> {
    if (inheritedCodexRecord(type, fields, at, this.codex)) {
      return;
    }
    if (unprovedForkBoundary(type, fields, this.codex)) {
      this.codex.ambiguousForkNoted = true;
      yield {
        ...at,
        kind: RecordKind.Diagnostic,
        reason: DiagnosticReason.AmbiguousForkOwnership,
      };
    }
    this.options.segmentTape?.observe(type, fields, this.line);
    for (const record of withRawStamp(
      codexRecords(type, fields, at, this.codex),
      at
    )) {
      if (type === "event_msg") {
        this.options.segmentTape?.observeNative(record);
      }
      yield record;
    }
  }
}

export async function* readLines(
  lines: AsyncIterable<string> | Iterable<string>,
  options: ReaderOptions = {}
): AsyncGenerator<TranscriptRecord> {
  const cursor = new TranscriptCursor(options);
  for await (const line of lines) {
    yield* cursor.completeLine(line);
  }
  yield* cursor.release();
}

export async function* readTranscript(
  path: string,
  options: Omit<ReaderOptions, "path"> = {}
): AsyncGenerator<TranscriptRecord> {
  const isClaude =
    options.harness === Harness.Claude ||
    (options.harness === undefined &&
      !basename(path).startsWith("rollout-") &&
      !path.endsWith(".zst"));
  const lineage = options.claudeLineage ?? new ClaudeLineage();
  const claudeReplay = isClaude ? await lineage.copies(path) : undefined;
  const agent = isClaude ? await claudeAgent(path) : undefined;
  const cursor = new TranscriptCursor({
    ...options,
    path,
    claudeReplay,
    claudeAgent: agent,
  });
  let line = 0;
  try {
    for await (const raw of rawLines(
      path,
      options.byteLimit,
      options.onExtent
    )) {
      line += 1;
      yield* cursor.completeLine(raw);
    }
    yield* cursor.release();
  } catch (cause) {
    if (
      !(path.endsWith(".zst") && incompleteCompression.safeParse(cause).success)
    ) {
      throw cause;
    }
    yield* cursor.release();
    options.segmentTape?.boundary(line + 1);
    yield {
      kind: RecordKind.Diagnostic,
      reason: DiagnosticReason.TruncatedCompression,
      line: line + 1,
    };
  }
}

export async function detectTranscriptHarness(
  path: string,
  byteLimit?: number
): Promise<Harness | undefined> {
  let count = 0;
  try {
    for await (const raw of rawLines(path, byteLimit)) {
      const row = envelope.safeParse(decode(raw)).data;
      const harness = row ? identify(row.type, row.fields) : undefined;
      if (harness) {
        return harness;
      }
      count += 1;
      if (count >= 200) {
        return;
      }
    }
  } catch {
    return;
  }
}

function* withRawStamp(
  records: Iterable<TranscriptRecord>,
  at: Position
): Generator<TranscriptRecord> {
  let sawRecord = false;
  for (const record of records) {
    sawRecord = true;
    yield record;
  }
  if (!sawRecord && at.time) {
    yield { ...at, kind: RecordKind.Timestamp };
  }
}

function identify(
  type: string,
  fields: Record<string, unknown>
): Harness | undefined {
  if (
    codexTypes.has(type) ||
    (type === "summary" && fields.payload !== undefined)
  ) {
    return Harness.Codex;
  }
  if (claudeTypes.has(type)) {
    return Harness.Claude;
  }
}

function inheritedClaudeRecord(
  fields: Record<string, unknown>,
  replay?: Replay
): boolean {
  const uuid = str(fields.uuid);
  const fork = object(fields.forkedFrom);
  return Boolean(
    (uuid && replay?.entries.has(uuid)) ||
      (str(fork.sessionId) && str(fork.messageUuid))
  );
}

function isSessionStart(
  type: string,
  fields: Record<string, unknown>
): boolean {
  return (
    type === "session_start" ||
    type === "session-start" ||
    (type === "system" && fields.subtype === "session_start")
  );
}

const codexTypes = new Set([
  "session_meta",
  "response_item",
  "event_msg",
  "turn_context",
  "token_usage_record",
  "compacted",
]);

const incompleteCompression = z.object({ code: z.literal("Z_BUF_ERROR") });

const claudeTypes = new Set([
  "assistant",
  "user",
  "system",
  "attachment",
  "api-request",
  "api_request",
  "api-request-blob",
  "api-request-shape",
  "queue-operation",
  "file-history-snapshot",
  "session_start",
  "session-start",
  "progress",
  "summary",
]);
