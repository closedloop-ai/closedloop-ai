import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import {
  InsightsPeriod,
  InsightsSection,
} from "@closedloop-ai/loops-api/insights";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { afterAll, test } from "vitest";
import { computeLocalInsights } from "../src/main/database/local-insights.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { openInsightsDb } from "./local-insights-test-helpers.js";

const ORIGINAL_TZ = process.env.TZ;
process.env.TZ = "America/Chicago";
afterAll(() => {
  if (ORIGINAL_TZ === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
    return;
  }
  process.env.TZ = ORIGINAL_TZ;
});

const NOW = new Date("2026-06-22T00:00:00.000Z");
const IN_WINDOW = "2026-06-20T10:00:00.000Z";

const WRITER_TRIPWIRE = /raw Insights read reached the writer client/;

const SECTION_EXPECTATIONS: Record<
  InsightsSection,
  { writerDelegates: readonly string[] }
> = {
  [InsightsSection.Delivery]: { writerDelegates: [] },
  [InsightsSection.Agents]: { writerDelegates: ["agent"] },
  [InsightsSection.Utilization]: { writerDelegates: ["session"] },
};

type DispatchLog = {
  poolReads: number;
  rawStatements: number;
  writerDelegates: string[];
};

function newLog(): DispatchLog {
  return { poolReads: 0, rawStatements: 0, writerDelegates: [] };
}

function countingReader<T extends object>(reader: T, log: DispatchLog): T {
  const handler: ProxyHandler<T> = {
    get(target: object, property) {
      if (property === "$queryRaw" || property === "$queryRawUnsafe") {
        const raw: (...args: unknown[]) => unknown = Reflect.get(
          target,
          property
        );
        return (...args: unknown[]) => {
          log.rawStatements += 1;
          return raw.apply(target, args);
        };
      }
      if (property === "$transaction") {
        const transaction: (fn: (tx: object) => unknown) => unknown =
          Reflect.get(target, property);
        return (fn: (tx: object) => unknown) =>
          transaction.call(target, (tx: object) => fn(countingReader(tx, log)));
      }
      return Reflect.get(target, property);
    },
  };
  return new Proxy(reader, handler);
}

function withInstrumentedPrisma(
  prisma: DesktopPrisma,
  log: DispatchLog
): DesktopPrisma {
  const writerFacade = new Proxy(prisma.client, {
    get(target, property) {
      if (typeof property !== "string") {
        return Reflect.get(target, property);
      }
      if (property.startsWith("$")) {
        throw new Error(
          `ISS-5938: raw Insights read reached the writer client (prisma.client.${property}); route it through prisma.read`
        );
      }
      log.writerDelegates.push(property);
      return Reflect.get(target, property);
    },
  });
  return {
    ...prisma,
    client: writerFacade,
    write: () => {
      throw new Error(
        "ISS-5938: an Insights read reached prisma.write; route it through prisma.read"
      );
    },
    read: (fn) => {
      log.poolReads += 1;
      return prisma.read((client) => fn(countingReader(client, log)));
    },
  };
}

test("ISS-5938: the writer facade traps raw reads and passes typed delegates", async () => {
  const { dir, db, prisma } = await openInsightsDb("local-insights-pool-trap-");
  try {
    const log = newLog();
    const instrumented = withInstrumentedPrisma(prisma, log);
    assert.throws(() => instrumented.client.$queryRawUnsafe, WRITER_TRIPWIRE);
    assert.ok(instrumented.client.agent, "typed delegate reachable");
    assert.deepEqual(log.writerDelegates, ["agent"]);
  } finally {
    await prisma.disconnect();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

for (const section of Object.keys(SECTION_EXPECTATIONS) as InsightsSection[]) {
  test(`ISS-5938: the ${section} section reads raw off the pool`, async () => {
    const { dir, db, prisma } = await openInsightsDb(
      `local-insights-pool-${section}-`
    );
    try {
      await db.query(
        "INSERT INTO sessions (id, status, started_at, ended_at) VALUES ($1, $2, $3, $4)",
        [
          "session-pool",
          SESSION_STATUS.INACTIVE,
          IN_WINDOW,
          "2026-06-20T11:00:00.000Z",
        ]
      );
      await db.query(
        `INSERT INTO events (id, session_id, event_type, tool_name, created_at)
         VALUES ($1, $2, $3, 'Read', $4)`,
        ["event-pool", "session-pool", "PreToolUse", IN_WINDOW]
      );
      await db.query(
        `INSERT INTO artifacts
           (id, identity_key, kind, repo_full_name, pr_number,
            created_at, last_seen_at)
         VALUES ($1, $2, 'pull_request', 'acme/repo', 1, $3, $3)`,
        ["pr-pool", "pr:acme/repo:1", IN_WINDOW]
      );

      const log = newLog();
      const expected = SECTION_EXPECTATIONS[section];
      const response = await computeLocalInsights(
        withInstrumentedPrisma(prisma, log),
        section,
        InsightsPeriod.Quarter,
        NOW
      );

      assert.ok(response.kpis.length > 0, "section produced KPIs");
      assert.ok(
        log.rawStatements > 0,
        "section ran raw aggregates on the pool"
      );
      assert.equal(
        log.poolReads,
        log.rawStatements,
        "every raw aggregate takes its own pooled read() dispatch"
      );
      assert.deepEqual(
        [...new Set(log.writerDelegates)].sort(),
        [...expected.writerDelegates].sort(),
        "only the FEA-2211 typed delegates stay on the writer client"
      );
    } finally {
      await prisma.disconnect();
      await db.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
}
