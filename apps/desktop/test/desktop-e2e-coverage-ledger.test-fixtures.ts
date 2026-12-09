import fs from "node:fs";
import path from "node:path";
import {
  posixRelative,
  walkFiles,
} from "./e2e/helpers/desktop-e2e-coverage-finalize.js";
import {
  KEPT_ENTRIES_DIR,
  type KeptLaunchEntry,
  keptEntrySchema,
} from "./e2e/helpers/desktop-e2e-coverage-keep-raw.js";
import type { JudgeInput } from "./e2e/helpers/desktop-e2e-coverage-ledger.js";
import {
  COVERAGE_EVENTS_FORMAT,
  COVERAGE_FLUSH_FORMAT,
  COVERAGE_TAKE_FORMAT,
  EVENTS_FILE,
  FLUSH_FILE,
  type FlushMarker,
  type LedgerEvent,
  LOG_END_FILE,
  LOG_END_FORMAT,
  type LogEnd,
  parseEvents,
  type RawTake,
} from "./e2e/helpers/desktop-e2e-coverage-ledger-events.js";

export const LAUNCH = "4242-1794520000000-abcd1234";
export const MAIN_PID = 4242;
export const FRAME = "MAINFRAME";
export const APP_PAGE = "app://renderer/main_window/index.html";
export const APP_ENTRY = "app://renderer/main_window/assets/index-xyz.js";
export const APP_CHUNK = "app://renderer/main_window/assets/view-123.js";
export const PRELOAD = "file:///checkout/apps/desktop/dist/main/preload.cjs";

const BUILD = /^app:\/\/renderer\/|\/apps\/desktop\/dist\//;
export const isBuildUrl = (url: string): boolean => BUILD.test(url);

type CtxOptions = { frameId?: string; isDefault?: boolean; name?: string };

export class LaunchLog {
  readonly events: LedgerEvent[] = [];
  readonly takes = new Map<number, RawTake>();
  flush: FlushMarker | null = null;
  endOverride: LogEnd | null | undefined = undefined;
  private now = 0;
  private readonly launch: string;
  private readonly takeSeqs = new Map<number, number>();

  constructor(launch = LAUNCH) {
    this.launch = launch;
    this.push({
      ev: "preload_start",
      format: COVERAGE_EVENTS_FORMAT,
      launch,
      pid: MAIN_PID,
      knobs: {},
    });
  }

  private push(event: Record<string, unknown>): this {
    this.now += 1;
    const [parsed] =
      parseEvents(
        JSON.stringify({ ms: this.now, seq: this.events.length, ...event })
      ) ?? [];
    if (parsed === undefined) {
      throw new Error(`not a preload event: ${JSON.stringify(event)}`);
    }
    this.events.push(parsed);
    return this;
  }

  wait(ms: number): this {
    this.now += ms;
    return this;
  }

  window(wc: number): this {
    return this.push({ ev: "created", wc, type: "window", pid: 0 }).push({
      ev: "attached",
      wc,
      pid: 0,
    });
  }

  attachFailed(wc: number): this {
    return this.push({ ev: "created", wc, type: "window", pid: 0 }).push({
      ev: "attach_failed",
      wc,
      e: "Another debugger is already attached",
    });
  }

  acked(wc: number, pid: number): this {
    return this.push({ ev: "acked", wc, pid });
  }

  startFailed(wc: number): this {
    return this.push({ ev: "start_failed", wc, e: "Profiler is not enabled" });
  }

  nav(wc: number, pid: number, url = APP_PAGE): this {
    return this.push({ ev: "start_nav", wc, url, pid }).push({
      ev: "did_navigate",
      wc,
      url,
      pid,
    });
  }

  inPage(wc: number, pid: number, url: string): this {
    return this.push({ ev: "in_page", wc, url, pid });
  }

  ctx(wc: number, pid: number, id: number, options: CtxOptions = {}): this {
    const isDefault = options.isDefault ?? true;
    return this.push({
      ev: "ctx_created",
      wc,
      pid,
      id,
      uniqueId: `u-${wc}-${pid}-${id}`,
      origin: "app://renderer",
      name: options.name ?? (isDefault ? "" : "Electron Isolated Context"),
      frameId: options.frameId ?? FRAME,
      isDefault,
      type: isDefault ? "default" : "isolated",
    });
  }

  document(wc: number, pid: number, firstId: number): this {
    return this.ctx(wc, pid, firstId, {
      isDefault: false,
      name: "__playwright_utility_world_page",
    })
      .ctx(wc, pid, firstId + 1, { isDefault: false })
      .ctx(wc, pid, firstId + 2);
  }

  clear(wc: number, pid: number): this {
    return this.push({ ev: "ctx_cleared", wc, pid });
  }

  reload(wc: number, pid: number, url = APP_PAGE): this {
    return this.clear(wc, pid).nav(wc, pid, url).clear(wc, pid);
  }

  script(
    wc: number,
    pid: number,
    scriptId: string,
    url: string,
    ctx: number,
    hash = `h-${url}`
  ): this {
    return this.push({ ev: "script", wc, pid, scriptId, url, ctx, hash });
  }

  gone(wc: number): this {
    return this.push({ ev: "gone", wc, reason: "crashed", pid: 0 });
  }

  close(wc: number): this {
    return this.push({ ev: "close", wc });
  }

  destroyed(wc: number): this {
    return this.push({ ev: "destroyed", wc });
  }

  detach(wc: number): this {
    return this.push({ ev: "detach", wc, reason: "target closed" });
  }

  flushBegin(budgetMs = 3500): this {
    this.flush = {
      format: COVERAGE_FLUSH_FORMAT,
      launch: LAUNCH,
      budgetMs,
      mainTakeFile: null,
      done: false,
    };
    return this.push({
      ev: "flush_begin",
      budgetMs,
      plannedMs: budgetMs,
      currentMs: budgetMs,
    }).push({
      ev: "main_take",
      file: `coverage-${MAIN_PID}-1794520000000-0.json`,
      added: 1,
      tookMs: 100,
    });
  }

  takeIssued(wc: number, pid: number, capMs = 1500, deadDocuments = 0): this {
    this.takeSeqs.set(wc, this.events.length);
    return this.push({ ev: "take_issued", wc, pid, capMs, deadDocuments });
  }

  takeResult(
    wc: number,
    pid: number,
    scripts: [string, string][],
    resultPid = pid
  ): this {
    this.takes.set(wc, {
      format: COVERAGE_TAKE_FORMAT,
      launch: this.launch,
      takeSeq: this.takeSeqs.get(wc) ?? -1,
      wc,
      pid,
      issuedMs: this.now,
      resultMs: this.now + 1,
      result: scripts.map(([scriptId, url]) => ({
        scriptId,
        url,
        functions: [
          {
            functionName: "",
            isBlockCoverage: true,
            ranges: [{ startOffset: 0, endOffset: 10, count: 1 }],
          },
        ],
      })),
    });
    return this.push({
      ev: "take_result",
      wc,
      pid: resultPid,
      scripts: scripts.length,
      functions: scripts.length,
    });
  }

  trackFailed(wc: number): this {
    return this.push({
      ev: "track_failed",
      wc,
      e: "listener registration threw",
    });
  }

  startNav(wc: number, pid: number, url: string): this {
    return this.push({ ev: "start_nav", wc, url, pid });
  }

  takeTimeout(wc: number, pid: number, capMs = 1500): this {
    return this.push({ ev: "take_timeout", wc, pid, capMs });
  }

  takeFailed(wc: number, pid: number): this {
    return this.push({ ev: "take_failed", wc, pid, e: "Target closed" });
  }

  take(wc: number, pid: number, scripts: [string, string][]): this {
    return this.takeIssued(wc, pid).takeResult(wc, pid, scripts);
  }

  flushDone(): this {
    if (this.flush) {
      this.flush = {
        ...this.flush,
        done: true,
        mainTakeFile: `coverage-${MAIN_PID}-1794520000000-0.json`,
      };
    }
    return this.push({ ev: "flush_done", flushMs: 200 });
  }

  end(): LogEnd | null {
    if (this.endOverride !== undefined) {
      return this.endOverride;
    }
    return {
      format: LOG_END_FORMAT,
      launch: this.launch,
      lastSeq: this.events.length - 1,
      writeFailed: false,
    };
  }

  input(): JudgeInput {
    return {
      launch: LAUNCH,
      events: this.events,
      takes: this.takes,
      flush: this.flush,
      end: this.end(),
      isBuildUrl,
    };
  }
}

export function cleanLaunch(): LaunchLog {
  return new LaunchLog()
    .window(1)
    .nav(1, 100)
    .document(1, 100, 4)
    .acked(1, 100)
    .script(1, 100, "10", PRELOAD, 5)
    .script(1, 100, "11", APP_ENTRY, 6)
    .script(1, 100, "12", APP_CHUNK, 6)
    .script(1, 100, "13", "node:internal/x", 5)
    .flushBegin()
    .take(1, 100, [
      ["10", PRELOAD],
      ["11", APP_ENTRY],
      ["12", APP_CHUNK],
      ["13", "node:internal/x"],
    ])
    .flushDone();
}

export function writePreloadOutput(launchDir: string, log: LaunchLog): void {
  const renderer = path.join(launchDir, "renderer");
  fs.mkdirSync(renderer, { recursive: true });
  fs.mkdirSync(path.join(launchDir, "main"), { recursive: true });
  fs.writeFileSync(
    path.join(renderer, EVENTS_FILE),
    `${log.events.map((e) => JSON.stringify(e)).join("\n")}\n`
  );
  for (const take of log.takes.values()) {
    fs.writeFileSync(
      path.join(renderer, `take-${take.wc}.json`),
      JSON.stringify(take)
    );
  }
  if (log.flush) {
    fs.writeFileSync(
      path.join(launchDir, FLUSH_FILE),
      JSON.stringify(log.flush)
    );
  }
  const end = log.end();
  if (end) {
    fs.writeFileSync(path.join(renderer, LOG_END_FILE), JSON.stringify(end));
  }
}

export function writeCoverageFile(
  launchDir: string,
  name: string,
  scripts: { url: string; calls?: number }[]
): void {
  fs.writeFileSync(
    path.join(launchDir, "main", name),
    JSON.stringify({
      result: scripts.map(({ url, calls = 1 }) => ({
        scriptId: "1",
        url,
        functions: [
          {
            functionName: "",
            isBlockCoverage: true,
            ranges: [{ startOffset: 0, endOffset: 100, count: 1 }],
          },
          {
            functionName: "f",
            isBlockCoverage: false,
            ranges: [{ startOffset: 10, endOffset: 40, count: calls }],
          },
        ],
      })),
    })
  );
}

export function filesUnder(root: string): string[] {
  return walkFiles(root)
    .map((file) => posixRelative(root, file))
    .sort();
}

export function readEntry(keepDir: string, dirKey: string): KeptLaunchEntry {
  const file = path.join(keepDir, KEPT_ENTRIES_DIR, `${dirKey}.json`);
  return keptEntrySchema.parse(JSON.parse(fs.readFileSync(file, "utf8")));
}
