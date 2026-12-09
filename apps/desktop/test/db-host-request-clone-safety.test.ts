import assert from "node:assert/strict";
import { test } from "vitest";
import { createDbHostAgentDatabase } from "../src/main/database/db-host/db-host-agent-database.js";
import type { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import {
  type DbHostRequest,
  DbHostRequestKind,
} from "../src/main/database/db-host/db-host-protocol.js";

const CLONE_SAFE_REQUESTS_BY_KIND: Record<DbHostRequestKind, DbHostRequest[]> =
  {
    [DbHostRequestKind.CancelRead]: [
      { kind: DbHostRequestKind.CancelRead, token: "renderer-1-7" },
    ],
    [DbHostRequestKind.Init]: [
      { kind: DbHostRequestKind.Init, id: 1, options: { dataDir: "/tmp/db" } },
      {
        kind: DbHostRequestKind.Init,
        id: 2,
        options: {
          dataDir: "/tmp/agent-dashboard",
          staleMinutes: 30,
          identity: { userId: "u-1", organizationId: "org-1" },
        },
      },
    ],
    [DbHostRequestKind.Invoke]: [
      {
        kind: DbHostRequestKind.Invoke,
        id: 3,
        op: "dashboard.getInsights",
        args: ["overview", "30d"],
      },
      {
        kind: DbHostRequestKind.Invoke,
        id: 31,
        op: "syncSource.aggregateAnalytics",
        args: [{ startDate: "2026-09-01" }],
        cancellationToken: "renderer-1-7",
      },
      {
        kind: DbHostRequestKind.Invoke,
        id: 4,
        op: "syncSource.advanceSyncState",
        args: [
          "agent-component-sync:target-1",
          {
            observedTopUpdatedAt: "2026-07-31T03:06:00.000Z",
            observedIdsAtTopUpdatedAt: ["cmp-1"],
            deadLetteredIds: ["cmp-9", "cmp-10"],
          },
        ],
      },
      { kind: DbHostRequestKind.Invoke, id: 5, op: "sessions.count", args: [] },
    ],
    [DbHostRequestKind.SetUserIdentity]: [
      { kind: DbHostRequestKind.SetUserIdentity, identity: null },
      {
        kind: DbHostRequestKind.SetUserIdentity,
        identity: { userId: "u-1", organizationId: "org-1" },
      },
    ],
    [DbHostRequestKind.Close]: [{ kind: DbHostRequestKind.Close, id: 6 }],
    [DbHostRequestKind.ResultPagePull]: [
      { kind: DbHostRequestKind.ResultPagePull, id: 9, offset: 262_144 },
    ],
  };

const CLONE_SAFE_REQUESTS: DbHostRequest[] = Object.values(
  CLONE_SAFE_REQUESTS_BY_KIND
).flat();

test("every DbHostRequest kind has at least one clone-safe fixture", () => {
  for (const kind of Object.values(DbHostRequestKind)) {
    assert.ok(
      (CLONE_SAFE_REQUESTS_BY_KIND[kind] ?? []).length >= 1,
      `request kind "${kind}" must have at least one clone-safe fixture`
    );
  }
});

test("every representative DbHostRequest round-trips through structuredClone", () => {
  for (const request of CLONE_SAFE_REQUESTS) {
    const label =
      request.kind === DbHostRequestKind.Invoke
        ? `${request.kind}:${request.op}`
        : request.kind;
    assert.doesNotThrow(
      () => structuredClone(request),
      `request "${label}" must be structured-clone-safe`
    );
    assert.deepEqual(structuredClone(request), request, label);
  }
});

test("a function reached into invoke args is NOT clone-safe (mutation guard)", () => {
  const badRequest = {
    kind: DbHostRequestKind.Invoke,
    id: 6,
    op: "syncSource.advanceSyncState",
    args: [() => undefined],
  } satisfies DbHostRequest;
  assert.throws(() => structuredClone(badRequest));
});

test("a method-bearing rich object reached into invoke args is NOT clone-safe (Prisma-model stand-in)", () => {
  const richObject = {
    id: "row-1",
    save: () => undefined,
  };
  const badRequest = {
    kind: DbHostRequestKind.Invoke,
    id: 7,
    op: "importer.importSession",
    args: [richObject],
  } satisfies DbHostRequest;
  assert.throws(() => structuredClone(badRequest));
});

test("the DB-host method proxy reached into invoke args is NOT clone-safe (ISS-4620 root cause)", () => {
  const fakeClient = {
    invoke: () => Promise.resolve(),
  } as unknown as DbHostClient;
  const agentDatabase = createDbHostAgentDatabase(fakeClient);
  const badRequest = {
    kind: DbHostRequestKind.Invoke,
    id: 8,
    op: "syncSource.advanceSyncState.bind",
    args: [agentDatabase.syncSource],
  } satisfies DbHostRequest;
  assert.throws(() => structuredClone(badRequest));
});
