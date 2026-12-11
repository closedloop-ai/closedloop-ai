import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

export const COVERAGE_EVENTS_FORMAT = "sa-e2e-cov-events-2";
export const COVERAGE_TAKE_FORMAT = "sa-e2e-cov-window-2";
export const COVERAGE_FLUSH_FORMAT = "sa-e2e-cov-flush-1";
export const EVENTS_FILE = "events.jsonl";
export const FLUSH_FILE = "flush.json";
export const LOG_END_FILE = "log-end.json";
export const LOG_END_FORMAT = "sa-e2e-cov-log-end-1";
export const TAKE_FILE = /^take-(\d+)\.json$/;

const count = z.number().int().nonnegative();
const pidTag = z.number().int().nullable();
const at = { ms: z.number(), seq: z.number().int().nonnegative() };
const onWc = { ...at, wc: count };
const knobs = z.record(z.string(), z.unknown());

const eventSchema = z.discriminatedUnion("ev", [
  z.object({
    ev: z.literal("preload_start"),
    ...at,
    format: z.literal(COVERAGE_EVENTS_FORMAT),
    launch: z.string().nullable(),
    pid: z.number().int().positive(),
    knobs,
  }),
  z.object({
    ev: z.literal("created"),
    ...onWc,
    type: z.string().nullable(),
    pid: pidTag,
  }),
  z.object({ ev: z.literal("attached"), ...onWc, pid: pidTag }),
  z.object({ ev: z.literal("attach_failed"), ...onWc, e: z.string() }),
  z.object({ ev: z.literal("acked"), ...onWc, pid: pidTag }),
  z.object({ ev: z.literal("start_failed"), ...onWc, e: z.string() }),
  z.object({
    ev: z.literal("start_nav"),
    ...onWc,
    url: z.string(),
    pid: pidTag,
  }),
  z.object({
    ev: z.literal("did_navigate"),
    ...onWc,
    url: z.string(),
    pid: pidTag,
  }),
  z.object({ ev: z.literal("in_page"), ...onWc, url: z.string(), pid: pidTag }),
  z.object({
    ev: z.literal("frame_nav"),
    ...onWc,
    url: z.string(),
    pid: pidTag,
  }),
  z.object({
    ev: z.literal("gone"),
    ...onWc,
    reason: z.string().nullable(),
    pid: pidTag,
  }),
  z.object({ ev: z.literal("close"), ...onWc }),
  z.object({ ev: z.literal("destroyed"), ...onWc }),
  z.object({ ev: z.literal("detach"), ...onWc, reason: z.string().nullable() }),
  z.object({
    ev: z.literal("ctx_created"),
    ...onWc,
    pid: pidTag,
    id: z.number().int(),
    uniqueId: z.string().nullable(),
    origin: z.string().nullable(),
    name: z.string().nullable(),
    frameId: z.string().nullable(),
    isDefault: z.boolean(),
    type: z.string().nullable(),
  }),
  z.object({ ev: z.literal("ctx_cleared"), ...onWc, pid: pidTag }),
  z.object({
    ev: z.literal("script"),
    ...onWc,
    pid: pidTag,
    scriptId: z.string(),
    url: z.string(),
    ctx: z.number().int(),
    hash: z.string().nullable(),
  }),
  z.object({ ev: z.literal("track_failed"), ...onWc, e: z.string() }),
  z.object({ ev: z.literal("flush_plan"), ...at, budgetMs: count }),
  z.object({
    ev: z.literal("flush_begin"),
    ...at,
    budgetMs: count,
    plannedMs: count.nullable(),
    currentMs: count,
  }),
  z.object({
    ev: z.literal("main_take"),
    ...at,
    file: z.string().nullable(),
    added: count,
    tookMs: z.number(),
  }),
  z.object({
    ev: z.literal("take_issued"),
    ...onWc,
    pid: pidTag,
    capMs: count,
    deadDocuments: count,
  }),
  z.object({
    ev: z.literal("take_result"),
    ...onWc,
    pid: pidTag,
    scripts: count,
    functions: count,
  }),
  z.object({
    ev: z.literal("take_timeout"),
    ...onWc,
    pid: pidTag,
    capMs: count,
  }),
  z.object({
    ev: z.literal("take_failed"),
    ...onWc,
    pid: pidTag,
    e: z.string(),
  }),
  z.object({ ev: z.literal("flush_done"), ...at, flushMs: z.number() }),
  z.object({ ev: z.literal("knob_failed"), ...at, e: z.string() }),
  z.object({
    ev: z.literal("utility_fork"),
    ...at,
    module: z.string(),
    serviceName: z.string().nullable(),
  }),
  z.object({
    ev: z.enum(["utility_spawn", "utility_kill"]),
    ...at,
    module: z.string(),
    serviceName: z.string().nullable(),
    childPid: z.number().int().nullable(),
  }),
  z.object({
    ev: z.literal("utility_exit"),
    ...at,
    module: z.string(),
    serviceName: z.string().nullable(),
    childPid: z.number().int().nullable(),
    code: z.number().int().nullable(),
  }),
  z.object({ ev: z.literal("worker"), ...at, threadId: count }),
  z.object({
    ev: z.literal("worker_exit"),
    ...at,
    threadId: count,
    code: z.number().int().nullable(),
  }),
  z.object({
    ev: z.literal("metrics"),
    ...at,
    tag: z.string(),
    nodeServices: z.array(
      z.object({ pid: z.number().int(), name: z.string().nullable() })
    ),
  }),
  z.object({
    ev: z.literal("metrics_failed"),
    ...at,
    tag: z.string(),
    e: z.string(),
  }),
  z.object({
    ev: z.literal("main_exit"),
    ...at,
    code: z.number().int().nullable(),
  }),
]);

export type LedgerEvent = z.infer<typeof eventSchema>;
export type EventOf<K extends LedgerEvent["ev"]> = Extract<
  LedgerEvent,
  { ev: K }
>;

const rangeSchema = z.object({
  startOffset: count,
  endOffset: count,
  count,
});
export const functionSchema = z.object({
  functionName: z.string(),
  isBlockCoverage: z.boolean(),
  ranges: z.array(rangeSchema).min(1),
});
const rawScriptSchema = z.object({
  scriptId: z.string(),
  url: z.string(),
  functions: z.array(functionSchema),
});
export const coverageFileSchema = z.object({
  result: z.array(
    z.object({ url: z.string(), functions: z.array(functionSchema) })
  ),
});
export type RawTakeScript = z.infer<typeof rawScriptSchema>;

const takeSchema = z.object({
  format: z.literal(COVERAGE_TAKE_FORMAT),
  launch: z.string(),
  takeSeq: count,
  wc: count,
  pid: pidTag,
  issuedMs: z.number(),
  resultMs: z.number(),
  result: z.array(rawScriptSchema),
});
export type RawTake = z.infer<typeof takeSchema>;

const flushSchema = z.object({
  format: z.literal(COVERAGE_FLUSH_FORMAT),
  launch: z.string().nullable(),
  budgetMs: count,
  mainTakeFile: z.string().nullable(),
  done: z.boolean(),
});
export type FlushMarker = z.infer<typeof flushSchema>;

const logEndSchema = z.object({
  format: z.literal(LOG_END_FORMAT),
  launch: z.string().nullable(),
  lastSeq: z.number().int(),
  writeFailed: z.boolean(),
});
export type LogEnd = z.infer<typeof logEndSchema>;

export type LaunchLedgerInput = {
  events: LedgerEvent[] | null;
  takes: Map<number, RawTake>;
  flush: FlushMarker | null;
  end: LogEnd | null;
  unreadable: string[];
};

export function parseEvents(text: string): LedgerEvent[] | null {
  const out: LedgerEvent[] = [];
  for (const line of text.split("\n")) {
    if (line.trim() === "") {
      continue;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      return null;
    }
    const parsed = eventSchema.safeParse(raw);
    if (!parsed.success) {
      return null;
    }
    out.push(parsed.data);
  }
  return out;
}

function readParsed<T>(
  file: string,
  schema: z.ZodType<T>
): T | "absent" | "unreadable" {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    return "absent";
  }
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : "unreadable";
  } catch {
    return "unreadable";
  }
}

export function readLaunchLedger(launchDir: string): LaunchLedgerInput {
  const rendererDir = path.join(launchDir, "renderer");
  const unreadable: string[] = [];
  let events: LedgerEvent[] | null = null;
  try {
    events = parseEvents(
      fs.readFileSync(path.join(rendererDir, EVENTS_FILE), "utf8")
    );
    if (events === null) {
      unreadable.push(`renderer/${EVENTS_FILE}`);
    }
  } catch {
    events = null;
  }
  const takes = new Map<number, RawTake>();
  let names: string[] = [];
  try {
    names = fs.readdirSync(rendererDir).sort();
  } catch {
    names = [];
  }
  for (const name of names) {
    const match = TAKE_FILE.exec(name);
    if (match === null) {
      continue;
    }
    const take = readParsed(path.join(rendererDir, name), takeSchema);
    if (typeof take === "string" || take.wc !== Number(match[1])) {
      unreadable.push(`renderer/${name}`);
    } else {
      takes.set(take.wc, take);
    }
  }
  const flush = readParsed(path.join(launchDir, FLUSH_FILE), flushSchema);
  if (flush === "unreadable") {
    unreadable.push(FLUSH_FILE);
  }
  const end = readParsed(path.join(rendererDir, LOG_END_FILE), logEndSchema);
  if (end === "unreadable") {
    unreadable.push(`renderer/${LOG_END_FILE}`);
  }
  return {
    events,
    takes,
    flush: typeof flush === "string" ? null : flush,
    end: typeof end === "string" ? null : end,
    unreadable,
  };
}
