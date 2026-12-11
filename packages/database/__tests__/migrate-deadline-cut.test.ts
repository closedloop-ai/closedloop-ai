import { afterEach, describe, expect, it, vi } from "vitest";
import {
  __resetMigrateTelemetryForTests,
  cutMigrateRunsAtDeadline,
  flushMigrateTelemetry,
  type MigrateDeployEvent,
  MigrateGateOutcome,
  MigrateOutcome,
} from "../scripts/migrate-telemetry";
import {
  applyMigrationsToSchema,
  type MigrationPipelineDeps,
} from "../scripts/migration-pipeline";

const SCHEMA = "preview_deadline";
const GATE_WAIT_MS = 7;
const VERCEL_KEYED_ENV = {
  VERCEL: "1",
  DD_API_KEY: "dd-key",
  DD_SITE: "datadoghq.eu",
} as NodeJS.ProcessEnv;

const originalVercel = process.env.VERCEL;

afterEach(() => {
  __resetMigrateTelemetryForTests();
  vi.restoreAllMocks();
  if (originalVercel === undefined) {
    Reflect.deleteProperty(process.env, "VERCEL");
  } else {
    process.env.VERCEL = originalVercel;
  }
});

function makeStalledDeps(): {
  deps: Partial<MigrationPipelineDeps>;
  reachedMigrate: Promise<void>;
  settleMigrate: () => void;
} {
  let signalReached: () => void = () => undefined;
  const reachedMigrate = new Promise<void>((resolve) => {
    signalReached = resolve;
  });
  let settleMigrate: () => void = () => undefined;
  const deps: Partial<MigrationPipelineDeps> = {
    probePreviewSchemaAtHead: vi.fn(() => Promise.resolve(false)),
    assertMigrateRoleOwnsSchema: vi.fn(() => Promise.resolve()),
    prestampSkippableMigrationsViaSql: vi.fn(() => Promise.resolve()),
    plainBuildPreviewConcurrentIndexes: vi.fn(() => Promise.resolve()),
    withMigrationSerializeLock: vi.fn((opts, fn) => {
      opts.onOutcome?.(MigrateGateOutcome.Acquired, GATE_WAIT_MS);
      return fn();
    }),
    runMigrate: vi.fn(() => {
      signalReached();
      return new Promise<boolean>((resolve) => {
        settleMigrate = () => resolve(false);
      });
    }),
    cloneDataFromPublic: vi.fn(() => Promise.resolve()),
    sweepInvalidIndexes: vi.fn(() => Promise.resolve([])),
    runPreviewSeed: vi.fn(),
    readVibeEnvironmentMarker: vi.fn(() => Promise.resolve(null)),
    writeVibeEnvironmentMarker: vi.fn(() => Promise.resolve()),
  };
  return { deps, reachedMigrate, settleMigrate: () => settleMigrate() };
}

async function startStalledRun(schema: string | null): Promise<{
  settleMigrate: () => void;
  finished: Promise<unknown>;
}> {
  process.env.VERCEL = "1";
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const { deps, reachedMigrate, settleMigrate } = makeStalledDeps();
  const finished = applyMigrationsToSchema(
    "postgres://x",
    schema,
    undefined,
    { isNew: false },
    deps
  ).catch(() => undefined);
  await reachedMigrate;
  return { settleMigrate, finished };
}

async function startStalledAfterMigrate(): Promise<void> {
  process.env.VERCEL = "1";
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  const { deps } = makeStalledDeps();
  let signalReachedBuild: () => void = () => undefined;
  const reachedBuild = new Promise<void>((resolve) => {
    signalReachedBuild = resolve;
  });
  applyMigrationsToSchema(
    "postgres://x",
    SCHEMA,
    undefined,
    { isNew: false },
    {
      ...deps,
      runMigrate: vi.fn(() => Promise.resolve(false)),
      plainBuildPreviewConcurrentIndexes: vi.fn(() => {
        signalReachedBuild();
        return new Promise<void>(() => undefined);
      }),
    }
  ).catch(() => undefined);
  await reachedBuild;
}

async function flushAndReadEvents(): Promise<MigrateDeployEvent[]> {
  const fetchImpl = vi.fn((_url: string, _init: RequestInit) =>
    Promise.resolve(new Response(null))
  );
  await flushMigrateTelemetry({ env: VERCEL_KEYED_ENV, fetchImpl });
  if (fetchImpl.mock.calls.length === 0) {
    return [];
  }
  return JSON.parse(
    fetchImpl.mock.calls[0][1].body as string
  ) as MigrateDeployEvent[];
}

describe("deadline-cut migrate telemetry (ISS-6837)", () => {
  it("flushes a partial event for a run cut mid-migrate, carrying the phase detail known at cut-off", async () => {
    await startStalledRun(SCHEMA);

    expect(cutMigrateRunsAtDeadline(SCHEMA)).toBe(1);

    const events = await flushAndReadEvents();
    expect(events).toHaveLength(1);
    expect(events[0].schema).toBe(SCHEMA);
    expect(events[0].outcome).toBe(MigrateOutcome.DeadlineCut);
    expect(events[0].gate_outcome).toBe(MigrateGateOutcome.Acquired);
    expect(events[0].gate_wait_ms).toBe(GATE_WAIT_MS);
    expect(events[0].migrate_started_at).not.toBeNull();
    expect(events[0].migrate_ms).toBeNull();
  });

  it("cuts only the schema whose caller expired, leaving a sibling run in flight", async () => {
    await startStalledRun(SCHEMA);
    await startStalledRun("preview_other");

    expect(cutMigrateRunsAtDeadline(SCHEMA)).toBe(1);

    const events = await flushAndReadEvents();
    expect(events.map((event) => event.schema)).toEqual([SCHEMA]);
    expect(cutMigrateRunsAtDeadline("preview_other")).toBe(1);
  });

  it("still emits the terminal event when the abandoned migrate finishes after the cut", async () => {
    const { settleMigrate, finished } = await startStalledRun(SCHEMA);
    expect(cutMigrateRunsAtDeadline(SCHEMA)).toBe(1);

    settleMigrate();
    await finished;

    const events = await flushAndReadEvents();
    expect(events.map((event) => event.outcome)).toEqual([
      MigrateOutcome.DeadlineCut,
      MigrateOutcome.Ok,
    ]);
    expect(events[0].migrate_run_id).toBe(events[1].migrate_run_id);
    expect(events[0].migrate_ms).toBeNull();
    expect(events[1].migrate_ms).not.toBeNull();
  });

  it("does not cut a run that already finished normally", async () => {
    process.env.VERCEL = "1";
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const { deps } = makeStalledDeps();
    await applyMigrationsToSchema(
      "postgres://x",
      SCHEMA,
      undefined,
      { isNew: false },
      { ...deps, runMigrate: vi.fn(() => Promise.resolve(false)) }
    );

    expect(cutMigrateRunsAtDeadline(SCHEMA)).toBe(0);

    const events = await flushAndReadEvents();
    expect(events).toHaveLength(1);
    expect(events[0].outcome).toBe(MigrateOutcome.Ok);
  });

  it("carries the measured migrate_ms when the cut lands in a post-migrate phase", async () => {
    await startStalledAfterMigrate();

    expect(cutMigrateRunsAtDeadline(SCHEMA)).toBe(1);

    const events = await flushAndReadEvents();
    expect(events).toHaveLength(1);
    expect(events[0].outcome).toBe(MigrateOutcome.DeadlineCut);
    expect(events[0].migrate_started_at).not.toBeNull();
    expect(events[0].migrate_ms).not.toBeNull();
  });
});
