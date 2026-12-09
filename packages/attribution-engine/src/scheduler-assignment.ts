import { type SegmentEvent, SegmentKind, unique } from "./segment-events.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import { object, str } from "./transcript-fields.ts";

type Fields = Record<string, unknown>;
type Launch = { id: string; job: string; branch: string; turn: string };

export class SchedulerAssignment {
  private thread?: string;
  private turn?: string;
  private pending?: Launch;
  private seen = false;

  observe(
    type: string,
    payload: Fields,
    line: number
  ): SegmentEvent | undefined {
    if (type === "session_meta") {
      this.thread =
        payload.thread_source === "automation" ? str(payload.id) : undefined;
      this.cut();
      return;
    }
    if (!this.thread) {
      return;
    }
    if (
      type === "event_msg" &&
      (payload.type === "task_started" || payload.type === "turn_started")
    ) {
      this.cut();
      this.turn = str(payload.turn_id);
    } else if (
      type === "response_item" &&
      payload.type === "function_call_output" &&
      !payload.call_id
    ) {
      const turn = str(
        object(payload.internal_chat_message_metadata_passthrough).turn_id
      );
      if (turn && turn === this.turn && !this.seen) {
        this.pending = automationLaunch(payload, turn);
        this.seen = Boolean(this.pending);
      }
    } else if (
      type === "event_msg" &&
      payload.type === "item_completed" &&
      payload.thread_id === this.thread
    ) {
      return this.complete(payload, line);
    }
  }

  cut(): void {
    this.pending = undefined;
    this.turn = undefined;
    this.seen = false;
  }

  private complete(payload: Fields, line: number): SegmentEvent | undefined {
    const item = object(payload.item);
    const pending = this.pending;
    if (
      !pending ||
      payload.turn_id !== pending.turn ||
      item.type !== "FunctionCallOutput" ||
      item.id !== pending.id
    ) {
      return;
    }
    this.pending = undefined;
    const observed = automationLaunch(item, pending.turn);
    if (observed?.job === pending.job && observed.branch === pending.branch) {
      return {
        kind: SegmentKind.ScheduledBranch,
        line,
        targets: [pending.branch],
        detail: pending.job,
        verified: true,
      };
    }
  }
}

function automationLaunch(payload: Fields, turn: string): Launch | undefined {
  const id = str(payload.id);
  const output = str(payload.output);
  if (
    !(id && output) ||
    output.length > 24_000 ||
    payload.namespace !== "codex_app" ||
    payload.name !== "automation_update"
  ) {
    return;
  }
  const job = header.exec(output)?.[1];
  const branch = unique(
    Array.from(output.matchAll(branchDirective), (match) =>
      namedBranchValue(match[1])
    )
  );
  if (job && branch) {
    return { id, job, branch, turn };
  }
}

const header =
  /^Automation: [^\r\n]+\r?\nAutomation ID: ([\w-]+)\r?\nAutomation memory: [^\r\n]+\r?\n/;
const branchDirective =
  /^(?:[ \t]*\d+\.[ \t]+)?(?:Write|Work|Update|Commit) [^\r\n]{0,100}?\bon (?:the )?`([\w./+-]+)` branch\b/gm;
