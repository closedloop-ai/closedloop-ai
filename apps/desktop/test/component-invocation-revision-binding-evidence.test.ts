import assert from "node:assert/strict";
import { AgentComponentInvocationEvidenceClass } from "@repo/api/src/types/agent-component-invocation";
import { afterEach, describe, test } from "vitest";
import { convergeLegacyRevisionBindings } from "../src/main/database/component-invocation-revision-rebind.js";
import { drainOwedRevisionRebinds } from "../src/main/database/component-revision-rebind-owed.js";
import { sha256Hex } from "../src/main/packs/definition-variant-fold.js";
import {
  closeStores,
  FILE_FRONTMATTER_EDIT,
  FILE_V1,
  fingerprint,
  focusedBodySession,
  importBodySession,
  invocation,
  openStore,
  SCAN_AT,
  type Store,
  scanSkillFile,
  usageVersionHash,
  versions,
} from "./helpers/revision-binding-fixtures.js";

afterEach(closeStores);

describe("ISS-14281 focused whole-file evidence", () => {
  test("a matching focused file versions the invocation and binds earlier unversioned sessions", async () => {
    const store = await openStore();
    await importBodySession(store, "s-earlier");
    assert.equal((await invocation(store, "s-earlier")).definition_hash, null);

    await store.db.importer.importSession(
      focusedBodySession("s-focused", FILE_V1),
      "claude"
    );

    const [revision, ...extra] = await versions(store);
    assert.equal(extra.length, 0);
    assert.equal(revision?.content_hash, sha256Hex(FILE_V1));
    const focused = await invocation(store, "s-focused");
    assert.equal(
      focused.evidence_class,
      AgentComponentInvocationEvidenceClass.CollectorSnapshot
    );
    assert.equal(focused.definition_hash, fingerprint(FILE_V1));
    assert.equal(focused.local_component_version_id, revision?.id);
    const earlier = await invocation(store, "s-earlier");
    assert.equal(earlier.definition_hash, fingerprint(FILE_V1));
    assert.equal(earlier.local_component_version_id, revision?.id);
    assert.equal(
      await usageVersionHash(store, "s-earlier"),
      fingerprint(FILE_V1)
    );
  });

  test("a focused file whose body differs from the transcript's does not version it", async () => {
    const store = await openStore();
    const otherFile = "---\nname: review\n---\n\n# Review\n\nSomething else.\n";
    await store.db.importer.importSession(
      focusedBodySession("s-mismatch", otherFile),
      "claude"
    );

    const row = await invocation(store, "s-mismatch");
    assert.equal(
      row.evidence_class,
      AgentComponentInvocationEvidenceClass.TranscriptSnapshot
    );
    assert.equal(row.definition_hash, null);
    assert.equal(await usageVersionHash(store, "s-mismatch"), null);
  });

  test("a re-import with focused evidence is not downgraded by the stored unversioned row", async () => {
    const store = await openStore();
    await importBodySession(store, "s-reimport");
    await store.db.importer.importSession(
      focusedBodySession("s-reimport", FILE_V1),
      "claude"
    );

    const row = await invocation(store, "s-reimport");
    assert.equal(row.definition_hash, fingerprint(FILE_V1));
    assert.equal(
      await usageVersionHash(store, "s-reimport"),
      fingerprint(FILE_V1)
    );
  });

  test("a legacy focused row linked to a fingerprint-keyed twin keeps a whole-file link", async () => {
    const store = await openStore();
    await store.db.importer.importSession(
      focusedBodySession("s-legacy-focused", FILE_V1),
      "claude"
    );
    await store.db.prisma.write(async (client) => {
      await client.$executeRawUnsafe("DELETE FROM agent_component_versions");
      await client.$executeRawUnsafe(
        `INSERT INTO agent_component_versions
           (id, component_kind, component_key, source, content_hash, content,
            format, first_seen_at, last_seen_at)
         VALUES ('legacy-twin', 'skill', 'review', '', $1, $2, 'md', $3, $3)`,
        fingerprint(FILE_V1),
        FILE_V1,
        SCAN_AT
      );
      await client.$executeRawUnsafe(
        `UPDATE agent_component_invocations
            SET local_component_version_id = 'legacy-twin'
          WHERE session_id = 's-legacy-focused'`
      );
    });

    const result = await convergeLegacyRevisionBindings(
      store.db.prisma,
      SCAN_AT,
      () => undefined
    );

    assert.equal(result.deletedTwins, 1);
    const [revision, ...extra] = await versions(store);
    assert.equal(extra.length, 0);
    assert.equal(revision?.content_hash, sha256Hex(FILE_V1));
    const row = await invocation(store, "s-legacy-focused");
    assert.equal(row.local_component_version_id, revision?.id);
    assert.equal(row.definition_hash, fingerprint(FILE_V1));
  });

  test("a re-import's focused frontmatter-only edit beats the session's inferred binding", async () => {
    const store = await openStore();
    await scanSkillFile(store, FILE_V1);
    await importBodySession(store, "s-bound");
    assert.equal(
      (await invocation(store, "s-bound")).definition_hash,
      fingerprint(FILE_V1)
    );

    await store.db.importer.importSession(
      focusedBodySession("s-bound", FILE_FRONTMATTER_EDIT),
      "claude"
    );

    const row = await invocation(store, "s-bound");
    assert.equal(
      row.evidence_class,
      AgentComponentInvocationEvidenceClass.CollectorSnapshot
    );
    assert.equal(row.definition_hash, fingerprint(FILE_FRONTMATTER_EDIT));
    const edited = (await versions(store)).find(
      (version) => version.content_hash === sha256Hex(FILE_FRONTMATTER_EDIT)
    );
    assert.equal(row.local_component_version_id, edited?.id);
  });

  test("a failing re-bind of another session neither rolls back the import's revision nor drops the obligation", async () => {
    const store = await openStore();
    await importBodySession(store, "s-earlier");
    await blockRebind(store, "s-earlier");

    await store.db.importer.importSession(
      focusedBodySession("s-focused", FILE_V1),
      "claude"
    );

    const [revision] = await versions(store);
    assert.equal(revision?.content_hash, sha256Hex(FILE_V1));
    assert.equal(
      (await invocation(store, "s-focused")).local_component_version_id,
      revision?.id
    );
    assert.equal((await invocation(store, "s-earlier")).definition_hash, null);
    assert.equal(await owedCount(store), 1);

    await unblockRebind(store);
    assert.equal(
      await drainOwedRevisionRebinds(store.db.prisma, SCAN_AT, () => undefined),
      1
    );
    assert.equal(
      (await invocation(store, "s-earlier")).local_component_version_id,
      revision?.id
    );
    assert.equal(await owedCount(store), 0);
  });

  test("a scan whose re-bind did not finish retries it on the next scan of the same file", async () => {
    const store = await openStore();
    await importBodySession(store, "s-earlier");
    await blockRebind(store, "s-earlier");
    await scanSkillFile(store, FILE_V1);
    assert.equal((await invocation(store, "s-earlier")).definition_hash, null);

    await unblockRebind(store);
    await scanSkillFile(store, FILE_V1);

    assert.equal(
      (await invocation(store, "s-earlier")).definition_hash,
      fingerprint(FILE_V1)
    );
    assert.equal(await owedCount(store), 0);
  });
});

async function blockRebind(store: Store, sessionId: string): Promise<void> {
  await store.db.prisma.write((client) =>
    client.$executeRawUnsafe(
      `CREATE TRIGGER iss_14281_block_rebind
         BEFORE UPDATE ON agent_component_invocations
         WHEN OLD.session_id = '${sessionId}'
       BEGIN SELECT RAISE(ABORT, 'blocked re-bind'); END`
    )
  );
}

async function unblockRebind(store: Store): Promise<void> {
  await store.db.prisma.write((client) =>
    client.$executeRawUnsafe("DROP TRIGGER iss_14281_block_rebind")
  );
}

async function owedCount(store: Store): Promise<number> {
  const rows = await store.db.prisma.client.$queryRawUnsafe<
    { owed: number | bigint }[]
  >("SELECT COUNT(*) AS owed FROM component_revision_rebind_owed");
  return Number(rows[0]?.owed ?? 0);
}
