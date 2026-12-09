import { publicationCommand } from "./branch-publication.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import type { SegmentEvent } from "./segment-events.ts";
import type { Fields } from "./segment-operations.ts";
import { literalShellWrapper } from "./segment-wrapper-parser.ts";
import { decode, integer, items, object, str } from "./transcript-fields.ts";
import {
  type NativePublicationMember,
  WrappedPublications,
} from "./wrapped-publications.ts";

type Shell = {
  kind: "shell";
  member: NativePublicationMember;
  echoPrefix?: string;
  raw?: { exitEcho: boolean; objectEcho: boolean };
};
type Cell = { shell: Shell; waiting?: string };
type Wait = { kind: "wait"; cell: string };

export class NativeWrapperPublications {
  private readonly calls = new Map<string, Shell | Wait>();
  private readonly cells = new Map<string, Cell | null>();
  private readonly seen = new Set<string>();
  private readonly conflicts = new Set<string>();
  private readonly events: SegmentEvent[] = [];
  private readonly publications = new WrappedPublications((event) =>
    this.events.push(event)
  );
  private readonly repositoryAt: (directory?: string) => string | undefined;

  constructor(repositoryAt: (directory?: string) => string | undefined) {
    this.repositoryAt = repositoryAt;
  }

  observe(payload: Fields, line: number, turn: number, cwd?: string): void {
    const id = str(payload.call_id);
    if (!id) {
      return;
    }
    switch (payload.type) {
      case "custom_tool_call":
      case "function_call":
      case "local_shell_call":
      case "mcp_tool_call":
        this.start(id, payload, line, turn, cwd);
        break;
      case "custom_tool_call_output":
      case "function_call_output":
        this.result(id, payload, line, turn);
        break;
      default:
        break;
    }
  }

  cut(): void {
    this.calls.clear();
    this.cells.clear();
    this.publications.clear();
  }

  finish(): SegmentEvent[] {
    return this.events.filter(
      ({ callId }) => callId && !this.conflicts.has(callId)
    );
  }

  private start(
    id: string,
    payload: Fields,
    line: number,
    turn: number,
    cwd?: string
  ): void {
    if (this.seen.has(id)) {
      const prior = this.calls.get(id);
      if (prior?.kind === "wait") {
        this.cells.set(prior.cell, null);
      }
      this.calls.delete(id);
      this.conflicts.add(id);
      return;
    }
    this.seen.add(id);
    if (payload.type === "custom_tool_call" && payload.name === "exec") {
      this.startShell(id, str(payload.input), line, turn, cwd);
    } else if (
      payload.type === "function_call" &&
      payload.name === "wait" &&
      (payload.namespace === undefined || payload.namespace === "functions")
    ) {
      this.startWait(id, object(decode(str(payload.arguments) ?? "")), turn);
    }
  }

  private startShell(
    id: string,
    source: string | undefined,
    line: number,
    turn: number,
    cwd?: string
  ): void {
    if (
      !source ||
      source.length > wrapperSourceLimit ||
      !shellMember.test(source)
    ) {
      return;
    }
    const shell = literalShellWrapper(source);
    if (!shell || (shell.raw && !receiptFeatures.delayedReceipts)) {
      return;
    }
    const cmd = str(shell.args.cmd);
    const publication =
      shell.name === "exec_command" && cmd
        ? publicationCommand(
            cmd,
            str(shell.args.workdir) ?? cwd,
            receiptFeatures.delayedReceipts
          )
        : undefined;
    const member: NativePublicationMember = {
      ...shell,
      item: { line, turn, cwd },
      index: 0,
      line,
      native: {
        callId: id,
        dispatchResult: line,
        continued: false,
        publication,
        origin: publication && this.repositoryAt(publication.cwd),
      },
    };
    this.calls.set(id, {
      kind: "shell",
      member,
      echoPrefix: shell.echoPrefix,
      raw: shell.raw,
    });
    if (shell.name === "write_stdin") {
      this.publications.claimPoll(member);
    }
  }

  private startWait(id: string, args: Fields, turn: number): void {
    const cell = str(args.cell_id);
    const active = cell ? this.cells.get(cell) : undefined;
    if (!(cell && active)) {
      return;
    }
    if (
      active.waiting ||
      active.shell.member.item.turn !== turn ||
      (args.terminate !== undefined && args.terminate !== false)
    ) {
      this.cells.set(cell, null);
      return;
    }
    active.waiting = id;
    this.calls.set(id, { kind: "wait", cell });
  }

  private result(
    id: string,
    payload: Fields,
    line: number,
    turn: number
  ): void {
    const call = this.calls.get(id);
    if (!call) {
      return;
    }
    this.calls.delete(id);
    const outputs =
      payload.is_error === undefined || payload.is_error === false
        ? wrapperOutputPieces(payload.output)
        : undefined;
    const parts = outputs?.every((part) => part.length <= wrapperOutputLimit)
      ? outputs
      : undefined;
    const active =
      parts?.length === 1 ? runningCell.exec(parts[0] ?? "")?.[1] : undefined;
    if (call.kind === "shell" && payload.type === "custom_tool_call_output") {
      this.shellResult(call, parts, active, line, turn);
    } else if (call.kind === "wait") {
      this.waitResult(call, id, payload.type, parts, active, line, turn);
    }
  }

  private shellResult(
    shell: Shell,
    parts: string[] | undefined,
    active: string | undefined,
    line: number,
    turn: number
  ): void {
    if (turn !== shell.member.item.turn) {
      return;
    }
    shell.member.native.dispatchResult = line;
    if (active) {
      this.cells.set(active, this.cells.has(active) ? null : { shell });
    } else {
      this.complete(shell, parts, line, false);
    }
  }

  private waitResult(
    wait: Wait,
    id: string,
    type: unknown,
    parts: string[] | undefined,
    active: string | undefined,
    line: number,
    turn: number
  ): void {
    const cell = this.cells.get(wait.cell);
    if (cell?.waiting !== id) {
      return;
    }
    this.cells.set(wait.cell, null);
    if (
      type !== "function_call_output" ||
      turn !== cell.shell.member.item.turn
    ) {
      return;
    }
    if (active === wait.cell) {
      this.cells.set(wait.cell, { shell: cell.shell });
    } else {
      this.complete(cell.shell, parts, line, true);
    }
  }

  private complete(
    { member, echoPrefix, raw }: Shell,
    outputs: string[] | undefined,
    line: number,
    waited: boolean
  ): void {
    const data = raw
      ? rawEnvelope(outputs, raw, echoPrefix)
      : nativeEnvelope(outputs, echoPrefix);
    if (data && !this.conflicts.has(member.native.callId)) {
      this.publications.observeNative(
        {
          ...member,
          line,
          native: {
            ...member.native,
            continued: waited || echoPrefix !== undefined,
            ...(receiptFeatures.exitOnlyEcho &&
              raw?.exitEcho && { exitShown: true }),
          },
        },
        data
      );
    }
  }
}

function nativeEnvelope(
  outputs: string[] | undefined,
  echoPrefix?: string
): Fields | undefined {
  if (
    outputs?.length !== (echoPrefix === undefined ? 2 : 3) ||
    !completedScript.test(outputs[0] ?? "")
  ) {
    return;
  }
  const data = object(decode(outputs[1] ?? ""));
  if (
    !str(data.chunk_id) ||
    typeof data.output !== "string" ||
    (data.stdout !== undefined && data.stdout !== data.output) ||
    (data.interrupted !== undefined && data.interrupted !== false) ||
    (data.success !== undefined && data.success !== true)
  ) {
    return;
  }
  const session = integer(data.session_id);
  if (
    echoPrefix !== undefined &&
    (session === undefined || outputs[2] !== `${echoPrefix}${session}`)
  ) {
    return;
  }
  if (
    data.session_id === undefined
      ? integer(data.exit_code) !== undefined
      : session !== undefined && session > 0 && data.exit_code === undefined
  ) {
    return data;
  }
}

function rawEnvelope(
  outputs: string[] | undefined,
  { exitEcho, objectEcho }: NonNullable<Shell["raw"]>,
  echoPrefix?: string
): Fields | undefined {
  const [header, output, echo, extra] = outputs ?? [];
  if (
    extra !== undefined ||
    output === undefined ||
    !completedScript.test(header ?? "")
  ) {
    return;
  }
  if (exitEcho) {
    return exitEnvelope(output, echo);
  }
  if (echo === undefined) {
    return { output, unexited: true };
  }
  const session = objectEcho
    ? integer(object(decode(echo)).session_id)
    : prefixedSession(echo, echoPrefix);
  return session && session > 0
    ? { output, unexited: true, session_id: session }
    : undefined;
}

function exitEnvelope(output: string, echo?: string): Fields | undefined {
  const match = (
    receiptFeatures.exitOnlyEcho ? exitOrSessionEchoLine : exitEchoLine
  ).exec(echo ?? "");
  if (!match) {
    return;
  }
  const [, exit, session] = match;
  return {
    output,
    unexited: exit === "undefined" || undefined,
    exit_code: exit === "undefined" ? undefined : Number(exit),
    session_id: session ? Number(session) : undefined,
  };
}

function prefixedSession(echo: string, prefix?: string): number | undefined {
  const digits =
    prefix !== undefined && echo.startsWith(prefix)
      ? echo.slice(prefix.length)
      : undefined;
  return digits && decimalId.test(digits) ? Number(digits) : undefined;
}

export function wrapperOutputPieces(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return str(value) !== undefined || value === ""
      ? [str(value) ?? ""]
      : undefined;
  }
  const pieces: string[] = [];
  for (const item of items(value)) {
    const { type, text } = object(item);
    if (
      !textTypes.has(str(type) ?? "") ||
      (str(text) === undefined && text !== "")
    ) {
      return;
    }
    pieces.push(str(text) ?? "");
  }
  return pieces;
}

const textTypes = new Set(["text", "input_text", "output_text"]);
const exitEchoLine = /^exit=(\d+|undefined) session=(\d*)$/;
const exitOrSessionEchoLine = /^exit=(\d+|undefined)(?: session=(\d*))?$/;
const decimalId = /^[1-9]\d{0,15}$/;
const shellMember = /\b(?:exec_command|write_stdin)\b/;
const runningCell =
  /^Script running with cell ID ([a-z0-9-]{1,64})(?:\r?\nWall time [\d.]+ seconds\r?\nOutput:)?\s*$/i;
const completedScript =
  /^Script completed(?:\r?\nWall time [\d.]+ seconds\r?\nOutput:)?\s*$/;
export const wrapperSourceLimit = 85_000;
export const wrapperOutputLimit = 180_000;
