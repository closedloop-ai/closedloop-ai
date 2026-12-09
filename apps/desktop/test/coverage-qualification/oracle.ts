import type {
  DocumentRow,
  LaunchRecord,
  ReducedScript,
  ReducedWindow,
} from "../e2e/helpers/desktop-e2e-coverage-reduce";
import {
  type DocWitness,
  isCommit,
  isDoc,
  isMainWitness,
  isRendererWitness,
  isStart,
  type RendererWitness,
  type WitnessEntry,
} from "./witness";

export const CLOCK_SLACK_MS = 5;
export const MAIN_SCRIPT = "apps/desktop/dist/coverage-qualification/main.cjs";
export const RENDERER_PREFIX = "apps/desktop/dist/renderer/";
const FUNCTION_DECLARATION =
  /function\s+(\w+)\s*\([^)]*\)\s*\{\s*(?:globalThis\.)?(m?w)\("(\w+)"\)/g;
const SCRIPT_SRC = /<script\b[^>]*\bsrc="([^"]+)"/g;
const PAGE_SPLIT = /[?#]/;

export type OracleInput = {
  record: LaunchRecord;
  witnesses: WitnessEntry[];
  sources: ReadonlyMap<string, string>;
};

export type DocumentVerdict = {
  window: number;
  document: number;
  url: string;
  state: "written" | "failed";
  reason: string | null;
  missVisible: boolean;
  failures: string[];
};

export type OracleVerdict = {
  documents: DocumentVerdict[];
  failures: string[];
};

type Declaration = { path: string; offset: number; length: number };

export function witnessedFunctions(
  source: string
): { name: string; offset: number; main: boolean }[] {
  const out: { name: string; offset: number; main: boolean }[] = [];
  for (const match of source.matchAll(FUNCTION_DECLARATION)) {
    if (match[1] === match[3]) {
      out.push({
        name: match[1] ?? "",
        offset: match.index,
        main: match[2] === "mw",
      });
    }
  }
  return out;
}

export function functionCount(
  script: ReducedScript,
  offset: number,
  length: number
): number {
  let total = 0;
  for (const fn of script.functions) {
    const first = fn.ranges[0];
    if (first && first[0] === offset && (first[1] ?? 0) < length) {
      total += first[2] ?? 0;
    }
  }
  return total;
}

export function hasLiveRoot(script: ReducedScript, length: number): boolean {
  return script.functions.some((fn) => {
    const first = fn.ranges[0];
    return (
      first !== undefined &&
      first[0] === 0 &&
      (first[1] ?? 0) >= length &&
      (first[2] ?? 0) > 0 &&
      fn.block === true
    );
  });
}

export function pageScripts(
  url: string,
  sources: ReadonlyMap<string, string>
): string[] {
  if (!url.startsWith("app://renderer/")) {
    return [];
  }
  const page =
    url.slice("app://renderer/".length).split(PAGE_SPLIT, 1)[0] ?? "";
  const html = sources.get(`${RENDERER_PREFIX}${page}`);
  if (html === undefined) {
    return [];
  }
  return [...html.matchAll(SCRIPT_SRC)]
    .map((m) => m[1] ?? "")
    .filter((src) => !src.includes(":"))
    .map((src) => `${RENDERER_PREFIX}${src}`);
}

export type CallRange = { before: number; between: number; after: number };

export function placeCalls(
  calls: readonly { t: number }[],
  issued: number,
  result: number
): CallRange {
  const range: CallRange = { before: 0, between: 0, after: 0 };
  for (const call of calls) {
    if (call.t < issued - CLOCK_SLACK_MS) {
      range.before += 1;
    } else if (call.t > result + CLOCK_SLACK_MS) {
      range.after += 1;
    } else {
      range.between += 1;
    }
  }
  return range;
}

function declarations(
  sources: ReadonlyMap<string, string>
): Map<string, Declaration[]> {
  const out = new Map<string, Declaration[]>();
  for (const [path, source] of sources) {
    for (const fn of witnessedFunctions(source)) {
      out.set(fn.name, [
        ...(out.get(fn.name) ?? []),
        { path, offset: fn.offset, length: source.length },
      ]);
    }
  }
  return out;
}

function reportedCount(
  scripts: readonly ReducedScript[],
  decls: readonly Declaration[]
): number {
  let total = 0;
  for (const decl of decls) {
    for (const script of scripts) {
      if (script.path === decl.path) {
        total += functionCount(script, decl.offset, decl.length);
      }
    }
  }
  return total;
}

function missVisible(input: OracleInput, entry: ReducedWindow): boolean {
  if (entry.scripts.length === 0) {
    return true;
  }
  for (const script of entry.scripts) {
    const source = input.sources.get(script.path);
    if (
      script.path.startsWith(RENDERER_PREFIX) &&
      source !== undefined &&
      !hasLiveRoot(script, source.length)
    ) {
      return true;
    }
  }
  const reported = new Set(entry.scripts.map((s) => s.path));
  return pageScripts(entry.urlAtStart, input.sources).some(
    (p) => !reported.has(p)
  );
}

function judgeWritten(
  input: OracleInput,
  entry: ReducedWindow,
  nonces: readonly string[],
  decls: Map<string, Declaration[]>,
  timeOrigin: number
): string[] {
  const where = `window ${entry.window} document ${entry.document}`;
  const take = input.record.status.timings?.takes.find(
    (t) => t.window === entry.window
  );
  if (!take || take.resultMs === null) {
    return [`${where}: written with no take result in status.timings`];
  }
  const issued = timeOrigin + take.issuedMs;
  const result = timeOrigin + take.resultMs;
  const calls: RendererWitness[] = input.witnesses
    .filter(isRendererWitness)
    .filter((e) => nonces.includes(e.nonce));
  const rendererDecls = (name: string) =>
    (decls.get(name) ?? []).filter((d) => d.path.startsWith(RENDERER_PREFIX));
  const names = new Set(calls.map((c) => c.name));
  for (const script of entry.scripts) {
    for (const fn of witnessedFunctions(input.sources.get(script.path) ?? "")) {
      names.add(fn.name);
    }
  }
  const failures: string[] = [];
  for (const name of [...names].sort()) {
    const own = rendererDecls(name);
    if (own.length === 0) {
      continue;
    }
    const range = placeCalls(
      calls.filter((c) => c.name === name),
      issued,
      result
    );
    const reported = reportedCount(entry.scripts, own);
    if (reported < range.before || reported > range.before + range.between) {
      failures.push(
        `${where}: ${name} reported ${reported}, witnessed ${range.before} before the take, ${range.between} between issue and result, ${range.after} after`
      );
    }
  }
  return failures;
}

function checkMain(
  input: OracleInput,
  decls: Map<string, Declaration[]>,
  pid: number
): string[] {
  const main = input.record.status.processes?.main ?? null;
  if (main === null) {
    return ["status.processes.main is null"];
  }
  if (main.pid !== pid) {
    return [
      `status.processes.main.pid ${main.pid} is not the fixture main's pid ${pid}`,
    ];
  }
  if (main.state !== "written") {
    return [];
  }
  const scripts = input.record.processes
    .filter((p) => p.pid === pid && p.threadId === 0)
    .flatMap((p) => p.scripts);
  const calls = input.witnesses.filter(isMainWitness);
  const failures: string[] = [];
  for (const fn of witnessedFunctions(input.sources.get(MAIN_SCRIPT) ?? "")) {
    const witnessed = calls.filter((c) => c.name === fn.name).length;
    const reported = reportedCount(scripts, decls.get(fn.name) ?? []);
    if (reported !== witnessed) {
      failures.push(
        `main: ${fn.name} reported ${reported} over its (pid, 0) files, witnessed ${witnessed}`
      );
    }
  }
  return failures;
}

function checkIdentity(input: OracleInput): string[] {
  const failures: string[] = [];
  const ledger = input.record.status.documents;
  if (!ledger) {
    return ["status.documents is null: the ledger was not judged"];
  }
  const seen = new Set<string>();
  for (const commit of input.witnesses.filter(isCommit)) {
    const row = ledger.rows.find(
      (r) => r.window === commit.wc && r.document === commit.index
    );
    seen.add(`${commit.wc}|${commit.index}`);
    if (!row) {
      failures.push(
        `window ${commit.wc} document ${commit.index} (${commit.url}) committed but has no record row`
      );
    } else if (row.url !== commit.url) {
      failures.push(
        `window ${commit.wc} document ${commit.index}: record url ${row.url}, committed ${commit.url}`
      );
    }
  }
  for (const row of ledger.rows) {
    if (!seen.has(`${row.window}|${row.document}`)) {
      failures.push(
        `record row window ${row.window} document ${row.document} matches no commit the fixture saw`
      );
    }
  }
  if (
    ledger.committed !== ledger.rows.length ||
    ledger.written + ledger.failed !== ledger.committed
  ) {
    failures.push(
      `documents: committed ${ledger.committed}, written ${ledger.written}, failed ${ledger.failed}, rows ${ledger.rows.length}`
    );
  }
  return failures;
}

function judgeRow(
  input: OracleInput,
  row: DocumentRow,
  docs: readonly DocWitness[],
  decls: Map<string, Declaration[]>,
  timeOrigin: number
): DocumentVerdict {
  const entry = input.record.windows.find(
    (w) => w.window === row.window && w.document === row.document
  );
  const item = input.record.status.windowsFailed?.find(
    (f) => f.window === row.window && f.document === row.document
  );
  const verdict: DocumentVerdict = {
    window: row.window,
    document: row.document,
    url: row.url,
    state: row.state,
    reason: row.reason ?? null,
    missVisible: false,
    failures: [],
  };
  if (row.state === "written" && (!entry || item)) {
    verdict.failures.push(
      `written row with ${entry ? "a windowsFailed item" : "no entry"}`
    );
  } else if (row.state === "failed" && (entry || item?.reason !== row.reason)) {
    verdict.failures.push(
      entry
        ? "failed row with an entry"
        : `failed row whose item reason is ${item?.reason}`
    );
  }
  if (entry) {
    const own = docs.filter(
      (d) => d.wc === row.window && d.index === row.document
    );
    for (const d of own) {
      if (d.href.split("#")[0] !== row.url.split("#")[0]) {
        verdict.failures.push(
          `document nonce ${d.nonce} announced ${d.href}, its commit is ${row.url}`
        );
      }
    }
    verdict.failures.push(
      ...judgeWritten(
        input,
        entry,
        own.map((d) => d.nonce),
        decls,
        timeOrigin
      )
    );
    verdict.missVisible = missVisible(input, entry);
  }
  return verdict;
}

export function judgeQualificationLaunch(input: OracleInput): OracleVerdict {
  const start = input.witnesses.find(isStart);
  if (!start) {
    return { documents: [], failures: ["the witness log has no start line"] };
  }
  const decls = declarations(input.sources);
  const failures: string[] = [];
  for (const [name, list] of decls) {
    if (list.length > 1) {
      failures.push(
        `fixture function ${name} is declared in ${list.length} scripts; witnesses cannot tell them apart`
      );
    }
  }
  failures.push(...checkIdentity(input));
  const docs = input.witnesses.filter(isDoc).filter((d) => d.top);
  const documents = (input.record.status.documents?.rows ?? []).map((row) =>
    judgeRow(input, row, docs, decls, start.timeOrigin)
  );
  failures.push(...checkMain(input, decls, start.pid));
  return { documents, failures };
}

export const INSTRUMENT_FILE_PREFIX = "desktop-e2e-coverage";
const PATH_SEPARATOR = /[/\\]/;

export function isInstrumentScriptUrl(url: string): boolean {
  const pathPart = url.split(PAGE_SPLIT, 1)[0] ?? "";
  const name = pathPart.split(PATH_SEPARATOR).at(-1) ?? "";
  return name.startsWith(INSTRUMENT_FILE_PREFIX);
}

export function allFailures(verdict: OracleVerdict): string[] {
  return [...verdict.failures, ...verdict.documents.flatMap((d) => d.failures)];
}
