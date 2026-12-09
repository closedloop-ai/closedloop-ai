import assert from "node:assert/strict";
import { test } from "vitest";
import {
  upsertPack,
  upsertProjectAssociation,
  upsertSkill,
} from "../src/main/packs/pack-store.js";
import {
  assertNarrowedTo,
  recordDesktopWrites,
} from "./discarded-write-narrowing-utils.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const PACK_ID = "iss6321-pack";
const HARNESS = "claude";
const INSTALL_PATH = "/tmp/iss6321/pack";

async function open() {
  const opened = await openTestPrisma();
  return { ...opened, recorded: recordDesktopWrites(opened.prisma) };
}

async function rowsOf<T extends Record<string, unknown>>(
  db: Awaited<ReturnType<typeof openTestPrisma>>["db"],
  sql: string
): Promise<T[]> {
  const result = await db.query<T>(sql);
  return result.rows;
}

const packRow = (version: string) => ({
  pack_id: PACK_ID,
  harness: HARNESS,
  install_path: INSTALL_PATH,
  install_kind: "git",
  source_url: "https://github.com/acme/demo",
  version,
});

test("PARITY: upsertPack creates then updates the same compound-keyed row", async () => {
  const { db, recorded, close } = await open();
  try {
    await upsertPack(recorded.prisma, packRow("1.0.0"));
    await upsertPack(recorded.prisma, packRow("2.0.0"));

    const rows = await rowsOf<{ pack_id: string; version: string | null }>(
      db,
      "SELECT pack_id, version FROM agent_packs"
    );
    assert.equal(rows.length, 1, "the second upsert must UPDATE, not insert");
    assert.equal(rows[0].version, "2.0.0");
  } finally {
    await close();
  }
});

test("NARROWING: upsertPack RETURNINGs only its compound primary key", async () => {
  const { recorded, close } = await open();
  try {
    await upsertPack(recorded.prisma, packRow("1.0.0"));

    assertNarrowedTo(
      recorded.only("agentPack", "upsert"),
      { packId: true, harness: true, installPath: true },
      "upsertPack"
    );
  } finally {
    await close();
  }
});

test("PARITY: upsertSkill re-upserts in place, refreshing version but preserving name", async () => {
  const { db, recorded, close } = await open();
  try {
    const row = {
      skill_id: "iss6321-skill",
      harness: HARNESS,
      install_path: INSTALL_PATH,
      name: "demo skill",
      version: "1.0.0",
    };
    await upsertSkill(recorded.prisma, row);
    await upsertSkill(recorded.prisma, {
      ...row,
      name: "renamed skill",
      version: "2.0.0",
    });

    const rows = await rowsOf<{
      skill_id: string;
      name: string;
      version: string | null;
    }>(db, "SELECT skill_id, name, version FROM skills");
    assert.equal(rows.length, 1, "the second upsert must UPDATE, not insert");
    assert.equal(rows[0].name, "demo skill", "name is preserved on conflict");
    assert.equal(rows[0].version, "2.0.0", "version is refreshed on conflict");
  } finally {
    await close();
  }
});

test("NARROWING: upsertSkill RETURNINGs only its skill id", async () => {
  const { recorded, close } = await open();
  try {
    await upsertSkill(recorded.prisma, {
      skill_id: "iss6321-skill",
      harness: HARNESS,
      install_path: INSTALL_PATH,
      name: "demo skill",
    });

    assertNarrowedTo(
      recorded.only("skill", "upsert"),
      { skillId: true },
      "upsertSkill"
    );
  } finally {
    await close();
  }
});

test("PARITY + NARROWING: upsertProjectAssociation is idempotent and RETURNINGs its compound key", async () => {
  const { db, recorded, close } = await open();
  try {
    const row = { project_path: "/tmp/iss6321/project", pack_id: PACK_ID };
    await upsertProjectAssociation(recorded.prisma, row);
    await upsertProjectAssociation(recorded.prisma, row);

    const rows = await rowsOf<{ project_path: string; pack_id: string }>(
      db,
      "SELECT project_path, pack_id FROM project_pack_associations"
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].pack_id, PACK_ID);

    assertNarrowedTo(
      recorded.callsFor("projectPackAssociation", "upsert")[0],
      { projectPath: true, packId: true },
      "upsertProjectAssociation"
    );
  } finally {
    await close();
  }
});
