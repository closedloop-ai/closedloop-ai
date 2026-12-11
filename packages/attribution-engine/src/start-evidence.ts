import { readdir, readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { z } from "zod";
import {
  Harness,
  RecordKind,
  type ThreadRecord,
  type TranscriptRecord,
} from "./model.ts";
import { decode, str } from "./transcript-fields.ts";

const processId = z.object({
  comm: z.string().optional(),
  pid: z.number().int().positive(),
  tty: z.string().nullish(),
  start: z
    .union([z.string().min(1), z.number().int().nonnegative()])
    .transform(String),
});
const hookRecord = z.object({
  t: z.iso.datetime({ offset: true }),
  harness: z.enum(Harness),
  payload: z.object({
    session_id: z.string().min(1),
    source: z.enum(["startup", "resume"]),
  }),
  harness_process: processId.nullish(),
  chain: z.array(processId).optional(),
  env: z.record(z.string(), z.unknown()).optional(),
});

type HookRecord = z.infer<typeof hookRecord>;
export type ProcessStart = {
  commandLaunch?: string;
  commandParentId?: string;
  time: string;
  resumed: boolean;
  parentThread?: string;
  parentTime?: string;
  stampAt?: number;
  stampParentId?: string;
  stampParentTime?: string;
};

export async function loadStarts(
  directory: string | undefined
): Promise<Map<string, ProcessStart[]>> {
  const result = new Map<string, ProcessStart[]>();
  if (!directory) {
    return result;
  }
  const files = await readdir(directory, { withFileTypes: true }).catch(
    () => []
  );
  const hooks: HookRecord[] = [];
  for (const file of files) {
    if (file.isFile() && file.name.endsWith(".json")) {
      const raw = await readFile(join(directory, file.name), "utf8").catch(
        () => ""
      );
      const hook = hookRecord.safeParse(decode(raw)).data;
      if (hook) {
        hooks.push(hook);
      }
    }
  }
  hooks.sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
  const processes = new Map<string, HookRecord>();
  for (const hook of hooks) {
    const own = hook.harness_process ?? nativeChainHead(hook);
    const parent = own ? closestKnownParent(hook, own, processes) : undefined;
    const key = `${hook.harness}:${hook.payload.session_id}`;
    const starts = result.get(key) ?? [];
    const start = {
      ...commandStamp(hook, parent),
      ...(!parent && inheritedClaudeStamp(hook, processes)),
      time: hook.t,
      resumed: hook.payload.source === "resume",
      parentThread: parent?.payload.session_id,
      parentTime: parent?.t,
    };
    if (starts.at(-1)?.time !== start.time) {
      starts.push(start);
    }
    result.set(key, starts);
    if (own) {
      processes.set(processKey(own), hook);
    }
  }
  return result;
}

function closestKnownParent(
  hook: HookRecord,
  own: z.infer<typeof processId>,
  processes: ReadonlyMap<string, HookRecord>
): HookRecord | undefined {
  for (const ancestor of hook.chain ?? []) {
    if (ancestor.pid === own.pid) {
      continue;
    }
    const prior = processes.get(processKey(ancestor));
    if (prior && prior.payload.session_id !== hook.payload.session_id) {
      return prior;
    }
  }
}

function nativeChainHead(
  hook: HookRecord
): z.infer<typeof processId> | undefined {
  const candidate = hook.chain?.[0];
  if (candidate?.comm && basename(candidate.comm) === hook.harness) {
    return candidate;
  }
}

function commandStamp(
  hook: HookRecord,
  parent: HookRecord | undefined
): Pick<ProcessStart, "commandLaunch" | "commandParentId"> {
  const commandParentId = str(hook.env?.CODEX_SESSION_ID);
  const threadId = str(hook.env?.CODEX_THREAD_ID);
  const commandLaunch = str(hook.env?.CODEX_TOOL_CALL_ID);
  if (
    commandParentId &&
    commandParentId !== hook.payload.session_id &&
    (!threadId || threadId === commandParentId) &&
    (!parent ||
      (parent.harness === Harness.Codex &&
        parent.payload.session_id === commandParentId)) &&
    commandLaunch &&
    nativeCommandId.test(commandLaunch)
  ) {
    return { commandLaunch, commandParentId };
  }
  return {};
}

function inheritedClaudeStamp(
  hook: HookRecord,
  processes: ReadonlyMap<string, HookRecord>
):
  | Pick<ProcessStart, "stampAt" | "stampParentId" | "stampParentTime">
  | undefined {
  const fixed = str(hook.env?.CLOSEDLOOP_ATTR_PARENT);
  const command = str(hook.env?.CLOSEDLOOP_ATTR_CMD);
  if (
    !(
      fixed &&
      command &&
      hook.chain?.length &&
      hook.chain.every(withoutTerminal)
    )
  ) {
    return;
  }
  const parent = parentIdentity.exec(fixed)?.groups;
  const launcher = commandIdentity.exec(command)?.groups;
  if (
    !(
      parent?.id &&
      parent.pid &&
      parent.start &&
      launcher?.pid &&
      launcher.start
    )
  ) {
    return;
  }
  if (
    parent.id !== str(hook.env?.CLAUDE_CODE_SESSION_ID) ||
    parent.id === hook.payload.session_id ||
    parent.pid === launcher.pid ||
    (hook.env?.CLAUDE_PID !== undefined &&
      str(hook.env.CLAUDE_PID) !== parent.pid)
  ) {
    return;
  }
  const match = processes.get(
    JSON.stringify([Number(parent.pid), parent.start])
  );
  const stampAt = Number(launcher.start) * 1000;
  if (
    match?.harness === Harness.Claude &&
    match.payload.session_id === parent.id &&
    Number.isSafeInteger(stampAt) &&
    stampAt <= Date.parse(hook.t)
  ) {
    return { stampAt, stampParentId: parent.id, stampParentTime: match.t };
  }
}

function withoutTerminal(process: z.infer<typeof processId>): boolean {
  return (
    process.tty !== undefined &&
    process.tty !== null &&
    noTerminals.has(process.tty)
  );
}

function processKey(process: z.infer<typeof processId>): string {
  return JSON.stringify([process.pid, process.start]);
}

export async function* insertStarts(
  records: AsyncIterable<TranscriptRecord>,
  starts: readonly ProcessStart[]
): AsyncGenerator<TranscriptRecord> {
  let current: ThreadRecord | undefined;
  let next = 0;
  const startup = starts.find(({ resumed }) => !resumed);
  const resumes = starts.filter(({ resumed }) => resumed);
  for await (const record of records) {
    if (!current && record.kind === RecordKind.Thread) {
      current = startup ? enrich(record, startup) : record;
      yield current;
      continue;
    }
    const time = record.time
      ? Date.parse(record.time)
      : Number.NEGATIVE_INFINITY;
    const due = resumes[next];
    if (current && due && Date.parse(due.time) <= time) {
      current = enrich(
        { ...current, line: record.line, time: due.time, resumed: true },
        due
      );
      next += 1;
      if (record.kind === RecordKind.Thread && record.resumed) {
        yield current;
        continue;
      }
      yield current;
    }
    if (record.kind === RecordKind.Thread) {
      current = record;
    }
    yield record;
  }
}

function enrich(thread: ThreadRecord, hook: ProcessStart): ThreadRecord {
  return {
    ...thread,
    commandLaunch: hook.commandLaunch,
    commandParentId: hook.commandParentId,
    launchAt: hook.time,
    launchParentId: hook.parentThread,
    launchParentTime: hook.parentTime,
    stampAt: hook.stampAt,
    stampParentId: hook.stampParentId,
    stampParentTime: hook.stampParentTime,
  };
}

const nativeCommandId = /^exec-[\w-]{1,128}$/;
const parentIdentity =
  /^claude:(?<id>[\w-]{1,128}):(?<pid>[1-9]\d*):(?<start>\d+)$/;
const commandIdentity = /^(?<pid>[1-9]\d*):(?<start>\d+)$/;
const noTerminals = new Set(["?", "??", "-"]);
