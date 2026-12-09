import {
  BoundaryKind,
  ContextOrigin,
  ContextRole,
  DiagnosticReason,
  Harness,
  type Position,
  RecordKind,
  TokenKind,
  type TranscriptRecord,
  type Units,
  UsageSource,
} from "./model.ts";
import {
  flag,
  integer,
  items,
  object,
  str,
  textContent,
} from "./transcript-fields.ts";
import { parseUnits, unfamiliarUsage } from "./usage-fields.ts";

type Fields = Record<string, unknown>;

export function* claudeRecords(
  type: string,
  row: Fields,
  at: Position
): Generator<TranscriptRecord> {
  const message = object(row.message);
  const parentRecordId = str(row.parentUuid);
  switch (type) {
    case "assistant":
      yield* assistant(row, message, at);
      break;
    case "user":
      yield* user(row, message, at);
      break;
    case "attachment":
      yield* attachmentRecords(row, at);
      yield* materialAnchor(row, at);
      break;
    case "system":
      yield* materialAnchor(row, at);
      if (row.subtype === "compact_boundary") {
        const preserved = object(object(row.compactMetadata).preservedMessages);
        yield {
          ...at,
          kind: RecordKind.Compact,
          logicalParent: str(row.logicalParentUuid) ?? parentRecordId,
          recordId: str(row.uuid),
          retainedIds: [
            ...items(preserved.uuids).map(str),
            str(preserved.headUuid),
            str(preserved.tailUuid),
          ].filter(isPresent),
        };
      }
      break;
    case "api-request":
    case "api_request": {
      const messages = items(
        row.tail ?? row.messages ?? object(row.request).messages
      );
      yield {
        ...at,
        kind: RecordKind.Boundary,
        baseId: str(row.base),
        keep: integer(row.keep),
        boundary: BoundaryKind.RequestLog,
        id: str(row.requestId) ?? str(row.id),
        shape: str(row.shapeHash),
        retainedIds: messages
          .map((m) => str(m) ?? str(object(m).uuid) ?? str(object(m).id))
          .filter(isPresent),
      };
      break;
    }
    case "api-request-shape":
      yield* setupSchema(row, at);
      break;
    case "api-request-blob":
    case "queue-operation":
    case "progress":
    case "file-history-snapshot":
    case "message-replacement":
    case "summary":
    case "custom-title":
    case "agent-name":
    case "agent-setting":
    case "pr-link":
    case "last-prompt":
    case "permission-mode":
      break;
    default:
      yield {
        ...at,
        kind: RecordKind.Diagnostic,
        reason: DiagnosticReason.UnknownRecord,
      };
  }
}

function* assistant(
  row: Fields,
  message: Fields,
  at: Position
): Generator<TranscriptRecord> {
  const model = str(message.model);
  if (model === "<synthetic>" || flag(row.isApiErrorMessage)) {
    return;
  }
  const requestId =
    str(message.id) ?? str(row.requestId) ?? str(row.uuid) ?? `line:${at.line}`;
  const rawUsage = object(message.usage);
  const units = parseUnits(rawUsage, Harness.Claude);
  if (units) {
    yield {
      ...at,
      id: requestId,
      kind: RecordKind.Usage,
      model,
      recordId: str(row.uuid),
      requestLogId: str(row.requestRef) ?? str(row.requestId),
      passes: messagePasses(rawUsage, units),
      parentRecordId: str(row.parentUuid),
      source: UsageSource.Assistant,
      tier: str(rawUsage.speed) ?? str(rawUsage.service_tier),
      speed: str(rawUsage.speed),
      serviceTier: str(rawUsage.service_tier),
      units,
    };
  } else {
    yield* missingMainUsage(at, requestId);
  }

  yield* unfamiliarMeasurement(rawUsage, requestId, at);
  yield* advisorRecords(rawUsage, requestId, at);

  const content = items(message.content);
  for (const [index, value] of content.entries()) {
    const block = object(value);
    const name = str(block.name);
    if (
      (block.type === "tool_use" || block.type === "server_tool_use") &&
      name
    ) {
      yield {
        ...at,
        args: object(block.input),
        id: str(block.id) ?? `${requestId}:call:${index}`,
        kind: RecordKind.Call,
        name,
        parentRecordId: str(row.parentUuid),
        recordId: str(row.uuid),
        requestId,
      };
    }
    const text = str(block.text);
    if (block.type === "text" && text) {
      yield {
        ...at,
        kind: RecordKind.Context,
        requestId,
        role: ContextRole.Assistant,
        id: str(row.uuid),
        parentRecordId: str(row.parentUuid),
        text,
        turnComplete:
          message.stop_reason === "end_turn" && content.length === 1
            ? true
            : undefined,
      };
    }
  }
}

function* missingMainUsage(
  at: Position,
  requestId: string
): Generator<TranscriptRecord> {
  if (requestId !== `line:${at.line}`) {
    yield { ...at, kind: RecordKind.Timestamp, assistantRequest: requestId };
  }
  yield {
    ...at,
    kind: RecordKind.Diagnostic,
    reason: DiagnosticReason.InvalidUsage,
  };
}

function* user(
  row: Fields,
  message: Fields,
  at: Position
): Generator<TranscriptRecord> {
  if (flag(row.isCompactSummary)) {
    const summary = textContent(message.content);
    if (summary) {
      yield {
        ...at,
        text: summary,
        kind: RecordKind.Context,
        role: ContextRole.Summary,
      };
    }
    return;
  }
  const blocks = items(message.content).map(object);
  const results = blocks.filter((block) => block.type === "tool_result");
  for (const block of results) {
    const id = str(block.tool_use_id);
    if (id) {
      yield {
        ...at,
        data: results.length === 1 ? object(row.toolUseResult) : {},
        failed: flag(block.is_error),
        id,
        kind: RecordKind.Result,
        recordId: str(row.uuid),
        parentRecordId: str(row.parentUuid),
        savedText: results.length === 1 ? str(row.toolUseResult) : undefined,
        sourceRecordId: str(row.sourceToolAssistantUUID),
        text: textContent(block.content),
      };
    }
  }
  const text = textContent(message.content);
  if (text.trim()) {
    yield {
      ...at,
      id: str(row.uuid),
      kind: RecordKind.Context,
      parentRecordId: str(row.parentUuid),
      origin:
        str(object(row.origin).kind) === "human"
          ? ContextOrigin.ExplicitHuman
          : ContextOrigin.InferredHuman,
      role: userRole(row, text, results.length),
      report: results.length ? undefined : peerReport(row.origin),
      text,
    };
  }
}

function* materialAnchor(
  row: Fields,
  at: Position
): Generator<TranscriptRecord> {
  const id = str(row.uuid);
  const parent = str(row.parentUuid);
  if (id && parent) {
    yield {
      ...at,
      id,
      parentRecordId: parent,
      kind: RecordKind.Context,
      role: ContextRole.Injected,
      materialAnchor: true,
      text: "",
    };
  }
}

function isPresent(value: string | undefined): value is string {
  return value !== undefined;
}

function* attachmentRecords(
  row: Fields,
  at: Position
): Generator<TranscriptRecord> {
  const attachment = object(row.attachment);
  if (
    attachment.type === "task_notification" &&
    attachment.status === "completed"
  ) {
    const taskId = str(attachment.taskId ?? attachment.task_id);
    if (taskId) {
      yield {
        ...at,
        kind: RecordKind.BackgroundEnd,
        path: str(attachment.outputFile ?? attachment.output_file),
        taskId,
      };
    }
    return;
  }
  const report = peerReport(attachment.origin);
  if (attachment.type === "queued_command" && report) {
    yield {
      ...at,
      id: str(row.uuid),
      parentRecordId: str(row.parentUuid),
      kind: RecordKind.Context,
      role: ContextRole.Injected,
      report,
      text: "",
    };
    return;
  }
  const origin = str(object(attachment.origin).kind);
  if (
    attachment.type !== "queued_command" ||
    (origin !== "human" && origin !== "coordinator")
  ) {
    return;
  }
  const text = textContent(attachment.prompt ?? attachment.content);
  if (text) {
    yield { ...at, kind: RecordKind.Context, role: ContextRole.Human, text };
  }
}

function peerReport(
  input: unknown
): { text: string; worker: string } | undefined {
  const origin = object(input);
  const worker = str(origin.senderTaskId);
  const text = str(origin.handbackReportText);
  if (
    origin.kind === "peer" &&
    origin.handback === true &&
    worker &&
    worker === origin.from &&
    nativeAgentId.test(worker) &&
    text
  ) {
    return { text, worker };
  }
}

const nativeAgentId = /^a?[a-f0-9]{7,40}$/i;

function messagePasses(raw: Fields, top: Units): Units[] | undefined {
  const passes = items(raw.iterations)
    .map(object)
    .filter((iteration) => iteration.type === "message")
    .map((iteration) =>
      parseUnits(iteration.usage ?? iteration, Harness.Claude)
    )
    .filter((units) => units !== undefined);
  if (passes.length < 2) {
    return;
  }
  const kinds = Object.values(TokenKind).filter(
    (kind) => kind !== TokenKind.WebSearch
  );
  if (
    kinds.every(
      (kind) =>
        passes.reduce((sum, units) => sum + (units[kind] ?? 0), 0) ===
        (top[kind] ?? 0)
    )
  ) {
    return passes;
  }
}

function* advisorRecords(
  rawUsage: Fields,
  requestId: string,
  at: Position
): Generator<TranscriptRecord> {
  for (const [index, raw] of items(rawUsage.iterations).entries()) {
    const iteration = object(raw);
    if (iteration.type === "message") {
      continue;
    }
    const advisor = str(iteration.model);
    const advisorUnits = parseUnits(
      iteration.usage ?? iteration,
      Harness.Claude
    );
    if (!advisor && iteration.type !== "advisor_message") {
      continue;
    }
    const id = `${requestId}:advisor:${index}`;
    yield* unfamiliarMeasurement(iteration.usage ?? iteration, id, at);
    if (advisorUnits) {
      yield {
        ...at,
        id,
        kind: RecordKind.Usage,
        ownerId: requestId,
        model: advisor,
        source: UsageSource.Advisor,
        tier: str(iteration.service_tier) ?? str(rawUsage.service_tier),
        speed: str(iteration.speed),
        serviceTier: str(iteration.service_tier) ?? str(rawUsage.service_tier),
        units: advisorUnits,
      };
    } else {
      yield {
        ...at,
        kind: RecordKind.Diagnostic,
        reason: DiagnosticReason.MissingAdvisorUsage,
        requestId: id,
        ownerId: requestId,
        model: advisor,
      };
    }
  }
}

function* unfamiliarMeasurement(
  value: unknown,
  requestId: string,
  at: Position
): Generator<TranscriptRecord> {
  const unfamiliarUnits = unfamiliarUsage(value);
  if (unfamiliarUnits) {
    yield {
      ...at,
      kind: RecordKind.Diagnostic,
      reason: DiagnosticReason.UnknownMeasuredUsage,
      requestId,
      unfamiliarUnits,
    };
  }
}

function userRole(row: Fields, text: string, results: number): ContextRole {
  if (text.startsWith("<system-reminder>") || flag(row.isMeta) || results > 0) {
    return ContextRole.Injected;
  }
  const origin = str(object(row.origin).kind);
  return !origin || origin === "human" || origin === "coordinator"
    ? ContextRole.Human
    : ContextRole.Injected;
}

function* setupSchema(row: Fields, at: Position): Generator<TranscriptRecord> {
  const shape = object(
    row.shape ?? row.requestShape ?? row.request_shape ?? row.request
  );
  const queue = [
    row.tools,
    row.schema,
    row.input_schema,
    shape.tools,
    shape.schema,
  ];
  const names = new Set<string>();
  while (queue.length) {
    const value = queue.pop();
    const list = items(value);
    if (list.length) {
      queue.push(...list);
    } else {
      for (const [key, child] of Object.entries(object(value))) {
        names.add(key);
        if (key === "name") {
          const candidate = str(child);
          if (candidate) {
            names.add(candidate);
          }
        }
        queue.push(child);
      }
    }
  }
  if (names.size) {
    yield {
      ...at,
      kind: RecordKind.Context,
      role: ContextRole.Setup,
      text: [...names].join(" "),
    };
  }
}
