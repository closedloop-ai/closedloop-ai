import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { keepReducedLaunch } from "./desktop-e2e-coverage-keep-raw";
import { judgeLaunch } from "./desktop-e2e-coverage-ledger";
import {
  coverageFileSchema,
  type FlushMarker,
  readLaunchLedger,
} from "./desktop-e2e-coverage-ledger-events";
import {
  type Census,
  type LaunchTimings,
  launchCensus,
  launchTimings,
} from "./desktop-e2e-coverage-ledger-summary";

export const DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION = "3";
export const RAW_DIR = "raw";
export const TESTS_DIR = "tests";
export const UNATTRIBUTED = "_unattributed";
export const CHECKOUT_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../.."
);
export const COVERAGE_INCOMPLETE_DIR = "incomplete";
export const COVERAGE_INCOMPLETE_SPECS: readonly {
  spec: string;
  reason: string;
}[] = [
  {
    spec: "browser-bridge-sidecar.spec.ts",
    reason:
      "its primary Electron host is spawned through scripts/dev-launch.mjs, not launchElectronOrExplain, so that host's code is not in the record",
  },
];
export const FINALIZE_COMMAND =
  "pnpm -C apps/desktop exec tsx test/e2e/helpers/desktop-e2e-coverage-finalize.ts";
export const KEEP_RAW_SEAL_COMMAND =
  "pnpm -C apps/desktop exec tsx test/e2e/helpers/desktop-e2e-coverage-keep-raw-seal.ts";
export const COVERAGE_LAUNCH_RECORD_FORMAT = "sa-e2e-cov-launch-1";
export const COVERAGE_LAUNCH_STATUS_FORMAT = "sa-e2e-cov-launch-status-1";
export const DESKTOP_DIST_PREFIX = "apps/desktop/dist/";
const APP_RENDERER_ORIGIN = "app://renderer";
const COVERAGE_FILE = /^coverage-(\d+)-\d+-(\d+)\.json$/;
export const ACCOUNTED_KINDS = ["main", "renderer"] as const;
const QUERY_OR_FRAGMENT = /[?#]/;
const LEADING_SLASHES = /^\/+/;

export type ReducedFunction = { ranges: number[][]; block?: true };
export type ReducedScript = {
  path: string;
  sha256?: string;
  functions: ReducedFunction[];
};
export type ReducedProcess = {
  file: string;
  pid: number | null;
  threadId: number | null;
  kind?: string;
  scripts: ReducedScript[];
};
export type ReducedWindow = {
  window: number;
  document: number;
  pageUrl: string | null;
  urlAtStart: string;
  navigations: 0;
  scripts: ReducedScript[];
};
export type DocumentRow = {
  window: number;
  document: number;
  url: string;
  state: "written" | "failed";
  reason?: string;
};
export type MainSummary = {
  pid: number;
  takeFile: string | null;
  state: "written" | "missing";
  files: number;
};
export type LaunchStatus = Record<string, unknown> & {
  windowsFailed?: { window: number; document: number; reason: string }[];
  documents?: {
    committed: number;
    written: number;
    failed: number;
    rows: DocumentRow[];
  } | null;
  droppedLeftovers?: { window: number; document: number; scripts: number }[];
  processes?: {
    accounted: string[];
    main: MainSummary | null;
    census?: Census;
  };
  faultKnobs?: Record<string, unknown>;
  timings?: LaunchTimings;
};
export type LaunchRecord = {
  format: typeof COVERAGE_LAUNCH_RECORD_FORMAT;
  launch: string;
  status: LaunchStatus;
  processes: ReducedProcess[];
  windows: ReducedWindow[];
  dropped: {
    processes: number;
    scripts: number;
    unreadable: string[];
    appScripts: number;
    otherScripts: number;
  };
};

export function desktopBuildPath(
  url: string,
  checkoutRoot: string
): string | null {
  let absolute: string | null = null;
  if (url.startsWith("file://")) {
    try {
      absolute = fileURLToPath(url);
    } catch {
      return null;
    }
  } else if (path.isAbsolute(url)) {
    absolute = url;
  } else if (url.startsWith(`${APP_RENDERER_ORIGIN}/`)) {
    let rel: string;
    try {
      const pathPart = url
        .slice(APP_RENDERER_ORIGIN.length)
        .split(QUERY_OR_FRAGMENT, 1)[0];
      rel = decodeURIComponent(pathPart ?? "").replace(LEADING_SLASHES, "");
    } catch {
      return null;
    }
    const norm = path.posix.normalize(rel);
    if (!rel || norm === "." || norm.startsWith("..")) {
      return null;
    }
    return `${DESKTOP_DIST_PREFIX}renderer/${norm}`;
  }
  if (absolute === null) {
    return null;
  }
  const relative = path.relative(checkoutRoot, absolute);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    return null;
  }
  const posix = relative.split(path.sep).join("/");
  return posix.startsWith(DESKTOP_DIST_PREFIX) ? posix : null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function reduceFunction(raw: unknown): ReducedFunction | null {
  if (!(isRecord(raw) && Array.isArray(raw.ranges))) {
    return null;
  }
  const ranges: number[][] = [];
  for (const range of raw.ranges) {
    if (
      isRecord(range) &&
      typeof range.startOffset === "number" &&
      typeof range.endOffset === "number" &&
      typeof range.count === "number"
    ) {
      ranges.push([range.startOffset, range.endOffset, range.count]);
    }
  }
  return raw.isBlockCoverage === true ? { ranges, block: true } : { ranges };
}

export function isAppScriptUrl(url: string, checkoutRoot: string): boolean {
  return (
    url.startsWith("app://") || desktopBuildPath(url, checkoutRoot) !== null
  );
}

export function reduceScripts(
  scripts: unknown,
  checkoutRoot: string
): { kept: ReducedScript[]; dropped: number; droppedApp: number } {
  const kept: ReducedScript[] = [];
  let dropped = 0;
  let droppedApp = 0;
  for (const script of Array.isArray(scripts) ? scripts : []) {
    const url =
      isRecord(script) && typeof script.url === "string" ? script.url : "";
    const buildPath = desktopBuildPath(url, checkoutRoot);
    if (!(isRecord(script) && buildPath && Array.isArray(script.functions))) {
      dropped += 1;
      droppedApp += isAppScriptUrl(url, checkoutRoot) ? 1 : 0;
      continue;
    }
    const functions = script.functions
      .map(reduceFunction)
      .filter((fn): fn is ReducedFunction => fn !== null);
    const reduced: ReducedScript = { path: buildPath, functions };
    if (typeof script.sha256 === "string") {
      reduced.sha256 = script.sha256;
    }
    kept.push(reduced);
  }
  return { kept, dropped, droppedApp };
}

function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function jsonFiles(dir: string): string[] {
  try {
    return fs
      .readdirSync(dir)
      .filter((name) => name.endsWith(".json"))
      .sort();
  } catch {
    return [];
  }
}

type MainFile = { file: string; pid: number; threadId: number };

function readProcesses(
  mainDir: string,
  checkoutRoot: string,
  record: LaunchRecord
): MainFile[] {
  const files: MainFile[] = [];
  for (const name of jsonFiles(mainDir)) {
    let data: unknown;
    try {
      data = readJson(path.join(mainDir, name));
    } catch {
      record.dropped.unreadable.push(`main/${name}`);
      continue;
    }
    const parsed = coverageFileSchema.safeParse(data);
    if (!parsed.success) {
      record.dropped.unreadable.push(`main/${name}`);
      continue;
    }
    const { kept, dropped, droppedApp } = reduceScripts(
      parsed.data.result,
      checkoutRoot
    );
    record.dropped.scripts += dropped;
    record.dropped.appScripts += droppedApp;
    record.dropped.otherScripts += dropped - droppedApp;
    if (kept.length === 0) {
      record.dropped.processes += 1;
      continue;
    }
    const match = COVERAGE_FILE.exec(name);
    const pid = match ? Number(match[1]) : null;
    const threadId = match ? Number(match[2]) : null;
    if (pid !== null && threadId !== null) {
      files.push({ file: name, pid, threadId });
    }
    record.processes.push({ file: name, pid, threadId, scripts: kept });
  }
  return files;
}

export function reduceLaunchDir(
  launchDir: string,
  checkoutRoot: string
): LaunchRecord {
  const record: LaunchRecord = {
    format: COVERAGE_LAUNCH_RECORD_FORMAT,
    launch: path.basename(launchDir),
    status: {},
    processes: [],
    windows: [],
    dropped: {
      processes: 0,
      scripts: 0,
      unreadable: [],
      appScripts: 0,
      otherScripts: 0,
    },
  };
  try {
    const status = readJson(path.join(launchDir, "launch.json"));
    record.status = isRecord(status) ? status : {};
  } catch {
    record.dropped.unreadable.push("launch.json");
  }
  const files = readProcesses(
    path.join(launchDir, "main"),
    checkoutRoot,
    record
  );
  writeLedger(launchDir, checkoutRoot, record, files);
  return record;
}

export function writeGzipJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, gzipSync(JSON.stringify(data)));
  fs.renameSync(temp, file);
}

export function freeRecordPath(dir: string, base: string): string {
  let candidate = path.join(dir, `${base}.json.gz`);
  for (let n = 1; fs.existsSync(candidate); n += 1) {
    candidate = path.join(dir, `${base}.late-${n}.json.gz`);
  }
  return candidate;
}

export function reduceLaunchInto(
  launchDir: string,
  outDir: string,
  checkoutRoot: string
): string {
  const record = reduceLaunchDir(launchDir, checkoutRoot);
  const target = freeRecordPath(outDir, record.launch);
  writeGzipJson(target, record);
  keepReducedLaunch(launchDir, target);
  fs.rmSync(launchDir, { recursive: true, force: true });
  return target;
}

function faultKnobs(
  status: LaunchStatus,
  preload: Record<string, unknown> | undefined
): Record<string, unknown> {
  const harness = isRecord(status.faultKnobs) ? status.faultKnobs : {};
  return { ...harness, ...(preload ?? {}) };
}

function mainSummary(
  mainPid: number | null,
  flush: FlushMarker | null,
  files: readonly MainFile[]
): MainSummary | null {
  if (mainPid === null) {
    return null;
  }
  const takeFile = flush?.mainTakeFile ?? null;
  const own = files.filter((f) => f.pid === mainPid && f.threadId === 0);
  const written =
    takeFile === null
      ? flush === null && own.length >= 1
      : own.some((f) => f.file === takeFile);
  return {
    pid: mainPid,
    takeFile,
    state: written ? "written" : "missing",
    files: own.length,
  };
}

function writeLedger(
  launchDir: string,
  checkoutRoot: string,
  record: LaunchRecord,
  files: readonly MainFile[]
): void {
  const ledger = readLaunchLedger(launchDir);
  record.dropped.unreadable.push(...ledger.unreadable);
  const events = ledger.events ?? [];
  const start = events[0]?.ev === "preload_start" ? events[0] : undefined;
  const judged =
    ledger.events === null
      ? null
      : judgeLaunch({
          launch: record.launch,
          events: ledger.events,
          takes: ledger.takes,
          flush: ledger.flush,
          end: ledger.end,
          isBuildUrl: (url) => desktopBuildPath(url, checkoutRoot) !== null,
        });
  const status = record.status;
  const mainPid = judged?.mainPid ?? start?.pid ?? null;
  const census = launchCensus(events, mainPid, files);
  for (const proc of record.processes) {
    const known = census.files.find((f) => f.file === proc.file);
    if (known) {
      proc.kind = known.kind;
    }
  }
  status.processes = {
    accounted: [...ACCOUNTED_KINDS],
    main: mainSummary(mainPid, ledger.flush, files),
    census,
  };
  status.faultKnobs = faultKnobs(status, start?.knobs);
  status.timings = launchTimings(events, ledger.flush?.budgetMs ?? null);
  if (judged === null) {
    status.documents = null;
    status.windowsFailed = [];
    status.droppedLeftovers = [];
    return;
  }
  const rows: DocumentRow[] = [];
  const failed: { window: number; document: number; reason: string }[] = [];
  for (const doc of judged.documents) {
    if (doc.reason !== null) {
      failed.push({
        window: doc.window,
        document: doc.document,
        reason: doc.reason,
      });
      rows.push({
        window: doc.window,
        document: doc.document,
        url: doc.url,
        state: "failed",
        reason: doc.reason,
      });
      continue;
    }
    const { kept, dropped, droppedApp } = reduceScripts(
      doc.scripts.map((script) => ({
        ...script,
        sha256: script.sha256 ?? undefined,
      })),
      checkoutRoot
    );
    record.dropped.scripts += dropped;
    record.dropped.appScripts += droppedApp;
    record.dropped.otherScripts += dropped - droppedApp;
    record.windows.push({
      window: doc.window,
      document: doc.document,
      pageUrl: doc.pageUrl,
      urlAtStart: doc.url,
      navigations: 0,
      scripts: kept,
    });
    rows.push({
      window: doc.window,
      document: doc.document,
      url: doc.url,
      state: "written",
    });
  }
  const leftovers = judged.leftovers.reduce((sum, l) => sum + l.scripts, 0);
  record.dropped.scripts +=
    leftovers + judged.notKept.app + judged.notKept.other;
  record.dropped.appScripts += judged.notKept.app;
  record.dropped.otherScripts += judged.notKept.other + judged.leftoverOther;
  const listed = new Set(failed.map((f) => `${f.window}/${f.document}`));
  if (judged.leftovers.some((l) => !listed.has(`${l.window}/${l.document}`))) {
    refuseJudgement(record);
    return;
  }
  status.windowsFailed = failed;
  status.droppedLeftovers = judged.leftovers;
  status.documents = {
    committed: judged.documents.length,
    written: record.windows.length,
    failed: failed.length,
    rows,
  };
  status.windowsSeen = new Set(judged.documents.map((d) => d.window)).size;
  status.windowsWritten = record.windows.length;
}

function refuseJudgement(record: LaunchRecord): void {
  for (const entry of record.windows) {
    record.dropped.scripts += entry.scripts.length;
    record.dropped.appScripts += entry.scripts.length;
  }
  record.windows = [];
  record.status.documents = null;
  record.status.windowsFailed = [];
  record.status.droppedLeftovers = [];
}
