import assert from "node:assert/strict";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Harness } from "@repo/lib/harness/types";
import { afterAll, beforeAll, test } from "vitest";
import { DESKTOP_AGENT_STATUS } from "../src/main/database/db-constants.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import {
  createSqliteAgentStore,
  createSqliteEventStore,
  createSqliteSessionStore,
  createSqliteTokenUsageStore,
} from "../src/main/database/read-stores.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const SESSION_ID = "pool-session";
const TERMINAL_SESSION_ID = "pool-session-terminal";
const AGENT_ID = "pool-agent";
const STARTED_AT = "2026-06-20T10:00:00.000Z";

type DispatchLog = {
  poolDispatches: number;
  poolStatements: number;
  writerMembers: string[];
};

const DELEGATE_READ_METHODS = new Set([
  "findFirst",
  "findFirstOrThrow",
  "findMany",
  "findUnique",
  "findUniqueOrThrow",
  "aggregate",
  "count",
  "groupBy",
]);

const RAW_READ_METHODS = new Set(["$queryRaw", "$queryRawUnsafe"]);

function countingReader<T extends object>(reader: T, log: DispatchLog): T {
  const handler: ProxyHandler<T> = {
    get(target: object, property) {
      const member = Reflect.get(target, property);
      if (typeof property !== "string") {
        return member;
      }
      if (RAW_READ_METHODS.has(property)) {
        const raw: (...args: unknown[]) => unknown = member;
        return (...args: unknown[]) => {
          log.poolStatements += 1;
          return raw.apply(target, args);
        };
      }
      if (property === "$transaction") {
        const transaction: (fn: (tx: object) => unknown) => unknown = member;
        return (fn: (tx: object) => unknown) =>
          transaction.call(target, (tx: object) => fn(countingReader(tx, log)));
      }
      if (property.startsWith("$") || member === null) {
        return member;
      }
      if (typeof member === "object") {
        return countingDelegate(member, log);
      }
      return member;
    },
  };
  return new Proxy(reader, handler);
}

function countingDelegate<T extends object>(delegate: T, log: DispatchLog): T {
  const handler: ProxyHandler<T> = {
    get(target: object, property) {
      const member = Reflect.get(target, property);
      if (
        typeof property !== "string" ||
        !DELEGATE_READ_METHODS.has(property)
      ) {
        return member;
      }
      const read: (...args: unknown[]) => unknown = member;
      return (...args: unknown[]) => {
        log.poolStatements += 1;
        return read.apply(target, args);
      };
    },
  };
  return new Proxy(delegate, handler);
}

function withInstrumentedPrisma(
  prisma: DesktopPrisma,
  log: DispatchLog
): DesktopPrisma {
  const writerFacade = new Proxy(prisma.client, {
    get(target, property) {
      if (typeof property === "string") {
        log.writerMembers.push(property);
      }
      return Reflect.get(target, property);
    },
  });
  return {
    ...prisma,
    client: writerFacade,
    write: () => {
      throw new Error(
        "ISS-6199: a store read reached prisma.write; route it through prisma.read"
      );
    },
    read: (fn) => {
      log.poolDispatches += 1;
      return prisma.read((client) => fn(countingReader(client, log)));
    },
  };
}

type Stores = {
  sessions: ReturnType<typeof createSqliteSessionStore>;
  agents: ReturnType<typeof createSqliteAgentStore>;
  events: ReturnType<typeof createSqliteEventStore>;
  tokenUsage: ReturnType<typeof createSqliteTokenUsageStore>;
};

type MethodCase = {
  label: string;
  run: (stores: Stores) => Promise<unknown>;
  writerMembers: readonly string[];
};

const METHOD_CASES: readonly MethodCase[] = [
  {
    label: "sessions.handleSessionMutation",
    run: (s) => s.sessions.handleSessionMutation(SESSION_ID),
    writerMembers: ["session"],
  },
  {
    label: "events.getCountByType",
    run: (s) => s.events.getCountByType(),
    writerMembers: ["event"],
  },
  {
    label: "sessions.getById",
    run: (s) => s.sessions.getById(SESSION_ID),
    writerMembers: [],
  },
  {
    label: "sessions.count",
    run: (s) => s.sessions.count(),
    writerMembers: [],
  },
  {
    label: "sessions.getAll",
    run: (s) => s.sessions.getAll(),
    writerMembers: [],
  },
  {
    label: "sessions.getActive",
    run: (s) => s.sessions.getActive(),
    writerMembers: [],
  },
  {
    label: "sessions.getDetailsById",
    run: (s) => s.sessions.getDetailsById(SESSION_ID),
    writerMembers: [],
  },
  {
    label: "sessions.getActiveWithDetails",
    run: (s) => s.sessions.getActiveWithDetails(),
    writerMembers: [],
  },
  {
    label: "sessions.getHistoricalWithDetails",
    run: (s) => s.sessions.getHistoricalWithDetails(),
    writerMembers: [],
  },
  {
    label: "sessions.getPage",
    run: (s) => s.sessions.getPage({ limit: 10, offset: 0 }),
    writerMembers: [],
  },
  {
    label: "agents.getBySession",
    run: (s) => s.agents.getBySession(SESSION_ID),
    writerMembers: [],
  },
  {
    label: "agents.getBySessionWithChildren",
    run: (s) => s.agents.getBySessionWithChildren(SESSION_ID),
    writerMembers: [],
  },
  {
    label: "events.getBySession",
    run: (s) => s.events.getBySession(SESSION_ID),
    writerMembers: [],
  },
  {
    label: "events.getBySessionAndAgent",
    run: (s) => s.events.getBySessionAndAgent(SESSION_ID, AGENT_ID),
    writerMembers: [],
  },
  { label: "events.getAll", run: (s) => s.events.getAll(), writerMembers: [] },
  {
    label: "events.getWithSession",
    run: (s) => s.events.getWithSession(SESSION_ID),
    writerMembers: [],
  },
  {
    label: "tokenUsage.getBySession",
    run: (s) => s.tokenUsage.getBySession(SESSION_ID),
    writerMembers: [],
  },
];

const log: DispatchLog = {
  poolDispatches: 0,
  poolStatements: 0,
  writerMembers: [],
};
let closeFixture: (() => Promise<void>) | null = null;
let stores: Stores | null = null;

beforeAll(async () => {
  const { db, prisma, close } = await openTestPrisma();
  closeFixture = close;
  await db.query(
    `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, 'Pool Session', $2, $3, $3, $4)`,
    [SESSION_ID, SESSION_STATUS.ACTIVE, STARTED_AT, Harness.Claude]
  );
  await db.query(
    "INSERT INTO agents (id, session_id, status, started_at) VALUES ($1, $2, $3, $4)",
    [AGENT_ID, SESSION_ID, DESKTOP_AGENT_STATUS.RUNNING, STARTED_AT]
  );
  await db.query(
    `INSERT INTO events (id, session_id, agent_id, event_type, created_at)
       VALUES ('pool-event', $1, $2, 'PreToolUse', $3)`,
    [SESSION_ID, AGENT_ID, STARTED_AT]
  );
  await db.query(
    `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, created_at)
       VALUES ($1, 'claude-sonnet-4-5', 300, 100, $2)`,
    [SESSION_ID, STARTED_AT]
  );
  await db.query(
    `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, 'Pool Session (terminal)', $2, $3, $3, $4)`,
    [TERMINAL_SESSION_ID, SESSION_STATUS.INACTIVE, STARTED_AT, Harness.Claude]
  );
  await db.query(
    `INSERT INTO token_usage (session_id, model, input_tokens, output_tokens, created_at)
       VALUES ($1, 'claude-sonnet-4-5', 300, 100, $2)`,
    [TERMINAL_SESSION_ID, STARTED_AT]
  );
  const instrumented = withInstrumentedPrisma(prisma, log);
  const events = createSqliteEventStore(instrumented);
  stores = {
    sessions: createSqliteSessionStore(instrumented),
    agents: createSqliteAgentStore(instrumented, events),
    events,
    tokenUsage: createSqliteTokenUsageStore(instrumented),
  };
});

afterAll(async () => {
  await closeFixture?.();
});

for (const method of METHOD_CASES) {
  test(`ISS-6199: ${method.label} reads on the expected connection`, async () => {
    assert.ok(stores, "fixture opened");
    log.poolDispatches = 0;
    log.poolStatements = 0;
    log.writerMembers.length = 0;

    await method.run(stores);

    assert.deepEqual(
      [...new Set(log.writerMembers)].sort(),
      [...method.writerMembers].sort(),
      `${method.label}: only the read-your-writes / FEA-2211 reads stay on the writer client`
    );
    if (method.writerMembers.length > 0) {
      assert.equal(
        log.poolDispatches,
        0,
        `${method.label}: stays entirely on the writer connection`
      );
      return;
    }
    assert.ok(
      log.poolStatements > 0,
      `${method.label}: ran its reads on the pool`
    );
    assert.equal(
      log.poolDispatches,
      log.poolStatements,
      `${method.label}: every read takes its own pooled read() dispatch`
    );
  });
}
