import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Node } from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isIdentifier,
  isPropertyAccessExpression,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { describe, it } from "vitest";
import { createSessionAttributionResolverCache } from "../src/main/agent-sync/agent-session-attribution.js";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  type DbHostInvokeDeps,
  dispatchDbHostInvoke,
} from "../src/main/database/db-host/db-host-invoke-dispatch.js";
import { createDbHostOpLanes } from "../src/main/database/db-host/db-host-op-lanes.js";
import {
  type DbHostRequest,
  DbHostRequestKind,
  DbHostResponseKind,
  isDbHostRequest,
} from "../src/main/database/db-host/db-host-protocol.js";
import {
  createDbStoreClient,
  type DbStoreWorkerHandle,
} from "../src/main/database/db-host/db-store-client.js";
import {
  type DbStoreRequest,
  DbStoreRequestKind,
  isDbStoreRequest,
} from "../src/main/database/db-host/db-store-protocol.js";
import {
  activeStoreReadCount,
  isStoreReadCancelled,
  markStoreReadCancelled,
  preCancelledTokenCount,
  runStoreReadUnderCancellation,
} from "../src/main/database/db-host/store-read-cancellation.js";
import { yieldDbHostLoop } from "../src/main/database/db-host/yield-db-host-loop.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { createSqliteSessionSyncSource } from "../src/main/database/sync-source.js";
import { createWriteQueue } from "../src/main/database/write-queue.js";
import { getSharedAgentSessionsPageData } from "../src/main/session/shared-agent-sessions-page-data.js";
import { runWithReadCancellationToken } from "../src/shared/db-host-read-cancellation.js";
import {
  DESKTOP_READ_CANCELLED_RESULT,
  DesktopReadCancelledError,
  isDesktopReadCancelledResult,
  isReadCancellationToken,
  READ_CANCELLATION_TOKEN_MAX_LENGTH,
  READ_CANCELLED_ERROR_NAME,
  readCancellationTokenOf,
  rejectIfReadCancelled,
} from "../src/shared/read-cancellation-contract.js";
import type {
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";
import {
  createFakeSource,
  cursor,
} from "./shared-agent-sessions-test-helpers.js";

const YIELDS_PER_OP = 5;
const CANCEL_AFTER_STATEMENT = 2;

describe("ISS-9802: a cancelled store read stops running", () => {
  it("abandons its remaining statements at the next checkpoint", async () => {
    const token = "renderer-a-1";
    let statements = 0;

    const op = runStoreReadUnderCancellation(token, async () => {
      for (let index = 0; index < YIELDS_PER_OP; index += 1) {
        statements += 1;
        if (statements === CANCEL_AFTER_STATEMENT) {
          markStoreReadCancelled(token);
        }
        await yieldDbHostLoop();
      }
      return "completed";
    });

    await assert.rejects(op, (error: Error) => {
      assert.equal(error.name, READ_CANCELLED_ERROR_NAME);
      return true;
    });
    assert.equal(statements, CANCEL_AFTER_STATEMENT);
  });

  it("leaves an op that was never cancelled completely untouched", async () => {
    let statements = 0;
    const value = await runStoreReadUnderCancellation(
      "renderer-a-2",
      async () => {
        for (let index = 0; index < YIELDS_PER_OP; index += 1) {
          statements += 1;
          await yieldDbHostLoop();
        }
        return "completed";
      }
    );

    assert.equal(value, "completed");
    assert.equal(statements, YIELDS_PER_OP);
  });

  it("cannot cancel an op that carries no token — every write and backfill", async () => {
    let statements = 0;
    const value = await runStoreReadUnderCancellation(undefined, async () => {
      for (let index = 0; index < YIELDS_PER_OP; index += 1) {
        statements += 1;
        markStoreReadCancelled("renderer-a-3");
        await yieldDbHostLoop();
      }
      return "completed";
    });

    assert.equal(value, "completed");
    assert.equal(statements, YIELDS_PER_OP);
  });

  it("cancels ONE op, not every op sharing the thread", async () => {
    let cancelledStatements = 0;
    let bystanderStatements = 0;
    const cancelled = runStoreReadUnderCancellation(
      "renderer-a-4",
      async () => {
        for (let index = 0; index < YIELDS_PER_OP; index += 1) {
          cancelledStatements += 1;
          await yieldDbHostLoop();
        }
      }
    );
    const bystander = runStoreReadUnderCancellation(
      "renderer-a-5",
      async () => {
        for (let index = 0; index < YIELDS_PER_OP; index += 1) {
          bystanderStatements += 1;
          await yieldDbHostLoop();
        }
        return "completed";
      }
    );
    markStoreReadCancelled("renderer-a-4");

    await assert.rejects(cancelled);
    assert.equal(await bystander, "completed");
    assert.ok(cancelledStatements < YIELDS_PER_OP);
    assert.equal(bystanderStatements, YIELDS_PER_OP);
  });
});

describe("ISS-9802: the token registry cannot grow", () => {
  it("registers no in-flight entry for a token naming no read", () => {
    const before = activeStoreReadCount();

    assert.equal(markStoreReadCancelled("never-registered"), false);
    assert.equal(activeStoreReadCount(), before);
  });

  it("caps the pre-cancel ring however many unknown tokens arrive", () => {
    for (let index = 0; index < 500; index += 1) {
      markStoreReadCancelled(`flood-${index}`);
    }

    assert.ok(
      preCancelledTokenCount() <= 64,
      `pre-cancel ring grew to ${preCancelledTokenCount()}`
    );
  });

  it("releases its entry when the op settles, either way", async () => {
    const before = activeStoreReadCount();

    await runStoreReadUnderCancellation("renderer-b-1", () =>
      Promise.resolve("done")
    );
    assert.equal(activeStoreReadCount(), before);

    await assert.rejects(
      runStoreReadUnderCancellation("renderer-b-2", () =>
        Promise.reject(new Error("store failed"))
      )
    );
    assert.equal(activeStoreReadCount(), before);
    assert.equal(markStoreReadCancelled("renderer-b-1"), false);
  });

  it("reports no cancellation outside any op", () => {
    assert.equal(isStoreReadCancelled(), false);
  });
});

describe("ISS-9802: the token crosses every hop, and is omitted when absent", () => {
  it("forwards the token from the invoke dispatch to the store thread", async () => {
    const seen: { op: string; token: string | undefined }[] = [];
    const deps = invokeDepsDouble((op, _args, token) => {
      seen.push({ op, token });
      return Promise.resolve("value");
    });

    await dispatchDbHostInvoke("syncSource.aggregateAnalytics", [{}], deps, {
      cancellationToken: "renderer-c-1",
    });
    await dispatchDbHostInvoke("syncSource.aggregateAnalytics", [{}], deps);

    assert.deepEqual(seen, [
      { op: "syncSource.aggregateAnalytics", token: "renderer-c-1" },
      { op: "syncSource.aggregateAnalytics", token: undefined },
    ]);
  });

  it("omits the field from the Execute message when there is no token", () => {
    const { worker, client } = storeClientHarness();

    client.execute("syncSource.aggregateAnalytics", [{}]);
    client.execute("syncSource.aggregateAnalytics", [{}], "renderer-c-2");

    const [plain, tokened] = worker.sent.filter(
      (message) => message.kind === DbStoreRequestKind.Execute
    );
    assert.ok(plain && !Object.hasOwn(plain, "cancellationToken"));
    assert.equal(
      tokened && "cancellationToken" in tokened
        ? tokened.cancellationToken
        : undefined,
      "renderer-c-2"
    );
  });

  it("posts a CancelRead the store thread can recognize", () => {
    const { worker, client } = storeClientHarness();

    client.cancelRead("renderer-c-3");

    const sent = worker.sent.at(-1);
    assert.deepEqual(sent, {
      kind: DbStoreRequestKind.CancelRead,
      token: "renderer-c-3",
    });
    assert.ok(isDbStoreRequest(sent));
  });
});

describe("ISS-9802: a version-skewed peer is unaffected", () => {
  it("accepts the new kinds and still accepts the old shapes", () => {
    assert.ok(
      isDbHostRequest({
        kind: DbHostRequestKind.CancelRead,
        token: "renderer-d-1",
      })
    );
    assert.ok(
      isDbStoreRequest({
        kind: DbStoreRequestKind.CancelRead,
        token: "renderer-d-1",
      })
    );
    assert.ok(
      isDbHostRequest({
        kind: DbHostRequestKind.Invoke,
        id: 1,
        op: "sessions.count",
        args: [],
      } satisfies DbHostRequest)
    );
    assert.ok(
      isDbStoreRequest({
        kind: DbStoreRequestKind.Execute,
        id: 1,
        op: "sessions.count",
        args: [],
      } satisfies DbStoreRequest)
    );
  });

  it("ignores a cancellation kind it has never heard of", () => {
    assert.equal(
      isDbHostRequest({ kind: "cancel-read-v2", token: "x" }),
      false
    );
    assert.equal(
      isDbStoreRequest({ kind: "store-cancel-read-v2", token: "x" }),
      false
    );
  });
});

describe("ISS-9802: the store worker is wired to the registry", () => {
  it("binds each execute to its token and honours CancelRead", () => {
    const called = calledFunctionNames(
      path.join(
        path.dirname(fileURLToPath(import.meta.url)),
        "../src/main/database/db-host/db-store-worker.ts"
      )
    );

    assert.ok(
      called.has("runStoreReadUnderCancellation"),
      "the store worker must bind an Execute to its cancellation token, or a cancel reaches no scope"
    );
    assert.ok(
      called.has("markStoreReadCancelled"),
      "the store worker must honour CancelRead, or the token is registered and never set"
    );
  });
});

describe("ISS-9802: one token can name several in-flight ops", () => {
  it("cancels BOTH halves of a page-data read, not just the last to start", async () => {
    const token = "renderer-page-data-1";
    let listStatements = 0;
    let usageStatements = 0;

    const list = runStoreReadUnderCancellation(token, async () => {
      for (let index = 0; index < YIELDS_PER_OP; index += 1) {
        listStatements += 1;
        await yieldDbHostLoop();
      }
    });
    const usage = runStoreReadUnderCancellation(token, async () => {
      for (let index = 0; index < YIELDS_PER_OP; index += 1) {
        usageStatements += 1;
        await yieldDbHostLoop();
      }
    });
    markStoreReadCancelled(token);

    await assert.rejects(list);
    await assert.rejects(usage);
    assert.ok(
      listStatements < YIELDS_PER_OP,
      `list half ran ${listStatements} of ${YIELDS_PER_OP} statements`
    );
    assert.ok(
      usageStatements < YIELDS_PER_OP,
      `usage half ran ${usageStatements} of ${YIELDS_PER_OP} statements`
    );
  });
});

describe("ISS-9802: cancellation abandons reads, never writes", () => {
  it("completes a write the cancelled read enqueued", async () => {
    const queue = createWriteQueue();
    const token = "renderer-write-safety-1";
    let write: Promise<string> | null = null;

    await assert.rejects(
      runStoreReadUnderCancellation(token, async () => {
        write = queue.run(async () => {
          await yieldDbHostLoop();
          return "written";
        });
        markStoreReadCancelled(token);
        await yieldDbHostLoop();
        return "read-completed";
      })
    );

    assert.ok(write, "the read must have enqueued a write");
    assert.equal(await write, "written");
  });
});

describe("ISS-9802: an abort that outruns its own read", () => {
  it("honours a cancel that arrived before the op registered", async () => {
    const token = "renderer-early-abort-1";
    let statements = 0;
    markStoreReadCancelled(token);

    await assert.rejects(
      runStoreReadUnderCancellation(token, async () => {
        for (let index = 0; index < YIELDS_PER_OP; index += 1) {
          statements += 1;
          await yieldDbHostLoop();
        }
      }),
      (error: Error) => {
        assert.equal(error.name, READ_CANCELLED_ERROR_NAME);
        return true;
      }
    );
    assert.equal(statements, 1);
  });
});

describe("ISS-9802: a cancelled read answers 'unknown', never a zero", () => {
  it("survives the clone boundary and rejects rather than resolving data", () => {
    const cloned: unknown = structuredClone(DESKTOP_READ_CANCELLED_RESULT);

    assert.ok(isDesktopReadCancelledResult(cloned));
    assert.throws(() => rejectIfReadCancelled(cloned));
    assert.deepEqual(Object.keys(DESKTOP_READ_CANCELLED_RESULT), ["status"]);
    assert.deepEqual(rejectIfReadCancelled({ totalSessions: 3 }), {
      totalSessions: 3,
    });
  });
});

describe("ISS-9802: a cancelled analytics read never answers zero", () => {
  it("rejects from the REAL aggregate instead of degrading to an empty one", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss-9802-cancel-"));
    try {
      const db = await openSqliteAgentDatabase({
        dataDir: path.join(dir, "agent-dashboard.pgdata"),
        detectBillingMode: () => "api",
      });
      const source = createSqliteSessionSyncSource(db.prisma);
      const aggregateAnalytics = source.aggregateAnalytics;
      assert.ok(aggregateAnalytics, "the sqlite source must aggregate");
      const token = "renderer-real-aggregate-1";
      markStoreReadCancelled(token);

      await assert.rejects(
        runStoreReadUnderCancellation(token, async () =>
          aggregateAnalytics({}, createSessionAttributionResolverCache())
        ),
        (error: Error) => {
          assert.equal(error.name, READ_CANCELLED_ERROR_NAME);
          return true;
        }
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

function invokeDepsDouble(
  runOnStore: (
    op: string,
    args: unknown[],
    cancellationToken?: string
  ) => Promise<unknown>
): DbHostInvokeDeps {
  return {
    lanes: createDbHostOpLanes(),
    isOpen: () => true,
    runOnStore,
    probeUndispatchedWrite: () => {
      throw new Error("not used");
    },
    getInsights: (_args, compute) => compute(() => undefined),
    deliver: () => {},
  };
}

type FakeStoreWorker = DbStoreWorkerHandle & { sent: DbStoreRequest[] };

function storeClientHarness(): {
  worker: FakeStoreWorker;
  client: ReturnType<typeof createDbStoreClient>;
} {
  const worker: FakeStoreWorker = {
    sent: [],
    on() {
      return worker;
    },
    postMessage(message: DbStoreRequest) {
      worker.sent.push(message);
    },
    terminate() {
      return Promise.resolve(0);
    },
  } as FakeStoreWorker;
  const client = createDbStoreClient({
    onEmit: () => undefined,
    onSessionTerminal: () => undefined,
    onCommittedWrite: () => undefined,
    onWriteTask: () => undefined,
    onLog: () => undefined,
    onDurableLog: () => undefined,
    onTelemetry: () => undefined,
    onDeath: () => undefined,
    createWorker: () => worker,
    setTimeoutFn: (() => 0) as unknown as typeof setTimeout,
    clearTimeoutFn: (() => undefined) as unknown as typeof clearTimeout,
  });
  return { worker, client };
}

function calledFunctionNames(filePath: string): ReadonlySet<string> {
  const source = createSourceFile(
    filePath,
    readFileSync(filePath, "utf8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
  const names = new Set<string>();
  const walk = (node: Node): void => {
    if (isCallExpression(node)) {
      if (isIdentifier(node.expression)) {
        names.add(node.expression.text);
      }
      if (isPropertyAccessExpression(node.expression)) {
        names.add(node.expression.name.text);
      }
    }
    forEachChild(node, walk);
  };
  forEachChild(source, walk);
  return names;
}

describe("ISS-9802: the token bound is on BYTES, not only on entries", () => {
  it("refuses an over-long token at the shared validator", () => {
    const real = `${Date.now().toString(36)}-abcdefgh-1`;
    assert.equal(isReadCancellationToken(real), true);
    assert.equal(readCancellationTokenOf({ cancellationToken: real }), real);

    const oversized = "x".repeat(READ_CANCELLATION_TOKEN_MAX_LENGTH + 1);
    assert.equal(isReadCancellationToken(oversized), false);
    assert.equal(
      readCancellationTokenOf({ cancellationToken: oversized }),
      undefined
    );
    assert.equal(
      isReadCancellationToken("x".repeat(READ_CANCELLATION_TOKEN_MAX_LENGTH)),
      true
    );
  });
});

describe("ISS-9802: a cancelled token binds the siblings that start LATER", () => {
  it("cancels a sibling admitted after the abort, not only what was in flight", async () => {
    const token = "renderer-lane-queued-1";
    let activeStatements = 0;
    let queuedStatements = 0;

    const active = runStoreReadUnderCancellation(token, async () => {
      for (let index = 0; index < YIELDS_PER_OP; index += 1) {
        activeStatements += 1;
        await yieldDbHostLoop();
      }
    });
    assert.equal(markStoreReadCancelled(token), true);
    await assert.rejects(active);

    const queued = runStoreReadUnderCancellation(token, async () => {
      for (let index = 0; index < YIELDS_PER_OP; index += 1) {
        queuedStatements += 1;
        await yieldDbHostLoop();
      }
    });

    await assert.rejects(queued, (error: Error) => {
      assert.equal(error.name, READ_CANCELLED_ERROR_NAME);
      return true;
    });
    assert.ok(
      queuedStatements < YIELDS_PER_OP,
      `queued sibling ran ${queuedStatements} of ${YIELDS_PER_OP} statements`
    );
    assert.ok(
      activeStatements < YIELDS_PER_OP,
      `active op ran ${activeStatements} of ${YIELDS_PER_OP} statements`
    );
  });
});

describe("ISS-9802: a cancelled usage read never pays for the whole scan", () => {
  it("rejects from the REAL usage aggregate at its first checkpoint", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "iss-9802-usage-"));
    try {
      const db = await openSqliteAgentDatabase({
        dataDir: path.join(dir, "agent-dashboard.pgdata"),
        detectBillingMode: () => "api",
      });
      const source = createSqliteSessionSyncSource(db.prisma);
      const aggregateUsage = source.aggregateUsage;
      assert.ok(aggregateUsage, "the sqlite source must aggregate usage");
      const token = "renderer-real-usage-1";
      markStoreReadCancelled(token);

      await assert.rejects(
        runStoreReadUnderCancellation(token, async () => aggregateUsage({})),
        (error: Error) => {
          assert.equal(error.name, READ_CANCELLED_ERROR_NAME);
          return true;
        }
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("ISS-9802: an abort that lands while there is no child", () => {
  it("refuses the deferred invoke instead of re-running it on the replacement", async () => {
    const posted: DbHostRequest[] = [];
    let messageListener: DbHostChildMessageListener | undefined;
    const child = {
      stderr: null,
      on(...args: DbHostChildListenerArgs): unknown {
        if (args[0] === "message") {
          messageListener = args[1];
        }
        return child;
      },
      postMessage(message: DbHostRequest) {
        posted.push(message);
      },
      kill() {},
    };
    const client = new DbHostClient({
      onEmit: () => undefined,
      onLog: () => undefined,
      fork: () => child,
    });

    const token = "renderer-restart-gap-1";
    client.cancelRead(token);
    assert.equal(
      posted.some((message) => message.kind === DbHostRequestKind.CancelRead),
      false,
      "there is no child to post a CancelRead to in this window"
    );

    const started = client.start({ dataDir: "/tmp/agent-dashboard" });
    messageListener?.({
      kind: DbHostResponseKind.Ready,
      id: posted.find((message) => message.kind === DbHostRequestKind.Init)?.id,
    });
    await started;
    const postedAfterStart = posted.length;

    await assert.rejects(
      runWithReadCancellationToken(token, () =>
        client.invoke("sessions.aggregateUsage", [])
      ),
      (error: Error) => {
        assert.equal(error.name, READ_CANCELLED_ERROR_NAME);
        return true;
      }
    );
    assert.equal(
      posted.length,
      postedAfterStart,
      "a cancelled read must not be issued to the replacement child"
    );

    const live = runWithReadCancellationToken("renderer-restart-gap-2", () =>
      client.invoke("sessions.aggregateUsage", [])
    );
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
    assert.equal(posted.length, postedAfterStart + 1);
    const issued = posted.at(-1);
    assert.equal(issued?.kind, DbHostRequestKind.Invoke);
    messageListener?.({
      kind: DbHostResponseKind.Result,
      id: issued && "id" in issued ? issued.id : undefined,
      ok: true,
      value: null,
    });
    assert.equal(await live, null);
  });
});

describe("ISS-9802: a cancelled usage half is not a usage FAILURE", () => {
  it("re-throws the cancellation instead of degrading it to usageError", async () => {
    const cancelledSource = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
      aggregateUsage: () => {
        throw new DesktopReadCancelledError();
      },
    });

    await assert.rejects(
      getSharedAgentSessionsPageData(cancelledSource, { limit: 25 }),
      (error: Error) => {
        assert.equal(error.name, READ_CANCELLED_ERROR_NAME);
        return true;
      }
    );

    const failingSource = createFakeSource({
      cursorRows: [cursor("session-a"), cursor("session-b")],
      aggregateUsage: () => {
        throw new Error("usage aggregate failed");
      },
    });
    const degraded = await getSharedAgentSessionsPageData(failingSource, {
      limit: 25,
    });

    assert.equal(degraded.list.total, 2);
    assert.equal(degraded.usageError, true);
  });
});
