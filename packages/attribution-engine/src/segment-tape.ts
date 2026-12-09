import { commissionedBranch } from "./commissioned-git.ts";
import { RecordKind, type TranscriptRecord } from "./model.ts";
import { paidNarration } from "./paid-action-evidence.ts";
import { commissionedPlanFollowup } from "./plan-followup.ts";
import { SchedulerAssignment } from "./scheduler-assignment.ts";
import {
  SegmentKind as Kind,
  type SegmentEvent,
  validSegmentTargets,
} from "./segment-events.ts";
import { type Fields, SegmentOperations } from "./segment-operations.ts";
import { namedBranchValue, segmentPrompt } from "./segment-prompts.ts";
import { versionedPlanReceipt } from "./segment-receipts.ts";
import { capturedPath } from "./segment-shell.ts";
import { SegmentWrappers } from "./segment-wrapper.ts";
import { integer, items, object, str, structure } from "./transcript-fields.ts";

export class SegmentTape {
  private readonly events: SegmentEvent[] = [];
  private readonly operations = new SegmentOperations((event) =>
    this.events.push(event)
  );
  private readonly wrappers = new SegmentWrappers((directory) =>
    this.operations.repositoryAt(directory)
  );
  private readonly scheduler = new SchedulerAssignment();
  private readonly creating = new Map<string, NativeCreate>();
  private cwd?: string;
  private checkout?: { cwd: string; branch?: string };
  private turn = 0;
  private lastPrompt?: string;
  private ownedStart?: number;
  private nativeFork?: { id?: string; firstOwned?: number };

  observe(type: string, row: Fields, line: number): void {
    if (line - this.turn > promptDuplicateLines) {
      this.lastPrompt = undefined;
    }
    const payload = object(row.payload);
    const scheduled = this.scheduler.observe(type, payload, line);
    if (scheduled) {
      this.events.push(scheduled);
    }
    const ordinal = integer(row.ordinal);
    if (
      this.ownedStart !== undefined &&
      ordinal !== undefined &&
      ordinal >= this.ownedStart
    ) {
      this.ownedStart = undefined;
      this.events.push({ line, kind: Kind.NativeStart, targets: [] });
      this.operations.commission(line);
    }
    const stamp = str(row.timestamp);
    switch (type) {
      case "session_meta":
      case "turn_context":
        this.codexCheckout(type, payload, line);
        break;
      case "assistant":
      case "user":
        if (!row.forkedFrom) {
          this.claude(type, row, line, stamp);
        }
        break;
      case "response_item":
        this.codex(payload, line, stamp);
        this.wrappers.observe(
          payload,
          line,
          this.turn,
          this.cwd,
          this.ownsNativeResponse(payload, ordinal)
        );
        break;
      case "session_start":
      case "session-start":
        this.boundary(line);
        break;
      case "system":
        if (row.subtype === "session_start") {
          this.boundary(line);
        }
        break;
      case "event_msg":
        if (payload.type === "user_message") {
          this.prompt(transcriptText(payload.message), line, stamp);
        }
        break;
      default:
        break;
    }
  }

  observeNative(record: TranscriptRecord): void {
    if (record.kind === RecordKind.Call && nativeCreateTool.test(record.name)) {
      const wrapper = record.nestedIn
        ? this.wrappers.context(record.nestedIn)
        : undefined;
      if ((!record.nestedIn || wrapper) && !this.creating.has(record.id)) {
        this.creating.set(record.id, {
          line: record.line,
          turn: wrapper?.turn ?? this.turn,
          cwd: record.cwd ?? wrapper?.cwd,
        });
      }
    } else if (record.kind === RecordKind.Result) {
      this.nativeCreateResult(record);
    }
  }

  private nativeCreateResult(
    record: Extract<TranscriptRecord, { kind: typeof RecordKind.Result }>
  ): void {
    const call = this.creating.get(record.id);
    if (!(call && this.creating.delete(record.id)) || record.failed) {
      return;
    }
    const target = versionedPlanReceipt(record.data);
    if (target) {
      this.events.push({
        kind: Kind.DocumentCreate,
        line: record.line,
        call: call.line,
        callId: record.id,
        callTurn: call.turn,
        cwd: call.cwd,
        verified: true,
        targets: [target],
      });
    }
  }

  boundary(line: number): void {
    this.events.push({ line, kind: Kind.Gap, targets: [] });
    this.lastPrompt = undefined;
    this.turn = line;
    this.operations.cut();
    this.wrappers.cutNative();
    this.creating.clear();
    this.scheduler.cut();
  }

  finish(): SegmentEvent[] {
    return [...this.events, ...this.wrappers.finish()]
      .map(
        (event): SegmentEvent =>
          validSegmentTargets(event)
            ? event
            : { line: event.line, kind: Kind.Gap, targets: [] }
      )
      .sort((a, b) => a.line - b.line);
  }

  private observeCheckout(line: number, cwd?: string, branch?: string): void {
    if (!cwd) {
      return;
    }
    const old = this.checkout;
    const current = branch ?? (cwd === old?.cwd ? old.branch : undefined);
    this.cwd = cwd;
    if (cwd !== old?.cwd || current !== old.branch) {
      this.checkout = { cwd, branch: current };
      const target = namedBranchValue(current);
      this.events.push({
        line,
        kind: Kind.Checkout,
        targets: target ? [target] : [],
        cwd,
        detail: old ? "changed" : "initial",
      });
    }
  }

  private codexCheckout(type: string, data: Fields, line: number): void {
    const cwd = capturedPath(str(data.cwd));
    const git = object(data.git);
    this.operations.repository(cwd, str(git.repository_url));
    this.observeCheckout(line, cwd, str(git.branch));
    if (type === "session_meta") {
      this.wrappers.cutNative();
      if (data.forked_from_id) {
        this.ownedStart = integer(data.subagent_history_start_ordinal);
        this.nativeFork = { id: str(data.id), firstOwned: this.ownedStart };
      }
    }
  }

  private ownsNativeResponse(payload: Fields, ordinal?: number): boolean {
    const fork = this.nativeFork;
    if (!fork) {
      return true;
    }
    const thread = str(payload.thread_id ?? object(payload.response).thread_id);
    return thread
      ? thread === fork.id
      : ordinal !== undefined &&
          fork.firstOwned !== undefined &&
          ordinal >= fork.firstOwned;
  }

  private prompt(text: string, line: number, stamp?: string): void {
    if (text === this.lastPrompt && line - this.turn <= promptDuplicateLines) {
      return;
    }
    const event = segmentPrompt(text, line, this.cwd, stamp);
    if (event) {
      this.lastPrompt = text;
      this.turn = line;
      this.events.push({
        ...event,
        followupPlan: commissionedPlanFollowup(text),
      });
      this.operations.commission(line, commissionedBranch(text, this.cwd));
    }
  }

  private claude(
    type: string,
    row: Fields,
    line: number,
    stamp?: string
  ): void {
    this.observeCheckout(
      line,
      capturedPath(str(row.cwd)) ?? this.cwd,
      str(row.gitBranch)
    );
    const content = object(row.message).content;
    const blocks = items(content)
      .map(object)
      .filter(
        ({ type: kind }) => kind === "tool_use" || kind === "tool_result"
      );
    if (type === "user" && claudeHuman(row)) {
      const text = transcriptText(content);
      if (!blocks.length) {
        this.prompt(text, line, stamp);
      } else if (text && row.isSidechain === true) {
        const binding = commissionedBranch(text, this.cwd);
        if (binding) {
          this.operations.commission(line, binding);
        }
      }
    }
    if (type === "assistant") {
      const text = items(content)
        .map(object)
        .filter(({ type: kind }) => kind === "text");
      if (text.length === 1) {
        this.narration(str(text[0]?.text) ?? "", line);
      }
    }
    for (const block of blocks) {
      if (block.type === "tool_result") {
        this.operations.result(
          str(block.tool_use_id),
          line,
          transcriptText(block.content),
          row.toolUseResult,
          Boolean(block.is_error)
        );
      } else {
        this.call(str(block.id), str(block.name), structure(block.input), line);
      }
    }
  }

  private codex(payload: Fields, line: number, stamp?: string): void {
    const id = str(payload.call_id);
    switch (payload.type) {
      case "message":
        if (payload.role === "user") {
          this.prompt(transcriptText(payload.content), line, stamp);
        } else if (payload.role === "assistant") {
          this.narration(transcriptText(payload.content), line);
        }
        break;
      case "function_call":
        this.call(
          id,
          qualifiedName(str(payload.name), str(payload.namespace)),
          structure(payload.arguments),
          line
        );
        break;
      case "function_call_output":
      case "custom_tool_call_output":
        this.operations.result(
          id,
          line,
          transcriptText(payload.output),
          undefined,
          payload.is_error === true || object(payload.output).is_error === true
        );
        break;
      default:
        break;
    }
  }

  private narration(text: string, line: number): void {
    this.operations.handback(text, line);
    const event = paidNarration(text, line, this.turn);
    if (event) {
      this.events.push(event);
    }
  }

  private call(
    id: string | undefined,
    name: string | undefined,
    args: Fields,
    line: number
  ): void {
    if (name) {
      this.operations.call(id, {
        line,
        name,
        args,
        cwd: this.cwd,
        turn: this.turn,
      });
    }
  }
}

function qualifiedName(name?: string, namespace?: string): string | undefined {
  if (name && !name.startsWith("mcp__") && namespace?.includes("mcp__")) {
    return `${namespace.replace(namespaceEnd, "")}__${name}`;
  }
  return name;
}

function claudeHuman(row: Fields): boolean {
  const origin = object(row.origin).kind;
  return (
    (origin == null || origin === "human" || origin === "coordinator") &&
    (!row.isMeta || origin === "coordinator") &&
    !row.isCompactSummary &&
    !row.isVisibleInTranscriptOnly
  );
}

function transcriptText(value: unknown): string {
  return (
    str(value) ??
    items(value)
      .flatMap((block) => {
        const text = str(object(block).text);
        return text === undefined ? [] : [text];
      })
      .join("\n")
  );
}

const namespaceEnd = /_+$/;
const promptDuplicateLines = 6;

type NativeCreate = { line: number; turn: number; cwd?: string };
const nativeCreateTool = /^mcp__closedloop__create[-_]document$/;
