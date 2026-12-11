import assert from "node:assert/strict";
import type { IpcMainInvokeEvent } from "electron";
import { test, vi } from "vitest";
import { rethrowAsBranchSourceError } from "../src/main/branch/branch-read-boundaries.js";
import { createDbIpcHandlerWrappers } from "../src/main/dashboard/agent-dashboard-ipc-handler-wrappers.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "../src/main/dashboard/agent-dashboard-runtime-options.js";
import type { DbHostAgentDatabase } from "../src/main/database/sqlite.js";
import { DbHostExitError } from "../src/shared/db-host-exit-error.js";
import {
  DB_HOST_SHUTTING_DOWN_MESSAGE,
  DB_HOST_SHUTTING_DOWN_RESULT,
  isDbHostShuttingDownResult,
  rejectIfDbHostShuttingDown,
} from "../src/shared/db-host-shutdown-contract.js";
import {
  DbHostShutdownError,
  DbHostShutdownReason,
} from "../src/shared/db-host-shutdown-error.js";
import {
  SHARED_BRANCHES_SOURCE_ERROR_CODE,
  SHARED_BRANCHES_TRANSIENT_ERROR_CODE,
} from "../src/shared/shared-branches-contract.js";
import {
  extractDbHostErrorMessage,
  isTransientDbHostErrorMessage,
} from "../src/shared/transient-db-host-error.js";

const BRANCH_LABEL = "getSharedBranchDetail";

function fakeRuntimeOptions(
  isTrustedSender: AgentDashboardDesignSystemRuntimeOptions["isTrustedSender"] = () =>
    true
): AgentDashboardDesignSystemRuntimeOptions {
  return {
    getWindow: () => null,
    isTrustedSender,
    onTerminalFailure: () => {},
    setAgentMonitorRuntimeStatus: () => {},
  } as AgentDashboardDesignSystemRuntimeOptions;
}

function trustedEvent(): IpcMainInvokeEvent {
  return { sender: {} } as unknown as IpcMainInvokeEvent;
}

function branchHandlerRejecting(
  error: unknown,
  isTrustedSender?: AgentDashboardDesignSystemRuntimeOptions["isTrustedSender"]
): (event: IpcMainInvokeEvent) => Promise<unknown> {
  const { withDb } = createDbIpcHandlerWrappers({
    getAgentDatabase: () => Promise.resolve({} as DbHostAgentDatabase),
    options: fakeRuntimeOptions(isTrustedSender),
  });
  return withDb(() => {
    rethrowAsBranchSourceError(BRANCH_LABEL, error);
  });
}

test("a Branches read abandoned by the shutdown resolves the sentinel, not a rejection", async () => {
  const handler = branchHandlerRejecting(
    new DbHostShutdownError(
      DbHostShutdownReason.Exited,
      "db-host exited (code: 0)"
    )
  );

  const result = await handler(trustedEvent());

  assert.equal(
    isDbHostShuttingDownResult(result),
    true,
    "the sanitizer must not strip the classification withDb depends on"
  );
});

test("a genuine Branches failure still rejects with the sanitized code", async () => {
  const isTrustedSender = vi.fn(() => true);
  const handler = branchHandlerRejecting(
    new Error("SQLITE_ERROR: no such column: branches.bogus"),
    isTrustedSender
  );

  await assert.rejects(
    () => handler(trustedEvent()),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(
        error.message,
        SHARED_BRANCHES_SOURCE_ERROR_CODE,
        "a real query failure must never be laundered into a shutdown"
      );
      return true;
    }
  );
  assert.equal(isTrustedSender.mock.calls.length, 1);
});

test("a mid-restart db-host blip still rejects with the TRANSIENT code", async () => {
  const handler = branchHandlerRejecting(
    new Error("db-host is not running (op: query)")
  );

  await assert.rejects(
    () => handler(trustedEvent()),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, SHARED_BRANCHES_TRANSIENT_ERROR_CODE);
      return true;
    }
  );
});

test("a typed db-host exit is transient only while a restart is scheduled", async () => {
  for (const [restartScheduled, expectedCode] of [
    [true, SHARED_BRANCHES_TRANSIENT_ERROR_CODE],
    [false, SHARED_BRANCHES_SOURCE_ERROR_CODE],
  ] as const) {
    const handler = branchHandlerRejecting(
      new DbHostExitError(5, restartScheduled, "db-host exited (code: 5)")
    );

    await assert.rejects(
      () => handler(trustedEvent()),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.equal(error.message, expectedCode);
        return true;
      }
    );
  }
});

test("the sentinel's preload rejection still reads as a transient db-host error", () => {
  assert.throws(
    () => rejectIfDbHostShuttingDown({ ...DB_HOST_SHUTTING_DOWN_RESULT }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message, DB_HOST_SHUTTING_DOWN_MESSAGE);
      assert.equal(
        isTransientDbHostErrorMessage(error.message),
        true,
        "the renderer must keep routing this to the reconnecting surface"
      );
      return true;
    }
  );
});

test("a bare string rejection still reaches the transient classification", () => {
  const raw = "db-host is closed (op: query)";
  assert.equal(extractDbHostErrorMessage(raw), raw);
  assert.equal(
    isTransientDbHostErrorMessage(extractDbHostErrorMessage(raw)),
    true
  );
});

test("a rejection with no readable message fails CLOSED to a fatal read", () => {
  for (const opaque of [
    { message: "db-host exited (code: 0)" },
    42,
    null,
    undefined,
  ]) {
    assert.equal(
      extractDbHostErrorMessage(opaque),
      null,
      `no message may be invented for ${JSON.stringify(opaque)}`
    );
    assert.equal(
      isTransientDbHostErrorMessage(extractDbHostErrorMessage(opaque)),
      false,
      "an unreadable rejection stays a hard error, never a masked restart"
    );
  }
});

test("an empty or absent message never classifies as a db-host restart", () => {
  for (const message of [null, undefined, ""]) {
    assert.equal(
      isTransientDbHostErrorMessage(message),
      false,
      `${JSON.stringify(message)} carries no lifecycle signature`
    );
  }
  assert.equal(
    isTransientDbHostErrorMessage(
      "Error invoking remote method 'desktop:shared-branches:list': Error: DB-Host Exited"
    ),
    true
  );
});
