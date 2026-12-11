import { z } from "zod";
import {
  BoundaryKind,
  ContextOrigin,
  ContextRole,
  DiagnosticReason,
  Harness,
  type Position,
  RecordKind,
  type TranscriptRecord,
  UsageSource,
} from "./model.ts";
import { githubRepository } from "./pull-identity.ts";
import {
  flag,
  integer,
  items,
  object,
  str,
  structure,
  textContent,
} from "./transcript-fields.ts";
import { parseUnits, unfamiliarUsage } from "./usage-fields.ts";

type Fields = Record<string, unknown>;

export type CodexState = {
  cwd?: string;
  agentPaths?: Map<string, string>;
  executions?: Map<string, string | undefined>;
  nativeRequestId?: string;
  historyStart?: number;
  forkedFrom?: string;
  ambiguousForkNoted?: true;
  id?: string;
  model?: string;
  tier?: string;
};

export function* codexRecords(
  type: string,
  row: Fields,
  at: Position,
  state: CodexState
): Generator<TranscriptRecord> {
  const p = object(row.payload);
  if (type === "session_meta") {
    yield* session(p, at, state);
    return;
  }
  const cwd = str(p.cwd) ?? state.cwd;
  const position = {
    ...at,
    cwd,
    itemWatermark: integer(object(p.metadata).sampled_through_sequence),
  };
  switch (type) {
    case "turn_context":
      Object.assign(state, {
        cwd,
        model: str(p.model) ?? state.model,
        tier: str(p.service_tier) ?? state.tier,
      });
      break;
    case "token_usage_record":
      yield* responseUsage(p, position, state);
      break;
    case "compacted": {
      const ids = items(p.replacement_history).map((item) =>
        str(object(item).id)
      );
      yield {
        ...position,
        kind: RecordKind.Compact,
        retainedIds: ids.filter((id) => id !== undefined),
        retainedKnown: Array.isArray(p.replacement_history),
        responseId: str(p.compaction_response_id),
      };
      break;
    }
    case "response_item":
      if (nestedEnvelope.safeParse(row.payload).success) {
        yield* response(p, position, state);
      } else {
        yield {
          ...position,
          kind: RecordKind.Diagnostic,
          reason: DiagnosticReason.MalformedRecord,
        };
      }
      break;
    case "event_msg":
      if (nestedEnvelope.safeParse(row.payload).success) {
        yield* event(p, position, state);
      } else {
        yield {
          ...position,
          kind: RecordKind.Diagnostic,
          reason: DiagnosticReason.MalformedRecord,
        };
      }
      break;
    case "world_state":
    case "inter_agent_communication_metadata":
      break;
    default:
      yield {
        ...at,
        kind: RecordKind.Diagnostic,
        reason: DiagnosticReason.UnknownRecord,
      };
  }
}

export function inheritedCodexRecord(
  type: string,
  row: Fields,
  at: Position,
  state: CodexState
): boolean {
  if (type === "session_meta" || !state.forkedFrom) {
    return false;
  }
  const p = object(row.payload);
  const owner = str(p.thread_id ?? object(p.response).thread_id);
  return (
    owner === state.forkedFrom ||
    (state.historyStart !== undefined &&
      at.ordinal !== undefined &&
      at.ordinal < state.historyStart)
  );
}

export function unprovedForkBoundary(
  type: string,
  row: Fields,
  state: CodexState
): boolean {
  return (
    Boolean(state.forkedFrom) &&
    state.historyStart === undefined &&
    !state.ambiguousForkNoted &&
    type === "token_usage_record" &&
    !str(
      object(row.payload).thread_id ??
        object(object(row.payload).response).thread_id
    )
  );
}

function* session(
  p: Fields,
  at: Position,
  state: CodexState
): Generator<TranscriptRecord> {
  const id = str(p.id);
  if (!id || (state.id && state.id !== id)) {
    return;
  }
  const resumed = state.id === id;
  const spawn = object(object(object(p.source).subagent).thread_spawn);
  const parentId = str(p.parent_thread_id) ?? str(spawn.parent_thread_id);
  const forked = str(p.forked_from_id);
  Object.assign(state, {
    id,
    forkedFrom: forked ?? state.forkedFrom,
    cwd: str(p.cwd) ?? state.cwd,
    model: str(p.model) ?? state.model,
    historyStart:
      (forked ? integer(p.subagent_history_start_ordinal) : undefined) ??
      state.historyStart,
  });
  yield {
    ...at,
    cwd: state.cwd,
    id,
    sessionId:
      (str(spawn.parent_thread_id) && str(p.session_id ?? p.root_session_id)) ||
      id,
    parentId,
    resumed,
    kind: RecordKind.Thread,
    forkedFromId: parentId ? undefined : forked,
    historyStart: state.historyStart,
    repository: githubRepository(str(object(p.git).repository_url)),
  };
}

function* responseUsage(
  p: Fields,
  at: Position,
  state: CodexState
): Generator<TranscriptRecord> {
  const response = object(p.response);
  const usage =
    p.usage ??
    p.token_usage ??
    p.response_usage ??
    p.response_token_usage ??
    response.usage;
  const units = parseUnits(usage, Harness.Codex);
  const requestId = str(p.response_id) ?? str(response.id) ?? `line:${at.line}`;
  const unfamiliarUnits = unfamiliarUsage(usage);
  if (unfamiliarUnits) {
    yield {
      ...at,
      kind: RecordKind.Diagnostic,
      reason: DiagnosticReason.UnknownMeasuredUsage,
      requestId,
      unfamiliarUnits,
    };
  }
  if (!units) {
    yield {
      ...at,
      kind: RecordKind.Diagnostic,
      reason: DiagnosticReason.InvalidUsage,
    };
    return;
  }
  state.nativeRequestId = requestId;
  const reasoning = integer(object(usage).reasoning_output_tokens);
  const output = units.output;
  yield {
    ...at,
    kind: RecordKind.Usage,
    source: UsageSource.Response,
    units,
    id: state.nativeRequestId,
    cumulative: parseUnits(p.thread_token_usage, Harness.Codex),
    model: str(p.model) ?? str(response.model) ?? state.model,
    tier: str(p.service_tier) ?? state.tier,
    role: str(p.role) ?? str(p.request_kind),
    sampledThrough: integer(
      p.sampled_through_sequence ?? object(p.metadata).sampled_through_sequence
    ),
    reasoningOutputTokens:
      reasoning !== undefined && output !== undefined && reasoning <= output
        ? reasoning
        : undefined,
  };
}

function* response(
  p: Fields,
  at: Position,
  state: CodexState
): Generator<TranscriptRecord> {
  const id = str(p.call_id);
  switch (p.type) {
    case "message": {
      const role = messageRole(p.role);
      const text = textContent(p.content);
      if (text && role) {
        yield {
          ...at,
          id: str(p.id),
          kind: RecordKind.Context,
          role,
          origin: messageOrigin(p, role),
          text,
          requestId: str(p.response_id),
          turnComplete:
            role === ContextRole.Assistant && p.phase === "final_answer"
              ? true
              : undefined,
        };
      }
      break;
    }
    case "reasoning":
      if (str(p.encrypted_content)) {
        yield {
          ...at,
          kind: RecordKind.Diagnostic,
          reason: DiagnosticReason.EncryptedReasoning,
        };
      }
      break;
    case "compaction":
    case "web_search_call":
    case "ghost_snapshot":
      break;
    case "agent_message":
      yield* handback(p, at, state);
      break;
    case "function_call":
    case "custom_tool_call":
    case "local_shell_call":
    case "mcp_tool_call":
      yield call(p, at, state, id);
      break;
    case "function_call_output":
    case "custom_tool_call_output":
    case "mcp_tool_call_output":
      if (id) {
        state.executions?.delete(id);
        const output = object(p.output);
        yield {
          ...at,
          data: structure(str(p.output) ?? p.output),
          failed: flag(output.is_error) ?? flag(p.is_error),
          id,
          kind: RecordKind.Result,
          text: textContent(output.content ?? p.output),
        };
      }
      break;
    default:
      yield {
        ...at,
        kind: RecordKind.Diagnostic,
        reason: DiagnosticReason.UnknownNestedRecord,
      };
  }
}

function* event(
  p: Fields,
  at: Position,
  state: CodexState
): Generator<TranscriptRecord> {
  switch (p.type) {
    case "task_started":
    case "turn_started":
      yield {
        ...at,
        kind: RecordKind.Boundary,
        boundary: BoundaryKind.Turn,
        id: str(p.turn_id),
      };
      break;
    case "token_count":
      yield* counter(p, at, state);
      break;
    case "item_started":
    case "item_completed":
      if (!(state.id && p.thread_id) || p.thread_id === state.id) {
        yield* nested(p, at, state);
      }
      break;
    case "task_complete":
    case "turn_aborted":
    case "agent_message":
    case "user_message":
    case "agent_reasoning":
    case "agent_reasoning_raw_content":
    case "context_compacted":
      break;
    default:
      yield {
        ...at,
        kind: RecordKind.Diagnostic,
        reason: DiagnosticReason.UnknownNestedRecord,
      };
  }
}

function* counter(
  p: Fields,
  at: Position,
  state: CodexState
): Generator<TranscriptRecord> {
  const info = object(p.info ?? p.token_count_info);
  const cumulative = parseUnits(
    info.total_token_usage ?? info.totalTokenUsage,
    Harness.Codex
  );
  const last = parseUnits(
    info.last_token_usage ?? info.lastTokenUsage,
    Harness.Codex
  );
  if (cumulative || last) {
    const owner = str(p.response_id ?? info.response_id);
    const counterEvidenceKey =
      !owner && at.time && cumulative
        ? JSON.stringify([at.time, cumulative, last])
        : undefined;
    const requestId = str(p.response_id ?? info.response_id);
    yield {
      ...at,
      kind: RecordKind.Usage,
      source: UsageSource.Counter,
      counterEvidenceKey,
      cumulative,
      measuredCounterId: requestId ? true : undefined,
      id: requestId ?? `counter:${at.line}`,
      model: str(info.model) ?? str(p.model) ?? state.model,
      tier: str(p.service_tier) ?? state.tier,
      units: last ?? {},
    };
  } else if (info.total_token_usage || info.last_token_usage) {
    yield {
      ...at,
      kind: RecordKind.Diagnostic,
      reason: DiagnosticReason.InvalidUsage,
    };
  }
}

function* nested(
  p: Fields,
  at: Position,
  state: CodexState
): Generator<TranscriptRecord> {
  const item = object(p.item);
  const id = str(item.id) ?? str(item.call_id);
  const name = str(item.type);
  const executionItem =
    name === "CommandExecution" || name === "command_execution";
  const wrapper = activeExecution(state.executions, executionItem, item);
  if (name === "SubAgentActivity") {
    rememberAgent(state, item);
    if (item.kind !== "started" || !wrapper) {
      return;
    }
  }
  if (!(id && name && executionKinds.has(name))) {
    return;
  }
  const position = {
    ...at,
    cwd: str(item.cwd) ?? at.cwd,
    itemWatermark:
      integer(object(item.metadata).sampled_through_sequence) ??
      at.itemWatermark,
  };
  const nestedIn = str(item.parent_call_id) ?? str(p.call_id) ?? wrapper;
  const requestId =
    str(p.response_id) ??
    (position.itemWatermark === undefined ? state.nativeRequestId : undefined);
  yield {
    ...position,
    args: nestedArguments(item, name, executionItem),
    id,
    executionItem,
    kind: RecordKind.Call,
    name: nestedToolName(item, name),
    nestedIn,
    requestId,
  };
  if (p.type === "item_completed") {
    const result = object(item.result);
    yield {
      ...position,
      data: { ...item, ...result },
      id,
      kind: RecordKind.Result,
      text: textContent(
        item.aggregated_output ?? item.output ?? result.content
      ),
      failed:
        flag(result.isError) ||
        item.status === "failed" ||
        item.status === "declined" ||
        (integer(item.exit_code) ?? 0) > 0,
    };
  }
}

function nestedArguments(
  item: Fields,
  name: string,
  execution: boolean
): Fields {
  if (execution) {
    return { command: item.command, workdir: item.cwd };
  }
  if (name === "McpToolCall" && item.arguments !== undefined) {
    return structure(item.arguments);
  }
  return { ...item, ...structure(item.arguments) };
}

function messageOrigin(
  p: Fields,
  role: ContextRole
): ContextOrigin | undefined {
  if (role === ContextRole.Human) {
    return str(object(p.origin).kind) === "human" || p.source === "human"
      ? ContextOrigin.ExplicitHuman
      : ContextOrigin.InferredHuman;
  }
}

const nestedEnvelope = z.object({
  type: z.string().min(1),
  response_id: z.string().nullish(),
  call_id: z.string().nullish(),
  metadata: z
    .object({
      sampled_through_sequence: z.number().int().nonnegative().nullish(),
    })
    .nullish(),
});

function messageRole(role: unknown): ContextRole | undefined {
  switch (role) {
    case "assistant":
      return ContextRole.Assistant;
    case "user":
      return ContextRole.Human;
    case "developer":
    case "system":
      return ContextRole.Setup;
    default:
      return undefined;
  }
}

const executionKinds = new Set([
  "CommandExecution",
  "FileChange",
  "McpToolCall",
  "CollabAgentToolCall",
  "SubAgentActivity",
  "command_execution",
  "file_change",
  "mcp_tool_call",
]);
const connectorNamespace = /^mcp__codex_apps__github_?$/;
const executionWrappers = new Set(["exec", "exec_command"]);

function activeExecution(
  executions: ReadonlyMap<string, string | undefined> | undefined,
  commandItem: boolean,
  item: Fields
): string | undefined {
  if (!executions?.size) {
    return;
  }
  if (!commandItem) {
    return executions.size === 1 ? executions.keys().next().value : undefined;
  }
  const argv = items(item.command);
  const command =
    str(item.command) ??
    (argv.length === 3 && (argv[1] === "-c" || argv[1] === "-lc")
      ? str(argv[2])
      : undefined);
  if (command) {
    const matching = [...executions].filter(([, target]) => target === command);
    return matching.length === 1 ? matching[0]?.[0] : undefined;
  }
  if (executions.size === 1) {
    const [id, original] = executions.entries().next().value ?? [];
    return original === undefined ? id : undefined;
  }
}

function call(
  p: Fields,
  at: Position,
  state: CodexState,
  id: string | undefined
): TranscriptRecord {
  const bare = str(p.name) ?? str(p.type) ?? "tool";
  const name =
    connectorNamespace.test(str(p.namespace) ?? "") && bare.startsWith("_")
      ? `mcp__codex_apps__github${bare}`
      : bare;
  const value = p.arguments ?? p.input ?? p.action;
  const args = structure(value);
  if (id && executionWrappers.has(name)) {
    state.executions ??= new Map();
    state.executions.set(id, str(args.command ?? args.cmd));
  }
  const raw = str(value);
  if (raw && !Object.keys(args).length) {
    args.raw = raw;
  }
  return {
    ...at,
    args,
    id: id ?? str(p.id) ?? `line:${at.line}`,
    kind: RecordKind.Call,
    name,
    requestId: str(p.response_id),
  };
}

function nestedToolName(item: Fields, fallback: string): string {
  const tool = str(item.name) ?? str(item.tool);
  const server = str(item.server);
  if (server === "codex_apps" && tool?.startsWith("github.")) {
    return `mcp__codex_apps__${tool.replace(".", "_")}`;
  }
  return server && tool ? `mcp__${server}__${tool}` : (tool ?? fallback);
}

function* handback(
  payload: Fields,
  at: Position,
  state: CodexState
): Generator<TranscriptRecord> {
  const author = str(payload.author ?? payload.sender_thread_id);
  const threadRef = author
    ? (state.agentPaths?.get(author) ??
      threadRefPattern.exec(author)?.[0] ??
      (agentPathPattern.test(author) ? author : undefined))
    : undefined;
  const text = textContent(payload.content);
  if (threadRef && text) {
    yield {
      ...at,
      id: str(payload.id),
      role: ContextRole.Handback,
      kind: RecordKind.Context,
      text,
      threadRef,
    };
  }
}

const threadRefPattern = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function rememberAgent(state: CodexState, item: Fields): void {
  const path = str(item.agent_path);
  const id = str(item.agent_thread_id);
  if (path && id && agentPathPattern.test(path) && threadRefPattern.test(id)) {
    state.agentPaths ??= new Map();
    state.agentPaths.set(path, id);
  }
}

const agentPathPattern = /^\/[\w./-]{1,200}$/;
