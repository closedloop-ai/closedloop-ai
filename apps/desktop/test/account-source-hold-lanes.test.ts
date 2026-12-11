import {
  mkdtempSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import type {
  HarnessCollector,
  NormalizedSession,
} from "../src/main/collectors/types.js";
import type { OwnerStampedSession } from "../src/main/database/session-owner-identity.js";
import {
  createTranscriptSyncStore,
  type TranscriptObserveInput,
} from "../src/main/database/transcript-sync-store.js";
import type { AccountSourceHold } from "../src/main/session/account-source-hold.js";
import { serializeSessionToJsonl } from "../src/main/transcript-sync/opencode-materializer.js";
import { TranscriptDrainQueue } from "../src/main/transcript-sync/transcript-drain-queue.js";
import { observeTranscriptRef } from "../src/main/transcript-sync/transcript-observe.js";
import type { TranscriptSyncExecutor } from "../src/main/transcript-sync/transcript-sync-executor.js";
import { TranscriptSourceHarness } from "../src/main/transcript-sync/transcript-sync-types.js";
import { TranscriptSyncStatus } from "../src/shared/transcript-sync-status-contract.js";
import {
  fakeExecutor,
  fakeStore,
  fingerprint,
  makeService,
} from "./helpers/transcript-sync-fixtures.js";
import { createMemoryIngestStoreProvider } from "./ingest-store-test-utils.js";
import { makeSession } from "./normalized-session-test-utils.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const NOW = "2026-11-02T00:00:00.000Z";
const COMPUTE_TARGET = "ct-1";
const HELD_MTIME_MS = 1_000_000;
const FREE_MTIME_MS = 2_000_000;
const OWNER = "session-owned-by-the-new-account";
const NEXT_ACCOUNT = { userId: "user-b", organizationId: "org-b" };

const IMPORT_FAILED = { failed: true } as const;

const isHeldBefore = (mtimeMs: number | null) =>
  mtimeMs === null || mtimeMs <= HELD_MTIME_MS;

function fakeHold(
  overrides: Partial<AccountSourceHold> = {}
): AccountSourceHold {
  const parsed = new Map<string, string>();
  return {
    sync: () => false,
    isHeld: isHeldBefore,
    ownerForImport: () => NEXT_ACCOUNT,
    noteParsedHold: (source, fingerprint) => parsed.set(source, fingerprint),
    isParsedHold: (source, fingerprint) => parsed.get(source) === fingerprint,
    ...overrides,
  };
}

function runImport(input: {
  collector: HarnessCollector;
  stateDir: string;
  accountHold: AccountSourceHold;
  importSession: (session: NormalizedSession) => unknown;
  listExistingSessionIds?: () => Promise<Set<string>>;
}): Promise<void> {
  return new Promise((resolve) => {
    const manager = new CollectorManager({
      importer: {
        importSession: (session) =>
          Promise.resolve({
            skipped: false,
            reactivated: false,
            ...(input.importSession(session) === IMPORT_FAILED
              ? IMPORT_FAILED
              : {}),
          }),
      },
      accountHold: input.accountHold,
      listExistingSessionIds: input.listExistingSessionIds,
      stateDir: input.stateDir,
      ingestStores: createMemoryIngestStoreProvider().provider,
      emit: () => undefined,
      getCollectionMode: () => "disabled",
      catchupPollMs: null,
      cooperativeDelay: () => Promise.resolve(),
      onBootImportComplete: () => {
        manager.stop().then(resolve, resolve);
      },
      collectors: [input.collector],
    });
    manager.start();
  });
}

describe("importer hold", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "account-source-hold-import-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const fileWrittenAt = (name: string, mtimeMs: number): string => {
    const source = join(dir, name);
    writeFileSync(source, "{}\n");
    utimesSync(source, mtimeMs / 1000, mtimeMs / 1000);
    return source;
  };

  const collectorOver = (
    sources: string[],
    parse: HarnessCollector["parse"]
  ): HarnessCollector => ({
    key: "codex",
    cacheName: "codex",
    allowUnscopedSourceAdmission: true,
    watchRoots: () => [],
    watchMatch: () => true,
    listSources: () => [...sources],
    parse,
  });

  it("never parses or writes a held file, and the pass still completes", async () => {
    const held = fileWrittenAt("held.jsonl", HELD_MTIME_MS);
    const free = fileWrittenAt("free.jsonl", FREE_MTIME_MS);
    const parse = vi.fn((source: string) =>
      Promise.resolve([makeSession({ sessionId: `session-${source}` })])
    );
    const imported: string[] = [];

    await runImport({
      collector: collectorOver([held, free], parse),
      stateDir: join(dir, "state"),
      accountHold: fakeHold(),
      importSession: (session) => imported.push(session.sessionId),
    });

    expect(imported).toEqual([`session-${free}`]);
    expect(parse.mock.calls.map(([source]) => source)).toEqual([free]);
  });

  it("drops the write when the account changes during the parse", async () => {
    const source = fileWrittenAt("late.jsonl", FREE_MTIME_MS);
    let accountChanged = false;
    const imported: string[] = [];

    await runImport({
      collector: collectorOver([source], () => {
        accountChanged = true;
        return Promise.resolve([
          makeSession({ sessionId: "parsed-under-the-old-account" }),
        ]);
      }),
      stateDir: join(dir, "state"),
      accountHold: fakeHold({ isHeld: () => accountChanged }),
      importSession: (session) => imported.push(session.sessionId),
    });

    expect(imported).toEqual([]);
  });

  it("fixes each session's owner when it is taken", async () => {
    const source = fileWrittenAt("owned.jsonl", FREE_MTIME_MS);
    const owners: unknown[] = [];

    await runImport({
      collector: collectorOver([source], () =>
        Promise.resolve([makeSession({ sessionId: "owned" })])
      ),
      stateDir: join(dir, "state"),
      accountHold: fakeHold(),
      importSession: (session) =>
        owners.push((session as OwnerStampedSession).importOwner),
    });

    expect(owners).toEqual([NEXT_ACCOUNT]);
  });

  it("holds a new session that began under another account", async () => {
    const source = fileWrittenAt("spanning.jsonl", FREE_MTIME_MS);
    const imported: string[] = [];
    const startedAt = new Date(HELD_MTIME_MS).toISOString();

    await runImport({
      collector: collectorOver([source], () =>
        Promise.resolve([makeSession({ sessionId: "spanning", startedAt })])
      ),
      stateDir: join(dir, "state"),
      accountHold: fakeHold(),
      importSession: (session) => imported.push(session.sessionId),
    });

    expect(imported).toEqual([]);
  });

  it("keeps importing a session whose row already exists", async () => {
    const source = fileWrittenAt("resumed.jsonl", FREE_MTIME_MS);
    const imported: string[] = [];
    const startedAt = new Date(HELD_MTIME_MS).toISOString();

    await runImport({
      collector: collectorOver([source], () =>
        Promise.resolve([makeSession({ sessionId: "resumed", startedAt })])
      ),
      stateDir: join(dir, "state"),
      accountHold: fakeHold(),
      listExistingSessionIds: () => Promise.resolve(new Set(["resumed"])),
      importSession: (session) => imported.push(session.sessionId),
    });

    expect(imported).toEqual(["resumed"]);
  });

  it("reads the existing session ids once per pass, not once per source", async () => {
    const sources = ["a", "b", "c"].map((name) =>
      fileWrittenAt(`${name}.jsonl`, FREE_MTIME_MS)
    );
    const startedAt = new Date(HELD_MTIME_MS).toISOString();
    const imported: string[] = [];
    const listExistingSessionIds = vi.fn(() =>
      Promise.resolve(new Set(sources))
    );

    await runImport({
      collector: collectorOver(sources, (source) =>
        Promise.resolve([makeSession({ sessionId: source, startedAt })])
      ),
      stateDir: join(dir, "state"),
      accountHold: fakeHold(),
      listExistingSessionIds,
      importSession: (session) => imported.push(session.sessionId),
    });

    expect(imported).toEqual(sources);
    expect(listExistingSessionIds).toHaveBeenCalledTimes(1);
  });

  it("reuses the ids the scan already loaded instead of reading them again", async () => {
    const source = fileWrittenAt("resumed.jsonl", FREE_MTIME_MS);
    const startedAt = new Date(HELD_MTIME_MS).toISOString();
    const imported: string[] = [];
    const listExistingSessionIds = vi.fn(() =>
      Promise.resolve(new Set(["resumed"]))
    );

    await runImport({
      collector: {
        ...collectorOver([source], () =>
          Promise.resolve([makeSession({ sessionId: "resumed", startedAt })])
        ),
        sessionIdForSource: () => "resumed",
      } as HarnessCollector,
      stateDir: join(dir, "state"),
      accountHold: fakeHold(),
      listExistingSessionIds,
      importSession: (session) => imported.push(session.sessionId),
    });

    expect(imported).toEqual(["resumed"]);
    expect(listExistingSessionIds).toHaveBeenCalledTimes(1);
  });

  it("does not parse an unchanged held source again", async () => {
    const source = fileWrittenAt("spanning.jsonl", FREE_MTIME_MS);
    const startedAt = new Date(HELD_MTIME_MS).toISOString();
    const parse = vi.fn(() =>
      Promise.resolve([makeSession({ sessionId: "spanning", startedAt })])
    );
    const accountHold = fakeHold();
    const pass = () =>
      runImport({
        collector: collectorOver([source], parse),
        stateDir: join(dir, "state"),
        accountHold,
        importSession: () => undefined,
      });

    await pass();
    await pass();

    expect(parse).toHaveBeenCalledTimes(1);
  });

  it("judges a batch source's sessions one by one", async () => {
    const source = fileWrittenAt("opencode.db", FREE_MTIME_MS);
    const heldAt = new Date(HELD_MTIME_MS).toISOString();
    const freeAt = new Date(FREE_MTIME_MS).toISOString();
    const imported: string[] = [];
    const collector = {
      ...collectorOver([source], () =>
        Promise.resolve([
          makeSession({ sessionId: "held", endedAt: heldAt }),
          makeSession({ sessionId: "free", endedAt: freeAt }),
        ])
      ),
      batch: true,
      markSourceImported: () => true,
    } as HarnessCollector;

    await runImport({
      collector,
      stateDir: join(dir, "state"),
      accountHold: fakeHold(),
      importSession: (session) => imported.push(session.sessionId),
    });

    expect(imported).toEqual(["free"]);
  });

  it("retries a mixed batch whose kept session failed to import", async () => {
    const source = fileWrittenAt("opencode.db", FREE_MTIME_MS);
    const heldAt = new Date(HELD_MTIME_MS).toISOString();
    const freeAt = new Date(FREE_MTIME_MS).toISOString();
    const collector = {
      ...collectorOver([source], () =>
        Promise.resolve([
          makeSession({ sessionId: "held", endedAt: heldAt }),
          makeSession({ sessionId: "free", endedAt: freeAt }),
        ])
      ),
      batch: true,
      markSourceImported: () => true,
      sourceFingerprint: () => "store-revision-1",
    } as HarnessCollector;
    const accountHold = fakeHold();
    const attempts: string[] = [];
    const pass = (failed: boolean) =>
      runImport({
        collector,
        stateDir: join(dir, "state"),
        accountHold,
        importSession: (session) => {
          attempts.push(session.sessionId);
          return failed ? IMPORT_FAILED : undefined;
        },
      });

    await pass(true);
    await pass(false);

    expect(attempts).toEqual(["free", "free"]);
  });
});

describe("transcript lane hold", () => {
  const observeInput = (
    overrides: Partial<TranscriptObserveInput> = {}
  ): TranscriptObserveInput => ({
    externalSessionId: OWNER,
    fileKey: "main",
    sourceHarness: "claude",
    sourcePath: "projects/p/session.jsonl",
    sourcePathHash: "hash",
    mtimeMs: HELD_MTIME_MS,
    size: 500,
    syncClass: "live",
    now: NOW,
    ...overrides,
  });

  const unusedExecutor = (): TranscriptSyncExecutor & {
    syncFile: ReturnType<typeof vi.fn>;
  } => ({ syncFile: vi.fn() }) as never;

  it("records a held file with no session row as idle, and queues it once released", async () => {
    const { prisma, close } = await openTestPrisma();
    try {
      const store = createTranscriptSyncStore(prisma);
      const held = await store.observe(observeInput({ heldForAccount: true }));
      expect(held.status).toBe(TranscriptSyncStatus.Idle);

      const released = await store.observe(observeInput());
      expect(released.status).toBe(TranscriptSyncStatus.Queued);
    } finally {
      await close();
    }
  });

  it("reads the hold from the file's own mtime", async () => {
    const dir = mkdtempSync(join(tmpdir(), "account-source-hold-observe-"));
    const { prisma, close } = await openTestPrisma();
    try {
      const store = createTranscriptSyncStore(prisma);
      const sourcePath = join(dir, "session.jsonl");
      writeFileSync(sourcePath, "{}\n");
      utimesSync(sourcePath, HELD_MTIME_MS / 1000, HELD_MTIME_MS / 1000);
      const isHeld = vi.fn(isHeldBefore);

      await observeTranscriptRef(
        {
          statFile: (path) => {
            const stat = statSync(path);
            return Promise.resolve({ mtimeMs: stat.mtimeMs, size: stat.size });
          },
          hashPath: () => "hash",
          getComputeTargetId: () => COMPUTE_TARGET,
          getAccountHold: () => ({ isHeld }),
          now: () => NOW,
        },
        store,
        {
          externalSessionId: OWNER,
          fileKey: "main",
          sourceHarness: "claude",
          sourcePath,
        },
        "live"
      );

      expect(isHeld).toHaveBeenCalledWith(HELD_MTIME_MS);
      const row = await store.get(OWNER, "main");
      expect(row?.status).toBe(TranscriptSyncStatus.Idle);
    } finally {
      await close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("holds a file that began under the old account and is still being written", async () => {
    const { prisma, close } = await openTestPrisma();
    try {
      const store = createTranscriptSyncStore(prisma);
      await observeTranscriptRef(
        {
          statFile: () =>
            Promise.resolve({
              mtimeMs: FREE_MTIME_MS,
              birthtimeMs: HELD_MTIME_MS,
              size: 500,
            }),
          hashPath: () => "hash",
          getComputeTargetId: () => COMPUTE_TARGET,
          getAccountHold: () => ({ isHeld: isHeldBefore }),
          now: () => NOW,
        },
        store,
        {
          externalSessionId: OWNER,
          fileKey: "main",
          sourceHarness: "claude",
          sourcePath: "projects/p/spanning.jsonl",
        },
        "live"
      );

      const row = await store.get(OWNER, "main");
      expect(row?.status).toBe(TranscriptSyncStatus.Idle);
    } finally {
      await close();
    }
  });

  it.each([
    {
      sessionAtMs: HELD_MTIME_MS,
      statAtMs: FREE_MTIME_MS,
      status: TranscriptSyncStatus.Idle,
    },
    {
      sessionAtMs: FREE_MTIME_MS,
      statAtMs: HELD_MTIME_MS,
      status: TranscriptSyncStatus.Queued,
    },
  ])(
    "judges a materialized file by its session's time, not the projection's ($status)",
    async ({ sessionAtMs, statAtMs, status }) => {
      const dir = mkdtempSync(
        join(tmpdir(), "account-source-hold-materialized-")
      );
      const { prisma, close } = await openTestPrisma();
      try {
        const store = createTranscriptSyncStore(prisma);
        const sourcePath = join(dir, "main.jsonl");
        const sessionAt = new Date(sessionAtMs).toISOString();
        writeFileSync(
          sourcePath,
          serializeSessionToJsonl(
            makeSession({
              sessionId: OWNER,
              startedAt: sessionAt,
              endedAt: sessionAt,
            })
          )
        );
        await observeTranscriptRef(
          {
            statFile: () =>
              Promise.resolve({
                mtimeMs: statAtMs,
                birthtimeMs: statAtMs,
                size: 500,
              }),
            hashPath: () => "hash",
            getComputeTargetId: () => COMPUTE_TARGET,
            getAccountHold: () => ({ isHeld: isHeldBefore }),
            now: () => NOW,
          },
          store,
          {
            externalSessionId: OWNER,
            fileKey: "main",
            sourceHarness: TranscriptSourceHarness.OpenCode,
            sourcePath,
          },
          "live"
        );

        const row = await store.get(OWNER, "main");
        expect(row?.status).toBe(status);
      } finally {
        await close();
        rmSync(dir, { recursive: true, force: true });
      }
    }
  );

  it("queues a free file on a filesystem that reports no birthtime", async () => {
    const { prisma, close } = await openTestPrisma();
    try {
      const store = createTranscriptSyncStore(prisma);
      await observeTranscriptRef(
        {
          statFile: () =>
            Promise.resolve({
              mtimeMs: FREE_MTIME_MS,
              birthtimeMs: 0,
              size: 500,
            }),
          hashPath: () => "hash",
          getComputeTargetId: () => COMPUTE_TARGET,
          getAccountHold: () => ({ isHeld: isHeldBefore }),
          now: () => NOW,
        },
        store,
        {
          externalSessionId: OWNER,
          fileKey: "main",
          sourceHarness: "claude",
          sourcePath: "projects/p/no-birthtime.jsonl",
        },
        "live"
      );

      const row = await store.get(OWNER, "main");
      expect(row?.status).toBe(TranscriptSyncStatus.Queued);
    } finally {
      await close();
    }
  });

  it("withdraws a row queued under the old account instead of draining it", async () => {
    const { prisma, close } = await openTestPrisma();
    try {
      const store = createTranscriptSyncStore(prisma);
      await store.observe(observeInput());
      const executor = unusedExecutor();
      const drain = new TranscriptDrainQueue({
        shouldRun: () => true,
        resolveRuntime: () => ({ store, executor }),
        getComputeTargetId: () => COMPUTE_TARGET,
        getAccountHold: () => fakeHold(),
        now: () => NOW,
        log: () => undefined,
        concurrency: 2,
      });

      await drain.drainOnce();

      expect(executor.syncFile).not.toHaveBeenCalled();
      const row = await store.get(OWNER, "main");
      expect(row?.status).toBe(TranscriptSyncStatus.Idle);

      const released = await store.observe(observeInput());
      expect(released.status).toBe(TranscriptSyncStatus.Queued);
    } finally {
      await close();
    }
  });

  it("withdraws a queued row that began under the old account, as observe and the collector judge it", async () => {
    const { prisma, close } = await openTestPrisma();
    try {
      const store = createTranscriptSyncStore(prisma);
      await store.observe(observeInput({ mtimeMs: FREE_MTIME_MS }));
      const executor = unusedExecutor();
      const drain = new TranscriptDrainQueue({
        shouldRun: () => true,
        resolveRuntime: () => ({ store, executor }),
        getComputeTargetId: () => COMPUTE_TARGET,
        getAccountHold: () => fakeHold(),
        statFile: () =>
          Promise.resolve({
            mtimeMs: FREE_MTIME_MS,
            birthtimeMs: HELD_MTIME_MS,
            size: 500,
          }),
        now: () => NOW,
        log: () => undefined,
        concurrency: 2,
      });

      await drain.drainOnce();

      expect(executor.syncFile).not.toHaveBeenCalled();
      const row = await store.get(OWNER, "main");
      expect(row?.status).toBe(TranscriptSyncStatus.Idle);
    } finally {
      await close();
    }
  });

  it("the sync service hands the drain the stat its hold judges a row's start by", async () => {
    const store = fakeStore([fingerprint({ lastMtimeMs: FREE_MTIME_MS })]);
    const syncFile = vi.fn(() => Promise.resolve({ kind: "noop" as const }));
    const { service } = makeService({
      store,
      executor: fakeExecutor({ syncFile }),
      getAccountHold: () => ({ isHeld: isHeldBefore }),
      statFile: () =>
        Promise.resolve({
          mtimeMs: FREE_MTIME_MS,
          birthtimeMs: HELD_MTIME_MS,
          size: 10,
        }),
    });

    await service.drainOnce();

    expect(syncFile).not.toHaveBeenCalled();
    expect(store.observed.at(-1)?.heldForAccount).toBe(true);
  });

  it("does not requeue a finished row just because it was held", async () => {
    const { prisma, close } = await openTestPrisma();
    try {
      const store = createTranscriptSyncStore(prisma);
      await store.observe(observeInput());
      await store.markIdle(OWNER, "main", NOW);

      await store.observe(observeInput({ heldForAccount: true }));

      const afterRelease = await store.observe(observeInput());
      expect(afterRelease.status).toBe(TranscriptSyncStatus.Idle);
    } finally {
      await close();
    }
  });
});
