import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path, { join } from "node:path";
import { test } from "vitest";
import { CollectorManager } from "../src/main/collectors/engine/collector-manager.js";
import type { HarnessCollector } from "../src/main/collectors/types.js";
import { DbHostExitError } from "../src/shared/db-host-exit-error.js";
import {
  DB_HOST_SHUTDOWN_ABANDON_REASON,
  DbHostShutdownError,
  DbHostShutdownReason,
} from "../src/shared/db-host-shutdown-error.js";
import { type Deferred, deferred } from "./deferred.js";
import {
  makeSession,
  noopCooperativeDelay,
} from "./helpers/collector-manager-fixtures.js";
import { fakeCollector } from "./normalized-session-test-utils.js";

const ABANDONED_LINE =
  /collector claude import abandoned: db-host shutting down/;
const FAILED_WORD = /import failed/;
const REAL_FAILURE_LINE =
  /collector claude import failed: SQLITE_BUSY: database is locked/;
const BACKFILL_ABANDONED_LINE = /session backfill \[codex\] abandoned at /;
const RAW_EXIT_MESSAGE = /db-host exited \(code: 0\)/;
const REDRIVE_BUDGET_EXHAUSTED_LINE =
  /re-drive budget exhausted after \d+ consecutive abandoned pass\(es\)/;
const RECOVERABLE_IMPORT_FAILED_LINE =
  /collector claude import failed: db-host exited \(code: 0\)/;

const LOG_WAIT_TIMEOUT_MS = 30_000;

type ManagerLog = {
  lines: string[];
  log: (message: string) => void;
  waitForLog: (needle: string) => Promise<string>;
};

function createManagerLog(): ManagerLog {
  const lines: string[] = [];
  const waiters = new Set<{ needle: string; settle: Deferred<string> }>();

  function log(message: string): void {
    lines.push(message);
    for (const waiter of waiters) {
      if (message.includes(waiter.needle)) {
        waiters.delete(waiter);
        waiter.settle.resolve(message);
      }
    }
  }

  async function waitForLog(needle: string): Promise<string> {
    const alreadySeen = lines.find((line) => line.includes(needle));
    if (alreadySeen) {
      return alreadySeen;
    }
    const waiter = { needle, settle: deferred<string>() };
    waiters.add(waiter);
    const hangEscape = setTimeout(() => {
      waiters.delete(waiter);
      waiter.settle.reject(
        new Error(
          `no log line containing "${needle}" within ${LOG_WAIT_TIMEOUT_MS}ms; saw ${JSON.stringify(lines)}`
        )
      );
    }, LOG_WAIT_TIMEOUT_MS);
    try {
      return await waiter.settle.promise;
    } finally {
      clearTimeout(hangEscape);
    }
  }

  return { lines, log, waitForLog };
}

function failingCollector(error: Error): HarnessCollector {
  return {
    ...fakeCollector("claude"),
    listSources: () => {
      throw error;
    },
  };
}

async function runImportWith(error: Error): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-5262-collector-"));
  const managerLog = createManagerLog();
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: () => ({ skipped: false, reactivated: false }),
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      log: managerLog.log,
      collectors: [failingCollector(error)],
    });
    manager.start();
    try {
      return await managerLog.waitForLog("collector claude ");
    } finally {
      await manager.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test("a graceful db-host exit is reported as ABANDONED, not failed", async () => {
  const line = await runImportWith(
    new DbHostShutdownError(
      DbHostShutdownReason.Exited,
      "db-host exited (code: 0)"
    )
  );

  assert.match(
    line,
    ABANDONED_LINE,
    `the quit must not read as an import failure; saw "${line}"`
  );
  assert.doesNotMatch(
    line,
    FAILED_WORD,
    "the word 'failed' is exactly what contradicted the clean shutdown verdict"
  );
});

test("a real import failure is still reported as failed, with its message", async () => {
  const line = await runImportWith(
    new Error("SQLITE_BUSY: database is locked")
  );

  assert.match(
    line,
    REAL_FAILURE_LINE,
    `a genuine failure must stay loud; saw "${line}"`
  );
});

test("the backfill abandon line reports the shutdown, not the raw db-host exit", async () => {
  const dir = mkdtempSync(join(os.tmpdir(), "iss-5262-backfill-abandon-"));
  try {
    const sources: string[] = [];
    for (let index = 0; index < 3; index++) {
      const source = join(dir, `codex-${index}.jsonl`);
      writeFileSync(source, "{}\n");
      sources.push(source);
    }
    const managerLog = createManagerLog();
    const manager = new CollectorManager({
      importer: {
        importSession: () => {
          throw new DbHostShutdownError(
            DbHostShutdownReason.Exited,
            "db-host exited (code: 0)"
          );
        },
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      cooperativeDelay: noopCooperativeDelay,
      historicalImportSessionTimeoutMs: null,
      catchupPollMs: null,
      log: managerLog.log,
      collectors: [
        {
          key: "codex",
          cacheName: "codex",
          allowUnscopedSourceAdmission: true,
          watchRoots: () => [],
          watchMatch: () => true,
          listSources: () => sources,
          parse: (source: string) =>
            Promise.resolve([makeSession(`session-${source}`)]),
        },
      ],
    });

    manager.start();
    let line: string;
    try {
      line = await managerLog.waitForLog("session backfill [codex] abandoned");
    } finally {
      await manager.stop();
    }

    assert.match(line, BACKFILL_ABANDONED_LINE, line);
    assert.ok(
      line.includes(DB_HOST_SHUTDOWN_ABANDON_REASON),
      `the abandon line must name the shutdown; saw "${line}"`
    );
    assert.doesNotMatch(
      line,
      RAW_EXIT_MESSAGE,
      `the raw db-host exit is what made the clean-shutdown verdict a lie; saw "${line}"`
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a pass abandoned by a recoverable db-host exit is re-driven, and the re-drive is bounded", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss-5808-collector-"));
  const managerLog = createManagerLog();
  try {
    const manager = new CollectorManager({
      importer: {
        importSession: () => ({ skipped: false, reactivated: false }),
      },
      stateDir: dir,
      emit: () => {},
      getCollectionMode: () => "watcher",
      catchupPollMs: null,
      log: managerLog.log,
      collectors: [
        failingCollector(
          new DbHostExitError(0, true, "db-host exited (code: 0)")
        ),
      ],
    });
    manager.start();
    try {
      const line = await managerLog.waitForLog("re-drive budget exhausted");
      assert.match(line, REDRIVE_BUDGET_EXHAUSTED_LINE, line);
      assert.ok(
        managerLog.lines.filter((entry) =>
          RECOVERABLE_IMPORT_FAILED_LINE.test(entry)
        ).length > 1,
        `the pass must be re-driven in-session, not left to the next launch; saw ${JSON.stringify(managerLog.lines)}`
      );
    } finally {
      await manager.stop();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
