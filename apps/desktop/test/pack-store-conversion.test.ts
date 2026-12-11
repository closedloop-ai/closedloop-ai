import assert from "node:assert/strict";
import { test } from "vitest";
import {
  listSkillInvocations,
  listSkills,
  upsertPack,
  upsertProjectAssociation,
  upsertSkill,
} from "../src/main/packs/pack-store.js";
import { openTestPrisma, type RawDb } from "./prisma-test-utils.js";

async function seedSession(db: RawDb, id: string): Promise<void> {
  await db.query(
    `INSERT INTO sessions (id, name, status, cwd, harness, started_at)
     VALUES ($1, $2, 'running', '/work', 'claude', '2026-06-18T00:00:00.000Z')`,
    [id, `Session ${id}`]
  );
}

const RECENT_EVENT_ISO = new Date(Date.now() - 60 * 60_000).toISOString();

async function seedEvent(
  db: RawDb,
  id: string,
  sessionId: string,
  eventType: string,
  data: string
): Promise<void> {
  await db.query(
    `INSERT INTO events (id, session_id, event_type, data, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [id, sessionId, eventType, data, RECENT_EVENT_ISO]
  );
}

async function setup() {
  const opened = await openTestPrisma();
  const { db, prisma } = opened;

  await upsertPack(prisma, {
    pack_id: "alpha",
    harness: "claude",
    install_path: "/packs/alpha",
    install_kind: "directory",
    version: "1.0.0",
  });
  await upsertPack(prisma, {
    pack_id: "alpha",
    harness: "codex",
    install_path: "/packs/alpha-codex",
    install_kind: "directory",
    version: "1.0.0",
  });
  await upsertPack(prisma, {
    pack_id: "beta",
    harness: "claude",
    install_path: "/packs/beta",
    install_kind: "directory",
    version: "1.0.0",
  });
  await upsertPack(prisma, {
    pack_id: "beta",
    harness: "claude",
    install_path: "/packs/beta2",
    install_kind: "directory",
    version: "2.0.0",
  });

  await upsertSkill(prisma, {
    skill_id: "sk-alpha-1",
    pack_id: "alpha",
    harness: "claude",
    install_path: "/packs/alpha",
    name: "alpha-skill",
  });
  await upsertProjectAssociation(prisma, {
    project_path: "/proj",
    pack_id: "alpha",
  });

  await seedSession(db, "s1");
  await seedSession(db, "s2");
  await seedEvent(
    db,
    "e1",
    "s1",
    "UserPromptSubmit",
    JSON.stringify({ prompt: "/alpha-skill run" })
  );
  await seedEvent(
    db,
    "e2",
    "s1",
    "PreToolUse",
    JSON.stringify({ cmd: "cat /packs/alpha/file.md" })
  );
  await seedEvent(
    db,
    "e3",
    "s2",
    "PreToolUse",
    JSON.stringify({ cmd: "ls /packs/alpha-codex" })
  );

  return { db, prisma, close: opened.close };
}

test("listSkills: invocationCount from UserPromptSubmit events, Number()-coerced", async () => {
  const { prisma, close } = await setup();
  try {
    const skills = await listSkills(prisma);
    const alphaSkill = skills.find((s) => s.name === "alpha-skill");
    assert.equal(alphaSkill?.invocationCount, 1);
    assert.equal(typeof alphaSkill?.invocationCount, "number");
  } finally {
    await close();
  }
});

test("listSkillInvocations: maps DTO from UserPromptSubmit events; harness filter exercises the param spread", async () => {
  const { prisma, close } = await setup();
  try {
    const invocations = await listSkillInvocations(prisma, "alpha-skill");
    assert.equal(invocations.length, 1);
    assert.equal(invocations[0]?.eventId, "e1");
    assert.equal(invocations[0]?.sessionId, "s1");
    assert.equal(invocations[0]?.sessionName, "Session s1");
    assert.equal(invocations[0]?.harness, "claude");

    assert.equal(
      (await listSkillInvocations(prisma, "alpha-skill", { harness: "claude" }))
        .length,
      1
    );
    assert.equal(
      (await listSkillInvocations(prisma, "alpha-skill", { harness: "codex" }))
        .length,
      0
    );
  } finally {
    await close();
  }
});

test("listSkills: escape-safe leading-slash match excludes bare '/' but counts '/name' (FEA-3048)", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await upsertSkill(prisma, {
      skill_id: "sk-esc",
      pack_id: null,
      harness: "claude",
      install_path: "/local/esc-skill",
      name: "esc-skill",
    });
    await seedSession(db, "sess-esc");
    await seedEvent(
      db,
      "esc-1",
      "sess-esc",
      "UserPromptSubmit",
      JSON.stringify({ prompt: "/esc-skill go" })
    );
    await seedEvent(
      db,
      "esc-2",
      "sess-esc",
      "UserPromptSubmit",
      JSON.stringify({ prompt: "/" })
    );

    const skills = await listSkills(prisma);
    const escSkill = skills.find((s) => s.name === "esc-skill");
    assert.equal(
      escSkill?.invocationCount,
      1,
      "only the '/esc-skill' prompt counts; the bare '/' is excluded"
    );
  } finally {
    await close();
  }
});

test("listSkills: unrelated slash prompts don't perturb installed counts, tombstoned skills stay out (ISS-6752)", async () => {
  const { db, prisma, close } = await openTestPrisma();
  try {
    await upsertSkill(prisma, {
      skill_id: "sk-live",
      pack_id: null,
      harness: "claude",
      install_path: "/local/live-skill",
      name: "live-skill",
    });
    await upsertSkill(prisma, {
      skill_id: "sk-gone",
      pack_id: null,
      harness: "claude",
      install_path: "/local/gone-skill",
      name: "gone-skill",
    });
    await db.query(
      "UPDATE skills SET uninstalled_at = $1 WHERE skill_id = 'sk-gone'",
      ["2026-06-18T02:00:00.000Z"]
    );
    await seedSession(db, "sess-narrow");

    await seedEvent(
      db,
      "nar-1",
      "sess-narrow",
      "UserPromptSubmit",
      JSON.stringify({ prompt: "/live-skill go" })
    );
    await seedEvent(
      db,
      "nar-2",
      "sess-narrow",
      "UserPromptSubmit",
      JSON.stringify({ prompt: "/live-skill" })
    );
    await seedEvent(
      db,
      "nar-3",
      "sess-narrow",
      "UserPromptSubmit",
      JSON.stringify({ prompt: "/never-installed do a thing" })
    );
    await seedEvent(
      db,
      "nar-4",
      "sess-narrow",
      "UserPromptSubmit",
      JSON.stringify({ prompt: "/Users/someone/notes.md" })
    );
    await seedEvent(
      db,
      "nar-5",
      "sess-narrow",
      "UserPromptSubmit",
      JSON.stringify({ prompt: "/gone-skill run" })
    );

    const skills = await listSkills(prisma);
    assert.equal(
      skills.find((s) => s.name === "live-skill")?.invocationCount,
      2,
      "both '/live-skill' prompts still count through the narrowed subquery"
    );
    assert.equal(
      skills.find((s) => s.name === "gone-skill"),
      undefined,
      "tombstoned skills are excluded from the result, as before"
    );
  } finally {
    await close();
  }
});

test("upsertPack: conflict branch is COALESCE set-if-null and clears the tombstone", async () => {
  const { db, prisma, close } = await openTestPrisma();
  const key = {
    packId_harness_installPath: {
      packId: "p",
      harness: "claude",
      installPath: "/p",
    },
  };
  try {
    await upsertPack(prisma, {
      pack_id: "p",
      harness: "claude",
      install_path: "/p",
      install_kind: "directory",
      source_url: "https://u/1",
      version: "1.0.0",
    });
    const first = await prisma.client.agentPack.findUnique({ where: key });
    const detectedAt = first?.detectedAt;

    await upsertPack(prisma, {
      pack_id: "p",
      harness: "claude",
      install_path: "/p",
      install_kind: "symlink",
    });
    const kept = await prisma.client.agentPack.findUnique({ where: key });
    assert.equal(kept?.version, "1.0.0");
    assert.equal(kept?.sourceUrl, "https://u/1");
    assert.equal(kept?.installKind, "symlink");
    assert.equal(kept?.detectedAt, detectedAt);

    await upsertPack(prisma, {
      pack_id: "p",
      harness: "claude",
      install_path: "/p",
      install_kind: "directory",
      version: "2.0.0",
    });
    assert.equal(
      (await prisma.client.agentPack.findUnique({ where: key }))?.version,
      "2.0.0"
    );

    await db.query(
      "UPDATE agent_packs SET uninstalled_at = '2026-01-01T00:00:00.000Z' WHERE pack_id = 'p'"
    );
    await upsertPack(prisma, {
      pack_id: "p",
      harness: "claude",
      install_path: "/p",
      install_kind: "directory",
    });
    assert.equal(
      (await prisma.client.agentPack.findUnique({ where: key }))?.uninstalledAt,
      null
    );
  } finally {
    await close();
  }
});

test("upsertSkill: conflict branch re-points pack_id and is COALESCE set-if-null", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await upsertSkill(prisma, {
      skill_id: "sk",
      pack_id: "p1",
      harness: "claude",
      install_path: "/p",
      name: "s",
      version: "1.0.0",
      description: "d1",
    });
    await upsertSkill(prisma, {
      skill_id: "sk",
      pack_id: "p2",
      harness: "claude",
      install_path: "/p",
      name: "s",
    });
    const row = await prisma.client.skill.findUnique({
      where: { skillId: "sk" },
    });
    assert.equal(row?.packId, "p2");
    assert.equal(row?.version, "1.0.0");
    assert.equal(row?.description, "d1");

    await upsertSkill(prisma, {
      skill_id: "sk",
      harness: "claude",
      install_path: "/p",
      name: "s",
    });
    const orphaned = await prisma.client.skill.findUnique({
      where: { skillId: "sk" },
    });
    assert.equal(orphaned?.packId, null);
    assert.equal(orphaned?.version, "1.0.0");
  } finally {
    await close();
  }
});
