import { withoutCompressor } from "./output-compressor.ts";
import { decode, items, object, str } from "./transcript-fields.ts";

type Row = { type: string; fields: Record<string, unknown> };
type HeldRow = { row: Row; line: number };

export class HookRewriteHold {
  private readonly rows: HeldRow[] = [];
  private readonly pending = new Map<string, string>();
  private readonly commands = new Map<string, string>();

  accept(row: Row, line: number): HeldRow[] {
    for (const [id, command] of shellCalls(row)) {
      this.pending.set(id, command);
    }
    if (!(this.rows.length || this.pending.size)) {
      return [{ row, line }];
    }
    this.settle(row);
    this.rows.push({ row, line });
    return this.pending.size && this.rows.length < holdLimit
      ? []
      : this.release();
  }

  release(): HeldRow[] {
    const released = this.rows.map(({ row, line }) => ({
      row: rewritten(row, this.commands),
      line,
    }));
    this.rows.length = 0;
    this.pending.clear();
    this.commands.clear();
    return released;
  }

  private settle(row: Row): void {
    if (row.type === "user") {
      for (const block of items(object(row.fields.message).content)) {
        const id = str(object(block).tool_use_id);
        if (object(block).type === "tool_result" && id) {
          this.pending.delete(id);
        }
      }
      return;
    }
    const hook = hookCommand(row);
    const original = hook && this.pending.get(hook.id);
    if (
      hook &&
      original &&
      hook.command !== original &&
      withoutCompressor(hook.command) === original
    ) {
      this.commands.set(hook.id, hook.command);
      this.pending.delete(hook.id);
    }
  }
}

function shellCalls(row: Row): [string, string][] {
  if (row.type !== "assistant") {
    return [];
  }
  return items(object(row.fields.message).content).flatMap((value) => {
    const block = object(value);
    const id = str(block.id);
    const command = str(object(block.input).command);
    return block.type === "tool_use" &&
      block.name === "Bash" &&
      id &&
      command &&
      gitOrGh.test(command)
      ? [[id, command] as [string, string]]
      : [];
  });
}

function hookCommand(row: Row): { id: string; command: string } | undefined {
  const attachment = object(row.fields.attachment);
  const id = str(attachment.toolUseID);
  if (
    row.type !== "attachment" ||
    attachment.type !== "hook_success" ||
    attachment.hookEvent !== "PreToolUse" ||
    !id
  ) {
    return;
  }
  const output = object(
    object(decode(str(attachment.stdout) ?? "")).hookSpecificOutput
  );
  const command = str(object(output.updatedInput).command);
  return command ? { id, command } : undefined;
}

function rewritten(row: Row, commands: Map<string, string>): Row {
  if (row.type !== "assistant" || !commands.size) {
    return row;
  }
  const message = object(row.fields.message);
  let changed = false;
  const content = items(message.content).map((value) => {
    const block = object(value);
    const command = commands.get(str(block.id) ?? "");
    if (block.type !== "tool_use" || command === undefined) {
      return value;
    }
    changed = true;
    return { ...block, input: { ...object(block.input), command } };
  });
  return changed
    ? { ...row, fields: { ...row.fields, message: { ...message, content } } }
    : row;
}

const gitOrGh = /\b(?:git|gh)\b/;
const holdLimit = 64;
