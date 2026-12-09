import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { redactKeptFile } from "./desktop-e2e-coverage-keep-raw-redact";
import {
  EVENTS_FILE,
  FLUSH_FILE,
  LOG_END_FILE,
  TAKE_FILE,
} from "./desktop-e2e-coverage-ledger-events";

export const KEEP_RAW_DIR_ENV = "DESKTOP_E2E_COVERAGE_KEEP_RAW_DIR";
export const KEEP_RAW_ENTRY_FORMAT = "sa-e2e-cov-keep-raw-entry-1";
export const KEPT_RECORDS_DIR = "tests";
export const KEPT_UNREDUCED_DIR = "unreduced";
export const KEPT_ENTRIES_DIR = "entries";
export const KEPT_INVENTORY_FILE = "inventory.json";
export const KEPT_TEMP_PREFIX = ".keep-tmp-";
const LAUNCH_STATUS_FILE = "launch.json";
const RENDERER_DIR = "renderer";
const EVENTS_LOG = `${RENDERER_DIR}/${EVENTS_FILE}`;
const RECORD_SUFFIX = ".json.gz";
const ESCAPED = /[.*+?^${}()|[\]\\]/g;
const ANCHORS = /^\^|\$$/g;
const KEPT_FILE = `(?:${RENDERER_DIR}/(?:${[EVENTS_FILE, LOG_END_FILE].map(escaped).join("|")}|${TAKE_FILE.source.replace(ANCHORS, "")})|${[FLUSH_FILE, LAUNCH_STATUS_FILE].map(escaped).join("|")})`;
const KEPT_MEMBER = new RegExp(
  `^(?:${KEPT_RECORDS_DIR}|${KEPT_UNREDUCED_DIR})/(?:[^/.][^/]*/)+${KEPT_FILE}$`
);
export const KEPT_FILE_TAIL = new RegExp(`/${KEPT_FILE}$`);

export const KeptFileState = {
  Copied: "copied",
  Absent: "absent",
  Dropped: "dropped",
  Failed: "failed",
} as const;
export type KeptFileState = (typeof KeptFileState)[keyof typeof KeptFileState];

export const KeptLaunchState = { Kept: "kept", Failed: "failed" } as const;
export type KeptLaunchState =
  (typeof KeptLaunchState)[keyof typeof KeptLaunchState];

export const keptEntrySchema = z.object({
  format: z.literal(KEEP_RAW_ENTRY_FORMAT),
  dir: z.string(),
  record: z.string().nullable(),
  launch: z.string(),
  state: z.enum([KeptLaunchState.Kept, KeptLaunchState.Failed]),
  files: z.record(
    z.string(),
    z.enum([
      KeptFileState.Copied,
      KeptFileState.Absent,
      KeptFileState.Dropped,
      KeptFileState.Failed,
    ])
  ),
  droppedLines: z.record(z.string(), z.number().int().positive()).optional(),
  error: z.string().optional(),
});
export type KeptLaunchEntry = z.infer<typeof keptEntrySchema>;

export function isKeptRawMember(name: string): boolean {
  return name === KEPT_INVENTORY_FILE || KEPT_MEMBER.test(name);
}

export function keepReducedLaunch(launchDir: string, recordPath: string): void {
  const setting = keepSetting();
  if (setting === null) {
    return;
  }
  const launch = path.basename(launchDir);
  try {
    const layout = reducedLayout(launchDir, recordPath);
    if (layout === null) {
      log(launch, `record ${recordPath} is not beside ${launchDir}`);
      return;
    }
    const keepDir = keepDirFor(setting, layout.coverageDir);
    if (keepDir !== null) {
      keepLaunch(keepDir, launchDir, layout.dirKey, layout.record);
    }
  } catch (error) {
    log(launch, describe(error));
  }
}

export function keepUnreducedLaunch(launchDir: string, rawRoot: string): void {
  const setting = keepSetting();
  if (setting === null) {
    return;
  }
  const launch = path.basename(launchDir);
  try {
    const keepDir = keepDirFor(setting, path.dirname(rawRoot));
    if (keepDir === null) {
      return;
    }
    const group = posix(path.relative(rawRoot, path.dirname(launchDir)));
    const dirKey = [KEPT_UNREDUCED_DIR, group, launch]
      .filter((part) => part !== "" && part !== ".")
      .join("/");
    keepLaunch(keepDir, launchDir, dirKey, null);
  } catch (error) {
    log(launch, describe(error));
  }
}

function keepSetting(): string | null {
  return process.env[KEEP_RAW_DIR_ENV] || null;
}

function keepDirFor(value: string, coverageDir: string): string | null {
  if (!path.isAbsolute(value)) {
    log("*", `${KEEP_RAW_DIR_ENV} is not absolute; nothing is kept`);
    return null;
  }
  const keep = path.resolve(value);
  const coverage = path.resolve(coverageDir);
  if (keep.startsWith(coverage) || coverage.startsWith(`${keep}${path.sep}`)) {
    log(
      "*",
      `${KEEP_RAW_DIR_ENV} overlaps the coverage directory; nothing is kept`
    );
    return null;
  }
  return keep;
}

function reducedLayout(
  launchDir: string,
  recordPath: string
): { coverageDir: string; dirKey: string; record: string } | null {
  if (!recordPath.endsWith(RECORD_SUFFIX)) {
    return null;
  }
  let raw = path.dirname(path.resolve(launchDir));
  let tests = path.dirname(path.resolve(recordPath));
  const group: string[] = [];
  while (
    path.basename(raw) === path.basename(tests) &&
    path.dirname(raw) !== raw &&
    path.dirname(tests) !== tests
  ) {
    group.unshift(path.basename(raw));
    raw = path.dirname(raw);
    tests = path.dirname(tests);
  }
  if (path.dirname(raw) !== path.dirname(tests) || raw === tests) {
    return null;
  }
  const base = path.basename(recordPath).slice(0, -RECORD_SUFFIX.length);
  const parts = [path.basename(tests), ...group];
  return {
    coverageDir: path.dirname(raw),
    dirKey: [...parts, base].join("/"),
    record: [...parts, `${base}${RECORD_SUFFIX}`].join("/"),
  };
}

function keptNames(launchDir: string): string[] {
  let takes: string[] = [];
  try {
    takes = fs
      .readdirSync(path.join(launchDir, RENDERER_DIR))
      .filter((name) => TAKE_FILE.test(name))
      .sort();
  } catch (error) {
    if (!isMissing(error)) {
      throw new Error(`${RENDERER_DIR}/ unreadable: ${describe(error)}`);
    }
  }
  return [
    FLUSH_FILE,
    LAUNCH_STATUS_FILE,
    EVENTS_LOG,
    `${RENDERER_DIR}/${LOG_END_FILE}`,
    ...takes.map((name) => `${RENDERER_DIR}/${name}`),
  ];
}

function copyOne(
  source: string,
  target: string,
  lines: boolean
): { state: KeptFileState; droppedLines: number } {
  let stat: fs.Stats;
  try {
    stat = fs.lstatSync(source);
  } catch (error) {
    return {
      state: isMissing(error) ? KeptFileState.Absent : KeptFileState.Failed,
      droppedLines: 0,
    };
  }
  if (!stat.isFile()) {
    return { state: KeptFileState.Failed, droppedLines: 0 };
  }
  try {
    const { bytes, droppedLines } = redactKeptFile(
      fs.readFileSync(source),
      lines
    );
    if (bytes === null) {
      return { state: KeptFileState.Dropped, droppedLines: 0 };
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes, { flag: "wx" });
    return { state: KeptFileState.Copied, droppedLines };
  } catch {
    return { state: KeptFileState.Failed, droppedLines: 0 };
  }
}

function keepLaunch(
  keepDir: string,
  launchDir: string,
  dirKey: string,
  record: string | null
): void {
  const launch = path.basename(launchDir);
  const finalDir = path.join(keepDir, ...dirKey.split("/"));
  const temp = path.join(
    path.dirname(finalDir),
    `${KEPT_TEMP_PREFIX}${path.basename(finalDir)}-${process.pid}-${randomBytes(4).toString("hex")}`
  );
  const files: Record<string, KeptFileState> = {};
  const droppedLines: Record<string, number> = {};
  let error: string | undefined;
  try {
    if (fs.existsSync(finalDir)) {
      throw new Error("a kept directory already exists under this key");
    }
    fs.mkdirSync(temp, { recursive: true });
    for (const name of keptNames(launchDir)) {
      const kept = copyOne(
        path.join(launchDir, ...name.split("/")),
        path.join(temp, ...name.split("/")),
        name === EVENTS_LOG
      );
      files[name] = kept.state;
      if (kept.droppedLines > 0) {
        droppedLines[name] = kept.droppedLines;
      }
    }
    const failed = Object.keys(files).filter(
      (name) => files[name] === KeptFileState.Failed
    );
    if (failed.length > 0) {
      throw new Error(`not copied: ${failed.join(", ")}`);
    }
    fs.renameSync(temp, finalDir);
  } catch (caught) {
    error = describe(caught);
    log(launch, error);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  writeEntry(keepDir, {
    format: KEEP_RAW_ENTRY_FORMAT,
    dir: dirKey,
    record,
    launch,
    state: error === undefined ? KeptLaunchState.Kept : KeptLaunchState.Failed,
    files,
    ...(Object.keys(droppedLines).length === 0 ? {} : { droppedLines }),
    ...(error === undefined ? {} : { error }),
  });
}

function writeEntry(keepDir: string, entry: KeptLaunchEntry): void {
  try {
    const file = path.join(
      keepDir,
      KEPT_ENTRIES_DIR,
      ...`${entry.dir}.json`.split("/")
    );
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temp = `${file}${KEPT_TEMP_PREFIX}${process.pid}`;
    fs.writeFileSync(temp, `${JSON.stringify(entry)}\n`);
    fs.renameSync(temp, file);
  } catch (error) {
    log(entry.launch, `inventory entry not written (${describe(error)})`);
  }
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

function posix(relative: string): string {
  return relative.split(path.sep).join("/");
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function log(launch: string, message: string): void {
  console.log(
    `[desktop-e2e-coverage] raw evidence not kept (launch ${launch}): ${message}`
  );
}

function escaped(name: string): string {
  return name.replace(ESCAPED, String.raw`\$&`);
}
