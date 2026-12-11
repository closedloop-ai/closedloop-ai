import assert from "node:assert/strict";
import { afterAll, beforeAll, test } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import {
  listSkillInvocations,
  listSkills,
  upsertPack,
  upsertSkill,
} from "../src/main/packs/pack-store.js";
import { openTestPrisma, type RawDb } from "./prisma-test-utils.js";

const PACK_ID = "alpha";
const HARNESS = "claude";
const INSTALL_PATH = "/packs/alpha";
const SKILL_NAME = "alpha-skill";
const SESSION_ID = "pack-pool-session";

type DispatchLog = {
  poolDispatches: number;
  writerMembers: string[];
};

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
        "ISS-6753: a pack page read reached prisma.write; route it through prisma.read"
      );
    },
    read: (fn) => {
      log.poolDispatches += 1;
      return prisma.read(fn);
    },
  };
}

const RECENT_ISO = new Date(Date.now() - 60 * 60_000).toISOString();

async function seedSession(db: RawDb): Promise<void> {
  await db.query(
    `INSERT INTO sessions (id, name, status, cwd, harness, started_at)
     VALUES ($1, 'Pack Pool Session', 'running', '/work', $2, $3)`,
    [SESSION_ID, HARNESS, RECENT_ISO]
  );
}

async function seedEvent(
  db: RawDb,
  id: string,
  eventType: string,
  data: string
): Promise<void> {
  await db.query(
    `INSERT INTO events (id, session_id, event_type, data, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, SESSION_ID, eventType, data, RECENT_ISO]
  );
}

const log: DispatchLog = { poolDispatches: 0, writerMembers: [] };
let closeFixture: (() => Promise<void>) | null = null;
let instrumented: DesktopPrisma | null = null;

beforeAll(async () => {
  const { db, prisma, close } = await openTestPrisma();
  closeFixture = close;
  await upsertPack(prisma, {
    pack_id: PACK_ID,
    harness: HARNESS,
    install_path: INSTALL_PATH,
    install_kind: "plugin",
  });
  await upsertSkill(prisma, {
    skill_id: "alpha-skill-id",
    pack_id: PACK_ID,
    harness: HARNESS,
    install_path: INSTALL_PATH,
    name: SKILL_NAME,
  });
  await seedSession(db);
  await seedEvent(
    db,
    "pack-pool-prompt",
    "UserPromptSubmit",
    JSON.stringify({ prompt: `/${SKILL_NAME} go` })
  );
  instrumented = withInstrumentedPrisma(prisma, log);
});

afterAll(async () => {
  await closeFixture?.();
});

const READ_CASES: readonly {
  label: string;
  run: (prisma: DesktopPrisma) => Promise<unknown[]>;
}[] = [
  { label: "listSkills", run: (prisma) => listSkills(prisma) },
  {
    label: "listSkillInvocations",
    run: (prisma) => listSkillInvocations(prisma, SKILL_NAME),
  },
];

for (const readCase of READ_CASES) {
  test(`ISS-6753: ${readCase.label} reads on the reader pool, not the writer`, async () => {
    assert.ok(instrumented, "fixture opened");
    log.poolDispatches = 0;
    log.writerMembers.length = 0;

    const rows = await readCase.run(instrumented);

    assert.ok(rows.length > 0, `${readCase.label}: returned the seeded rows`);
    assert.deepEqual(
      [...new Set(log.writerMembers)].sort(),
      [],
      `${readCase.label}: no part of the read stayed on the writer client`
    );
    assert.ok(
      log.poolDispatches > 0,
      `${readCase.label}: dispatched through prisma.read`
    );
  });
}
