import assert from "node:assert/strict";
import {
  AgentComponentKind,
  Harness,
  PLUGIN_CHILD_KINDS,
} from "@repo/api/src/types/agent-component";
import { test } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { projectPacksToComponents } from "../src/main/packs/component-scanner.js";
import { PACK_LINK_READ_PAGE } from "../src/main/packs/pack-link-ownership.js";
import { idsFromCursor, readRow } from "./component-sync-lane-fixture.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const PACK_ID = "closedloop-ai";
const OTHER_PACK_ID = "some-other-pack";
const PACK_PATH = "plugins/cache/closedloop-ai";

const SCAN_ONE = "2026-01-01T00:00:00.000Z";

type OpenedPrisma = Awaited<ReturnType<typeof openTestPrisma>>;

type SeedChild = {
  id: string;
  kind: string;
  key: string;
  installPath: string;
  packId?: string | null;
};

async function seedPack(
  opened: OpenedPrisma,
  pack: {
    packId: string;
    installPath: string;
    uninstalledAt?: string | null;
    harness?: string;
  }
): Promise<void> {
  await opened.prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_packs
         (pack_id, harness, install_path, install_kind, source_url, version,
          detected_at, last_seen_at, uninstalled_at)
       VALUES ($1, $2, $3, NULL, NULL, NULL, $4, $4, $5)`,
      pack.packId,
      pack.harness ?? Harness.Claude,
      pack.installPath,
      SCAN_ONE,
      pack.uninstalledAt ?? null
    )
  );
}

async function seedChildren(
  opened: OpenedPrisma,
  children: readonly SeedChild[]
): Promise<void> {
  for (const child of children) {
    await opened.prisma.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_components
           (id, component_kind, external_id, component_key, name,
            install_path, pack_id, first_seen_at, last_seen_at, uninstalled_at)
         VALUES ($1, $2, $3, $3, $3, $4, $5, $6, $6, NULL)`,
        child.id,
        child.kind,
        child.key,
        child.installPath,
        child.packId ?? null,
        SCAN_ONE
      )
    );
  }
}

async function drainedCursor(
  prisma: DesktopPrisma
): Promise<{ ts: string; id: string }> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<{ ts: string; id: string }[]>(
      `SELECT COALESCE(last_seen_at, '') AS "ts", id
         FROM agent_components
        ORDER BY COALESCE(last_seen_at, '') DESC, id DESC
        LIMIT 1`
    )
  );
  const row = rows[0];
  if (row === undefined) {
    throw new Error("drainedCursor: no agent_components rows to drain past");
  }
  return row;
}

async function readPackId(
  prisma: DesktopPrisma,
  externalId: string
): Promise<string | null> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<{ packId: string | null }[]>(
      `SELECT pack_id AS "packId" FROM agent_components WHERE external_id = $1`,
      externalId
    )
  );
  const row = rows[0];
  if (rows.length !== 1 || row === undefined) {
    throw new Error(
      `expected exactly one agent_components row for ${externalId}, got ${rows.length}`
    );
  }
  return row.packId;
}

function withCandidateReadInterleave(
  prisma: DesktopPrisma,
  onCandidateRows: () => Promise<void>
): { db: DesktopPrisma; interleaves: () => number } {
  let interleaves = 0;
  const isCandidateRow = (row: unknown): boolean =>
    typeof row === "object" &&
    row !== null &&
    "id" in row &&
    "installPath" in row &&
    "packId" in row;
  const db: DesktopPrisma = {
    client: prisma.client,
    write: (fn, token, opts) => prisma.write(fn, token, opts),
    readWalProbeHealth: () => prisma.readWalProbeHealth(),
    readStorageExhaustionHealth: () => prisma.readStorageExhaustionHealth(),
    shrinkMemory: () => prisma.shrinkMemory(),
    disconnect: () => prisma.disconnect(),
    read: async (fn) => {
      const result = await prisma.read(fn);
      if (
        Array.isArray(result) &&
        result.length > 0 &&
        isCandidateRow(result[0])
      ) {
        interleaves += 1;
        await onCandidateRows();
      }
      return result;
    },
  };
  return { db, interleaves: () => interleaves };
}

test("a pack_id backfill behind the sync cursor re-enters the keyset lane", async () => {
  const opened = await openTestPrisma();
  try {
    await seedPack(opened, { packId: PACK_ID, installPath: PACK_PATH });
    await seedChildren(opened, [
      {
        id: "child-skill-id",
        kind: AgentComponentKind.Skill,
        key: "linked-child",
        installPath: `${PACK_PATH}/skills/linked-child`,
      },
    ]);

    const before = await readRow(opened.prisma, "linked-child");
    assert.equal(before.lastSeenAt, SCAN_ONE);
    assert.equal(await readPackId(opened.prisma, "linked-child"), null);

    assert.deepEqual(
      await idsFromCursor(opened.prisma, SCAN_ONE, before.id),
      [],
      "fixture must place the cursor PAST the child before its pack_id changes"
    );

    await projectPacksToComponents(opened.prisma);

    assert.equal(
      await readPackId(opened.prisma, "linked-child"),
      PACK_ID,
      "the backfill must still stamp the link it always stamped"
    );
    const after = await readRow(opened.prisma, "linked-child");
    assert.ok(
      after.lastSeenAt !== null && after.lastSeenAt > SCAN_ONE,
      `the backfill must advance the lane's ordering key strictly past the row's previous key; got ${after.lastSeenAt}`
    );
    assert.ok(
      (await idsFromCursor(opened.prisma, SCAN_ONE, before.id)).includes(
        before.id
      ),
      "the new pack_id must be emitted incrementally from the drained cursor"
    );
  } finally {
    await opened.close();
  }
});

test("releasing a tombstoned pack's link behind the sync cursor re-enters the keyset lane", async () => {
  const opened = await openTestPrisma();
  try {
    await seedPack(opened, {
      packId: PACK_ID,
      installPath: PACK_PATH,
      uninstalledAt: SCAN_ONE,
    });
    await seedChildren(opened, [
      {
        id: "child-subagent-id",
        kind: AgentComponentKind.Subagent,
        key: "orphaned-child",
        installPath: `${PACK_PATH}/agents/orphaned-child`,
        packId: PACK_ID,
      },
    ]);

    const before = await readRow(opened.prisma, "orphaned-child");
    assert.equal(before.lastSeenAt, SCAN_ONE);
    assert.equal(await readPackId(opened.prisma, "orphaned-child"), PACK_ID);
    assert.deepEqual(
      await idsFromCursor(opened.prisma, SCAN_ONE, before.id),
      [],
      "fixture must place the cursor PAST the child before its link is released"
    );

    await projectPacksToComponents(opened.prisma);

    assert.equal(
      await readPackId(opened.prisma, "orphaned-child"),
      null,
      "the unlink must still release the removed pack's claim"
    );
    const after = await readRow(opened.prisma, "orphaned-child");
    assert.ok(
      after.lastSeenAt !== null && after.lastSeenAt > SCAN_ONE,
      `the unlink must advance the lane's ordering key strictly past the row's previous key; got ${after.lastSeenAt}`
    );
    assert.ok(
      (await idsFromCursor(opened.prisma, SCAN_ONE, before.id)).includes(
        before.id
      ),
      "the released pack_id must be emitted incrementally from the drained cursor"
    );
  } finally {
    await opened.close();
  }
});

test("overlapping pack roots add ZERO re-sync volume on an unchanged rescan", async () => {
  const opened = await openTestPrisma();
  try {
    await seedPack(opened, { packId: "outer", installPath: PACK_PATH });
    await seedPack(opened, {
      packId: "inner",
      installPath: `${PACK_PATH}/nested`,
    });
    await seedChildren(opened, [
      {
        id: "child-shared-id",
        kind: AgentComponentKind.Skill,
        key: "shared-child",
        installPath: `${PACK_PATH}/nested/skills/shared-child`,
      },
    ]);

    await projectPacksToComponents(opened.prisma);
    assert.equal(
      await readPackId(opened.prisma, "shared-child"),
      "inner",
      "the deepest matching pack owns the child"
    );

    const cursor = await drainedCursor(opened.prisma);
    assert.deepEqual(
      await idsFromCursor(opened.prisma, cursor.ts, cursor.id),
      [],
      "the lane must be fully drained before the volume of a rescan is measured"
    );

    const second = await projectPacksToComponents(opened.prisma);

    assert.equal(
      second.packIdBackfills,
      0,
      "an unchanged rescan must not rewrite a child that two packs both match"
    );
    assert.equal(
      await readPackId(opened.prisma, "shared-child"),
      "inner",
      "the settled owner must not change across scans"
    );
    assert.deepEqual(
      await idsFromCursor(opened.prisma, cursor.ts, cursor.id),
      [],
      "an overlapping-root child must not re-enter the sync lane on every scan"
    );
  } finally {
    await opened.close();
  }
});

test("a claim spanning several write chunks links and re-enters EVERY row", async () => {
  const opened = await openTestPrisma();
  try {
    await seedPack(opened, { packId: PACK_ID, installPath: PACK_PATH });
    const childIds = ["c1", "c2", "c3", "c4", "c5"].map((n) => `chunk-${n}-id`);
    await seedChildren(
      opened,
      childIds.map((id, index) => ({
        id,
        kind: AgentComponentKind.Skill,
        key: `chunk-child-${index}`,
        installPath: `${PACK_PATH}/skills/chunk-child-${index}`,
      }))
    );

    const cursor = await drainedCursor(opened.prisma);
    assert.deepEqual(
      await idsFromCursor(opened.prisma, cursor.ts, cursor.id),
      [],
      "fixture must place the cursor PAST every child before they are claimed"
    );

    const summary = await projectPacksToComponents(opened.prisma, 2);

    assert.equal(
      summary.packIdBackfills,
      childIds.length,
      "every child across every chunk must be claimed, not just the first chunk"
    );
    const reEntered = await idsFromCursor(opened.prisma, cursor.ts, cursor.id);
    for (const id of childIds) {
      assert.ok(
        reEntered.includes(id),
        `child ${id} must re-enter the sync lane; a chunk whose ordering key or placeholder offset is wrong silently leaves it behind`
      );
    }
    for (const index of childIds.keys()) {
      assert.equal(
        await readPackId(opened.prisma, `chunk-child-${index}`),
        PACK_ID,
        "every chunked row must carry the resolved owner"
      );
    }
  } finally {
    await opened.close();
  }
});

test("an unchanged rescan adds ZERO re-sync volume — the ISS-6905 cost measurement", async () => {
  const opened = await openTestPrisma();
  try {
    await seedPack(opened, { packId: PACK_ID, installPath: PACK_PATH });
    await seedChildren(opened, [
      ...PLUGIN_CHILD_KINDS.map((kind) => ({
        id: `child-${kind}-id`,
        kind,
        key: `${kind}-child`,
        installPath: `${PACK_PATH}/${kind}s/${kind}-child`,
      })),
      {
        id: "child-preclaimed-id",
        kind: AgentComponentKind.Skill,
        key: "preclaimed-child",
        installPath: `${PACK_PATH}/skills/preclaimed-child`,
        packId: OTHER_PACK_ID,
      },
    ]);

    const first = await projectPacksToComponents(opened.prisma);
    assert.equal(
      first.packIdBackfills,
      PLUGIN_CHILD_KINDS.length + 1,
      "the first scan must stamp every child whose pack_id changes"
    );

    const cursor = await drainedCursor(opened.prisma);
    assert.deepEqual(
      await idsFromCursor(opened.prisma, cursor.ts, cursor.id),
      [],
      "the lane must be fully drained before the volume of a rescan is measured"
    );

    const second = await projectPacksToComponents(opened.prisma);

    assert.equal(
      second.packIdBackfills,
      0,
      "an unchanged rescan must not rewrite a single pack_id"
    );
    assert.equal(
      second.packIdUnlinks,
      0,
      "an unchanged rescan must not release a single pack_id"
    );
    assert.deepEqual(
      await idsFromCursor(opened.prisma, cursor.ts, cursor.id),
      [],
      "an unchanged rescan must put NOTHING back into the component sync lane"
    );
  } finally {
    await opened.close();
  }
});

test("an id with one ACTIVE and one tombstoned install adds ZERO re-sync volume", async () => {
  const opened = await openTestPrisma();
  try {
    await seedPack(opened, {
      packId: "gstack",
      harness: Harness.Claude,
      installPath: PACK_PATH,
    });
    await seedPack(opened, {
      packId: "gstack",
      harness: Harness.Codex,
      installPath: `${PACK_PATH}-codex`,
      uninstalledAt: SCAN_ONE,
    });
    await seedChildren(opened, [
      {
        id: "gstack-child-id",
        kind: AgentComponentKind.Skill,
        key: "gstack-child",
        installPath: `${PACK_PATH}/skills/gstack-child`,
      },
    ]);

    const first = await projectPacksToComponents(opened.prisma);
    assert.equal(
      first.packIdBackfills,
      1,
      "the active install must still claim its child"
    );
    assert.equal(
      await readPackId(opened.prisma, "gstack-child"),
      "gstack",
      "the active install owns the child"
    );

    const cursor = await drainedCursor(opened.prisma);
    assert.deepEqual(
      await idsFromCursor(opened.prisma, cursor.ts, cursor.id),
      [],
      "the lane must be fully drained before the volume of a rescan is measured"
    );

    const second = await projectPacksToComponents(opened.prisma);

    assert.deepEqual(
      await idsFromCursor(opened.prisma, cursor.ts, cursor.id),
      [],
      "an active+tombstoned same-id rescan must put NOTHING back into the sync lane"
    );
    assert.equal(
      second.packIdUnlinks,
      0,
      "a tombstoned install must not release the children of its still-active sibling"
    );
    assert.equal(
      second.packIdBackfills,
      0,
      "nothing was released, so nothing needs re-claiming"
    );
    assert.equal(
      await readPackId(opened.prisma, "gstack-child"),
      "gstack",
      "the settled owner must not change across scans"
    );
  } finally {
    await opened.close();
  }
});

test("a child whose install_path MOVES after the candidate read is not stamped", async () => {
  const opened = await openTestPrisma();
  try {
    await seedPack(opened, { packId: PACK_ID, installPath: PACK_PATH });
    await seedChildren(opened, [
      {
        id: "moved-child-id",
        kind: AgentComponentKind.Skill,
        key: "moved-child",
        installPath: `${PACK_PATH}/skills/moved-child`,
      },
      {
        id: "settled-child-id",
        kind: AgentComponentKind.Skill,
        key: "settled-child",
        installPath: `${PACK_PATH}/skills/settled-child`,
      },
    ]);

    const { db, interleaves } = withCandidateReadInterleave(
      opened.prisma,
      async () => {
        await opened.prisma.write((client) =>
          client.$executeRawUnsafe(
            "UPDATE agent_components SET install_path = $1 WHERE id = $2",
            "elsewhere/not-under-any-pack/moved-child",
            "moved-child-id"
          )
        );
      }
    );

    const summary = await projectPacksToComponents(db);

    assert.ok(
      interleaves() > 0,
      "the interleave never fired — the candidate-read probe no longer matches, so this case proves nothing"
    );
    assert.equal(
      await readPackId(opened.prisma, "moved-child"),
      null,
      "a child that moved out from under the pack must NOT be stamped from the stale snapshot"
    );
    assert.equal(
      (await readRow(opened.prisma, "moved-child")).lastSeenAt,
      SCAN_ONE,
      "a claim that matched nothing must not advance the moved row's ordering key either"
    );
    assert.equal(
      await readPackId(opened.prisma, "settled-child"),
      PACK_ID,
      "a sibling that did NOT move must still be claimed — revalidating the path must not cost the whole chunk"
    );
    assert.equal(
      summary.packIdBackfills,
      1,
      "exactly the one still-matching row is counted"
    );
  } finally {
    await opened.close();
  }
});

test("a candidate population spanning several READ pages claims EVERY row", async () => {
  const opened = await openTestPrisma();
  try {
    const total = PACK_LINK_READ_PAGE + 7;
    await seedPack(opened, { packId: PACK_ID, installPath: PACK_PATH });
    await opened.prisma.write((client) =>
      client.$executeRawUnsafe(
        `INSERT INTO agent_components
           (id, component_kind, external_id, component_key, name,
            install_path, pack_id, first_seen_at, last_seen_at, uninstalled_at)
         WITH RECURSIVE n(i) AS (
           SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < $3
         )
         SELECT printf('paged-%04d-id', i),
                $4,
                printf('paged-%04d', i),
                printf('paged-%04d', i),
                printf('paged-%04d', i),
                $1 || '/skills/' || printf('paged-%04d', i),
                NULL,
                $2,
                $2,
                NULL
           FROM n`,
        PACK_PATH,
        SCAN_ONE,
        total,
        AgentComponentKind.Skill
      )
    );

    const cursor = await drainedCursor(opened.prisma);
    assert.deepEqual(
      await idsFromCursor(opened.prisma, cursor.ts, cursor.id),
      [],
      "fixture must place the cursor PAST every child before they are claimed"
    );

    const summary = await projectPacksToComponents(opened.prisma);

    assert.equal(
      summary.packIdBackfills,
      total,
      "every row past the read-page boundary must be claimed, not just the first page"
    );
    const unclaimed = await opened.prisma.read((reader) =>
      reader.$queryRawUnsafe<{ n: number }[]>(
        `SELECT COUNT(*) AS "n" FROM agent_components
          WHERE external_id LIKE 'paged-%' AND pack_id IS NOT $1`,
        PACK_ID
      )
    );
    assert.equal(
      unclaimed[0]?.n,
      0,
      "no row may be left behind by the keyset page boundary"
    );

    const second = await projectPacksToComponents(opened.prisma);
    assert.equal(
      second.packIdBackfills,
      0,
      "a paged rescan that changes nothing must still write nothing"
    );
  } finally {
    await opened.close();
  }
});
