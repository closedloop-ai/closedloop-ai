import type { ParsedTranscriptSession } from "@repo/app/shared/lib/session-trace/parsed-transcript";
import { parseClaudeTranscript } from "@repo/lib/harness/claude/parse-claude";
import { parseCodexRollout } from "@repo/lib/harness/codex/parse-codex";
import { parseOpenCodeTranscript } from "@repo/lib/harness/opencode/parse-opencode";
import type { TranscriptEntryObserver } from "@repo/lib/harness/transcript-entry-observer";
import { isRecord } from "@repo/lib/harness/type-guards";
import {
  createNormalizedSession,
  Harness,
  type NormalizedApiError,
  type NormalizedMessage,
  type NormalizedPlan,
  type NormalizedSession,
  type NormalizedSkillUse,
  type NormalizedSubagent,
  type NormalizedToolResultError,
  type NormalizedToolUse,
} from "@repo/lib/harness/types";
import { redactSecrets } from "@repo/lib/security/redact-secrets";
import {
  bufferedByteLines,
  bufferedTextLines,
  type TranscriptLine,
  TranscriptLineReader,
} from "./transcript-line-reader";

export function isCloudParseableHarness(harness: string): boolean {
  const normalized = harness.toLowerCase();
  return (
    normalized === Harness.Claude ||
    normalized === Harness.Codex ||
    normalized === Harness.OpenCode
  );
}

export class TranscriptFetchError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "TranscriptFetchError";
    this.status = status;
  }
}

export class TranscriptParseError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "TranscriptParseError";
  }
}

class TranscriptStreamReadError extends Error {
  readonly original: unknown;
  constructor(original: unknown) {
    super("Transcript download stream failed.");
    this.name = "TranscriptStreamReadError";
    this.original = original;
  }
}

type StreamReadState = { error?: { value: unknown } };

export type TranscriptDownloadProgress = {
  loaded: number;
  total: number | null;
};

export async function fetchAndParseTranscript(input: {
  url: string;
  sessionId: string;
  harness: string;
  signal?: AbortSignal;
  onProgress?: (progress: TranscriptDownloadProgress) => void;
}): Promise<ParsedTranscriptSession | null> {
  if (!isCloudParseableHarness(input.harness)) {
    return null;
  }
  const response = await fetch(
    input.url,
    input.signal ? { signal: input.signal } : undefined
  );
  if (!response.ok) {
    throw new TranscriptFetchError(
      response.status,
      `Failed to fetch transcript (HTTP ${response.status}).`
    );
  }
  const body = response.body;
  const readState: StreamReadState = {};
  const session = await parseHarnessLines({
    harness: input.harness,
    sessionId: input.sessionId,
    lines: body
      ? streamResponseLines(response, body, input.onProgress, readState)
      : bufferedByteLines(new Uint8Array(await response.arrayBuffer())),
  });
  if (readState.error) {
    throw readState.error.value;
  }
  return session;
}

export function parseTranscriptText(input: {
  harness: string;
  sessionId: string;
  text: string;
}): Promise<ParsedTranscriptSession | null> {
  return parseHarnessLines({
    harness: input.harness,
    sessionId: input.sessionId,
    lines: bufferedTextLines(input.text),
  });
}

async function parseHarnessLines(input: {
  harness: string;
  sessionId: string;
  lines: AsyncIterable<TranscriptLine> | Iterable<TranscriptLine>;
}): Promise<ParsedTranscriptSession | null> {
  const normalized = input.harness.toLowerCase();
  const positions = createTranscriptPositions();
  const lines = positions.read(input.lines);
  const options = {
    sessionId: input.sessionId,
    onEntries: positions.onEntries,
  };
  try {
    let session: NormalizedSession | null;
    if (normalized === Harness.Codex) {
      session = await parseCodexRollout(lines, options);
    } else if (normalized === Harness.Claude) {
      session = await parseClaudeTranscript(lines, options);
    } else if (normalized === Harness.OpenCode) {
      session = await parseOpenCodeTranscript(lines, {
        ...options,
        allowMissingHeader: () => positions.skippedEntries[0]?.lineNumber === 1,
      });
    } else {
      session = null;
    }
    if (positions.skippedEntries.length > 0) {
      const parsed =
        session ?? createNormalizedSession({ sessionId: input.sessionId });
      return {
        ...redactNormalizedSession(parsed),
        skippedEntries: positions.skippedEntries,
        sourceSections: positions.sections(parsed),
      };
    }
    return session ? redactNormalizedSession(session) : null;
  } catch (error) {
    if (error instanceof TranscriptStreamReadError) {
      throw error.original;
    }
    throw new TranscriptParseError(
      error instanceof Error
        ? `Failed to parse the archived transcript: ${error.message}`
        : "Failed to parse the archived transcript.",
      { cause: error }
    );
  }
}

function redactNormalizedSession(
  session: NormalizedSession
): NormalizedSession {
  return {
    ...session,
    messages: session.messages.map(redactMessage),
    toolUses: session.toolUses.map(redactToolUse),
    subagents: session.subagents?.map(redactSubagent),
    plans: session.plans?.map(redactPlan),
    apiErrors: session.apiErrors.map(redactApiError),
    toolResultErrors: session.toolResultErrors.map(redactToolResultError),
    skills: session.skills.map(redactSkillUse),
  };
}

function redactMessage(message: NormalizedMessage): NormalizedMessage {
  return {
    ...message,
    text: redactRequiredNullableString(message.text),
    model: redactNullableString(message.model),
  };
}

function redactToolUse(toolUse: NormalizedToolUse): NormalizedToolUse {
  const redacted: NormalizedToolUse = {
    ...toolUse,
    name: redactSecrets(toolUse.name),
    gitBranch: redactNullableString(toolUse.gitBranch),
  };
  if (toolUse.mcpServer !== undefined) {
    redacted.mcpServer = redactSecrets(toolUse.mcpServer);
  }
  if (toolUse.mcpMethod !== undefined) {
    redacted.mcpMethod = redactSecrets(toolUse.mcpMethod);
  }
  if (toolUse.skillName !== undefined) {
    redacted.skillName = redactSecrets(toolUse.skillName);
  }
  if (toolUse.input !== undefined) {
    redacted.input = redactUnknownStrings(toolUse.input);
  }
  if (toolUse.output !== undefined) {
    redacted.output = redactUnknownStrings(toolUse.output);
  }
  return redacted;
}

function redactSubagent(subagent: NormalizedSubagent): NormalizedSubagent {
  return {
    ...subagent,
    name: redactSecrets(subagent.name),
    type: redactNullableString(subagent.type),
    task: redactNullableString(subagent.task),
    status: redactNullableString(subagent.status),
    toolUses: subagent.toolUses?.map(redactToolUse),
    metadata: subagent.metadata
      ? redactRecordStrings(subagent.metadata)
      : subagent.metadata,
  };
}

function redactSkillUse(skillUse: NormalizedSkillUse): NormalizedSkillUse {
  return {
    ...skillUse,
    name: redactSecrets(skillUse.name),
  };
}

function redactPlan(plan: NormalizedPlan): NormalizedPlan {
  return {
    ...plan,
    source: redactNullableString(plan.source),
    content: redactNullableString(plan.content),
  };
}

function redactApiError(error: NormalizedApiError): NormalizedApiError {
  return {
    ...error,
    type: redactNullableString(error.type),
    message: redactNullableString(error.message),
  };
}

function redactToolResultError(
  error: NormalizedToolResultError
): NormalizedToolResultError {
  return {
    ...error,
    content: redactNullableString(error.content),
  };
}

function redactNullableString(value: string | null | undefined): typeof value {
  return typeof value === "string" ? redactSecrets(value) : value;
}

function redactRequiredNullableString(value: string | null): string | null {
  return typeof value === "string" ? redactSecrets(value) : value;
}

function redactUnknownStrings(value: unknown): unknown {
  if (typeof value === "string") {
    return redactSecrets(value);
  }
  if (Array.isArray(value)) {
    return value.map(redactUnknownStrings);
  }
  if (isRecord(value)) {
    return redactRecordStrings(value);
  }
  return value;
}

function redactRecordStrings(
  value: Record<string, unknown>
): Record<string, unknown> {
  const redacted: Record<string, unknown> = Object.create(null);
  for (const [key, entry] of Object.entries(value)) {
    redacted[key] = redactUnknownStrings(entry);
  }
  return { ...redacted };
}

async function* streamResponseLines(
  response: Response,
  body: ReadableStream<Uint8Array>,
  onProgress: ((progress: TranscriptDownloadProgress) => void) | undefined,
  readState: StreamReadState
): AsyncGenerator<TranscriptLine> {
  const total = resolveDownloadTotal(response);
  const reader = body.getReader();
  const lines = new TranscriptLineReader();
  let loaded = 0;
  onProgress?.({ loaded, total });
  try {
    for (;;) {
      let result: ReadableStreamReadResult<Uint8Array>;
      try {
        result = await reader.read();
      } catch (error) {
        readState.error = { value: error };
        throw new TranscriptStreamReadError(error);
      }
      if (result.done) {
        break;
      }
      loaded += result.value.byteLength;
      yield* lines.splitChunkLines(result.value);
      onProgress?.({ loaded, total });
    }
    onProgress?.({
      loaded,
      total: total != null && loaded >= total ? total : loaded,
    });
    yield* lines.finish();
  } finally {
    reader.releaseLock();
  }
}

function resolveDownloadTotal(response: Response): number | null {
  if (response.headers.get("Content-Encoding")) {
    return null;
  }
  return parseContentLength(response.headers.get("Content-Length"));
}

function parseContentLength(header: string | null): number | null {
  if (!header) {
    return null;
  }
  const total = Number.parseInt(header, 10);
  return Number.isFinite(total) && total > 0 ? total : null;
}

function createTranscriptPositions() {
  const skippedEntries: { lineNumber: number }[] = [];
  const sections = new WeakMap<object, number>();
  const agents = new Map<string, number>();
  let messageCount = 0;
  let toolCount = 0;
  let agentCount = 0;
  let agentIterator: MapIterator<NormalizedSubagent> | undefined;
  const onEntries: TranscriptEntryObserver = ({
    messages,
    toolUses,
    subagents,
  }) => {
    const section = skippedEntries.length;
    if (section > 0) {
      for (let index = messageCount; index < messages.length; index++) {
        sections.set(messages[index], section);
      }
      for (let index = toolCount; index < toolUses.length; index++) {
        sections.set(toolUses[index], section);
      }
    }
    if (subagents) {
      agentIterator ??= subagents.values();
      for (; agentCount < subagents.size; agentCount++) {
        const { value: agent } = agentIterator.next();
        if (agent && section > 0) {
          agents.set(agent.id, section);
        }
      }
    }
    messageCount = messages.length;
    toolCount = toolUses.length;
  };

  return {
    skippedEntries,
    onEntries,
    async *read(
      lines: AsyncIterable<TranscriptLine> | Iterable<TranscriptLine>
    ) {
      for await (const line of lines) {
        if (typeof line === "string") {
          yield line;
        } else {
          skippedEntries.push(line);
        }
      }
    },
    sections(session: NormalizedSession) {
      return {
        messages: session.messages.map((message) => sections.get(message) ?? 0),
        tools: session.toolUses.map((tool) => sections.get(tool) ?? 0),
        subagents: (session.subagents ?? []).map(
          (agent) => agents.get(agent.id) ?? 0
        ),
      };
    },
  };
}
