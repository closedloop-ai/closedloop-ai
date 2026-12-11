import { randomBytes } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { gunzipSync } from "node:zlib";
import {
  _electron,
  type ElectronApplication,
  expect,
  test,
} from "@playwright/test";
import {
  type CoverageLaunch,
  instrumentCoverageApp,
  prepareCoverageLaunch,
} from "../e2e/helpers/desktop-e2e-coverage";
import {
  type FaultKnobs,
  QUALIFICATION_KNOBS_ENV,
} from "../e2e/helpers/desktop-e2e-coverage-qualification";
import type { LaunchRecord } from "../e2e/helpers/desktop-e2e-coverage-reduce";
import { judgeQualificationLaunch, type OracleVerdict } from "./oracle";
import {
  CONSUMER_FIXTURES_ENV,
  KEEP_RAW_ENV,
  listFiles,
  qualificationDirs,
  stagingPaths,
} from "./qualification-env";
import { isWindow, parseWitnessLog, type WitnessEntry } from "./witness";

const require = createRequire(import.meta.url);
const ELECTRON_BINARY = require("electron") as unknown as string;
const RECORD_WAIT_MS = 15_000;

export type FixtureLaunchOptions = {
  scenario: string;
  knobs?: FaultKnobs;
  preloads?: string[];
  env?: Record<string, string>;
  coverageDir?: string;
  keepRaw?: string;
};

export type FixtureResult = {
  record: LaunchRecord;
  recordPath: string;
  witnesses: WitnessEntry[];
  sources: Map<string, string>;
  verdict: OracleVerdict;
  roles: Map<string, number>;
  rawCopy: string | null;
};

function readSources(root: string): Map<string, string> {
  const dist = stagingPaths(root).dist;
  const sources = new Map<string, string>();
  for (const rel of listFiles(dist)) {
    sources.set(
      `apps/desktop/dist/${rel}`,
      fs.readFileSync(path.join(dist, rel), "utf8")
    );
  }
  return sources;
}

function withKnobs<T>(knobs: FaultKnobs | undefined, run: () => T): T {
  const previous = process.env[QUALIFICATION_KNOBS_ENV];
  if (knobs === undefined) {
    Reflect.deleteProperty(process.env, QUALIFICATION_KNOBS_ENV);
  } else {
    process.env[QUALIFICATION_KNOBS_ENV] = JSON.stringify(knobs);
  }
  try {
    return run();
  } finally {
    if (previous === undefined) {
      Reflect.deleteProperty(process.env, QUALIFICATION_KNOBS_ENV);
    } else {
      process.env[QUALIFICATION_KNOBS_ENV] = previous;
    }
  }
}

export class FixtureRun {
  readonly app: ElectronApplication;
  readonly launch: CoverageLaunch;
  private readonly witnessFile: string;
  private readonly root: string;
  private readonly rawCopy: string | null;

  constructor(
    app: ElectronApplication,
    launch: CoverageLaunch,
    witnessFile: string,
    root: string,
    rawCopy: string | null
  ) {
    this.app = app;
    this.launch = launch;
    this.witnessFile = witnessFile;
    this.root = root;
    this.rawCopy = rawCopy;
  }

  async ready(): Promise<void> {
    await this.app.evaluate(
      () => (globalThis as { __qualReady?: Promise<boolean> }).__qualReady
    );
  }

  async step(name: string, arg?: unknown): Promise<unknown> {
    return await this.app.evaluate(
      (_electron, [stepName, stepArg]) =>
        (
          globalThis as unknown as {
            __qualSteps: Record<string, (a: unknown) => unknown>;
          }
        ).__qualSteps[stepName as string]?.(stepArg),
      [name, arg] as const
    );
  }

  async close(): Promise<FixtureResult> {
    await this.app.close();
    const recordPath = path.join(
      this.launch.outDir,
      `${this.launch.launch}.json.gz`
    );
    await expect
      .poll(
        () => fs.existsSync(recordPath) && !fs.existsSync(this.launch.rawDir),
        {
          message: `the reduced record ${recordPath}`,
          timeout: RECORD_WAIT_MS,
        }
      )
      .toBe(true);
    const record: LaunchRecord = JSON.parse(
      gunzipSync(fs.readFileSync(recordPath)).toString("utf8")
    );
    const witnesses = parseWitnessLog(
      fs.readFileSync(this.witnessFile, "utf8")
    );
    const sources = readSources(this.root);
    const roles = new Map<string, number>();
    for (const e of witnesses.filter(isWindow)) {
      roles.set(e.role, e.wc);
    }
    return {
      record,
      recordPath,
      witnesses,
      sources,
      verdict: judgeQualificationLaunch({ record, witnesses, sources }),
      roles,
      rawCopy: this.rawCopy,
    };
  }
}

export async function launchFixture(
  options: FixtureLaunchOptions
): Promise<FixtureRun> {
  const { dir, root } = qualificationDirs();
  const staged = stagingPaths(root);
  const runDir = path.join(
    dir,
    "runs",
    `${options.scenario}-${randomBytes(4).toString("hex")}`
  );
  fs.mkdirSync(runDir, { recursive: true });
  const witnessFile = path.join(runDir, "witness.jsonl");
  const env: Record<string, string> = {
    ...(process.env as Record<string, string>),
    COVERAGE_QUALIFICATION_SCENARIO: options.scenario,
    COVERAGE_QUALIFICATION_WITNESS_FILE: witnessFile,
    COVERAGE_QUALIFICATION_USER_DATA: path.join(runDir, "user-data"),
    ...options.env,
  };
  const args = [
    ...(options.preloads ?? []).flatMap((file) => [
      "-r",
      path.join(staged.fixture, file),
    ]),
    path.join(staged.fixture, "main.cjs"),
  ];
  const prepared = withKnobs(options.knobs, () =>
    prepareCoverageLaunch(
      { executablePath: ELECTRON_BINARY, args, env },
      options.coverageDir ?? dir
    )
  );
  if (prepared.launch === null) {
    throw new Error(
      `prepareCoverageLaunch returned no launch: ${prepared.error ?? "no error"}`
    );
  }
  const launch = prepared.launch;
  const app = await _electron.launch(prepared.options);
  const keep = options.keepRaw ?? process.env[KEEP_RAW_ENV];
  const rawCopy = keep
    ? path.join(keep, `${options.scenario}-${launch.launch}`)
    : null;
  if (rawCopy !== null) {
    app.on("close", () => {
      fs.cpSync(launch.rawDir, rawCopy, { recursive: true });
    });
  }
  return new FixtureRun(
    instrumentCoverageApp(app, launch),
    launch,
    witnessFile,
    root,
    rawCopy
  );
}

export async function runFixture(
  options: FixtureLaunchOptions,
  during?: (run: FixtureRun) => Promise<void>
): Promise<FixtureResult> {
  const run = await launchFixture(options);
  try {
    await run.ready();
    if (during) {
      await during(run);
    }
  } catch (error) {
    await run.app.close().catch(() => undefined);
    throw error;
  }
  return await run.close();
}

export function writeConsumerFixture(
  name: string,
  result: FixtureResult,
  expectation: Record<string, unknown>
): void {
  const dir = process.env[CONSUMER_FIXTURES_ENV];
  if (!dir) {
    return;
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(result.recordPath, path.join(dir, `${name}.json.gz`));
  fs.writeFileSync(
    path.join(dir, `${name}.expect.json`),
    `${JSON.stringify({ row: name, test: test.info().title, ...expectation }, null, 2)}\n`
  );
}

export function documentStates(result: FixtureResult): string[] {
  const roleOf = new Map([...result.roles].map(([role, wc]) => [wc, role]));
  return result.verdict.documents.map(
    (d) =>
      `${roleOf.get(d.window) ?? `wc${d.window}`}:${d.document} ${d.state === "written" ? "written" : d.reason}`
  );
}
