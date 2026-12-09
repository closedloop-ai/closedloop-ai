import { Harness } from "../src/model.ts";
import { decode, object } from "../src/transcript-fields.ts";

export type SwapCase = "matched" | "foreign owner" | "earlier time";

export class Transcript {
  previous: string | null = null;
  time = 1;
  private readonly lines: string[] = [];
  private readonly cwd: string | undefined;
  private readonly output: number;
  private readonly sessionId: string;

  constructor(sessionId: string, output = 20, cwd?: string) {
    this.sessionId = sessionId;
    this.output = output;
    this.cwd = cwd;
  }

  user(content: string): void {
    this.row("user", content);
  }

  answer(text: string, stopReason?: string): void {
    this.row("assistant", [{ type: "text", text }], undefined, stopReason);
  }

  call(
    name: string,
    input: Record<string, unknown>,
    result: string,
    wait = 1,
    toolUseResult?: Record<string, unknown>
  ): void {
    const id = this.begin(name, input);
    this.time += wait;
    this.result(id, result, toolUseResult);
  }

  begin(name: string, input: Record<string, unknown>): string {
    const id = `${this.sessionId}:call:${this.time}`;
    this.row("assistant", [{ id, type: "tool_use", name, input }]);
    return id;
  }

  result(
    id: string,
    result: string,
    toolUseResult?: Record<string, unknown>
  ): void {
    this.row(
      "user",
      [{ type: "tool_result", tool_use_id: id, content: result }],
      toolUseResult
    );
  }

  completed(taskId: string, outputFile: string): void {
    this.time += 2;
    this.lines.push(
      JSON.stringify({
        type: "attachment",
        sessionId: this.sessionId,
        timestamp: at(this.time++),
        attachment: {
          type: "task_notification",
          status: "completed",
          taskId,
          outputFile,
        },
      })
    );
  }

  create(slug: string, content: string, saved?: string): void {
    this.call(
      "mcp__closedloop__create-document",
      { content },
      JSON.stringify({
        slug,
        id: `aaaaaaaa-0000-4000-8000-0000000000${slug.slice(-2)}`,
        latestVersion: 1,
        versionContent: saved,
        operationReceipt: { operationId: `clop_${slug}`, outcome: "committed" },
      })
    );
  }

  jsonl(): string {
    return `${this.lines.join("\n")}\n`;
  }

  moveResultFirst(mode: SwapCase): void {
    const result = this.lines.pop();
    const call = this.lines.pop();
    if (result && call) {
      const data = object(decode(result));
      if (mode === "foreign owner") {
        data.sourceToolAssistantUUID = "foreign";
      }
      if (mode === "earlier time") {
        data.timestamp = at(0);
      }
      this.lines.push(JSON.stringify(data), call);
    }
  }

  private row(
    type: string,
    content: unknown,
    toolUseResult?: Record<string, unknown>,
    stopReason?: string
  ): void {
    const uuid = `${this.sessionId}:line:${this.time}`;
    this.lines.push(
      JSON.stringify({
        type,
        sessionId: this.sessionId,
        cwd: this.cwd,
        timestamp: at(this.time),
        uuid,
        parentUuid: this.previous,
        toolUseResult,
        message:
          type === "assistant"
            ? {
                id: `msg_${uuid}`,
                usage: { output_tokens: this.output },
                stop_reason: stopReason,
                content,
              }
            : { content },
      })
    );
    this.previous = uuid;
    this.time += 1;
  }
}

export function at(second: number): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, second)).toISOString();
}

export function hook(
  sessionId: string,
  second: number,
  pid: number,
  chain: { pid: number; start: number }[]
) {
  return {
    t: at(second),
    harness: Harness.Claude,
    payload: { session_id: sessionId, source: "startup" },
    harness_process: { pid, start: 100 },
    chain,
  };
}

export function seedCacheWrite(
  lines: string[],
  index: number,
  amount: number
): void {
  const row = object(decode(lines[index] ?? ""));
  const message = object(row.message);
  lines[index] = JSON.stringify({
    ...row,
    message: {
      ...message,
      usage: { ...object(message.usage), cache_creation_input_tokens: amount },
    },
  });
}
