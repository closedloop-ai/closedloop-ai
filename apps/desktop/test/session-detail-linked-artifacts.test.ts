import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DocumentType } from "@repo/api/src/types/document";
import {
  ArtifactRefMethod,
  ArtifactRefTargetKind,
  SessionArtifactLinkRole,
} from "@repo/api/src/types/session-artifact-link";
import { test } from "vitest";
import { createSessionAttributionResolverCache } from "../src/main/agent-sync/agent-session-attribution.js";
import { SESSION_DOCUMENT_LINK_SCAN_LIMIT } from "../src/main/database/session-detail-link-reads.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { projectLocalLinkedArtifacts } from "../src/main/session/local-linked-artifacts.js";
import { getSharedAgentSessionDetail } from "../src/main/session/shared-agent-session-detail-read.js";

const SESSION_ID = "iss5617-session";
const AT = "2026-07-10T00:00:00.000Z";

type TestDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

async function openDb(dir: string): Promise<TestDb> {
  return await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => AT,
  });
}

async function seedDocumentLink(
  db: TestDb,
  options: {
    key: string;
    slug: string;
    method: string;
    isPrimary?: boolean;
    title?: string | null;
  }
): Promise<void> {
  await db.run(
    `INSERT OR IGNORE INTO artifacts (id, identity_key, kind, slug, title, created_at, last_seen_at)
     VALUES (?, ?, 'closedloop_artifact', ?, ?, ?, ?)`,
    `art-${options.key}`,
    `closedloop_artifact:${options.key}`,
    options.slug,
    options.title ?? null,
    AT,
    AT
  );
  await db.run(
    `INSERT INTO session_artifact_links
       (id, session_id, artifact_id, relation, method, evidence, is_primary, extractor_version, observed_at, created_at)
     VALUES (?, ?, ?, 'referenced', ?, '{}', ?, 1, ?, ?)`,
    `link-${options.key}`,
    SESSION_ID,
    `art-${options.key}`,
    options.method,
    options.isPrimary ? 1 : 0,
    AT,
    AT
  );
}

test("ISS-5617: the desktop-local detail projects its session's document links as pill-ready linked artifacts", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5617-linked-"));
  const db = await openDb(dir);
  try {
    await db.run(
      "INSERT INTO sessions (id, status) VALUES (?, 'completed')",
      SESSION_ID
    );
    await seedDocumentLink(db, {
      key: "iss",
      slug: "ISS-5617",
      method: ArtifactRefMethod.McpToolCall,
      isPrimary: true,
    });
    await seedDocumentLink(db, {
      key: "prd",
      slug: "PRD-567",
      method: ArtifactRefMethod.SlugInMessage,
    });

    const detail = await getSharedAgentSessionDetail(db.syncSource, SESSION_ID);
    assert.ok(detail, "the local detail resolves");

    const bySlug = new Map(
      (detail.linkedArtifacts ?? []).map((artifact) => [
        artifact.slug,
        artifact,
      ])
    );
    assert.deepEqual(
      [...bySlug.keys()].sort(),
      ["ISS-5617", "PRD-567"],
      "every distinct document link reaches the pill row"
    );

    assert.equal(bySlug.get("ISS-5617")?.documentType, DocumentType.Feature);
    assert.equal(bySlug.get("PRD-567")?.documentType, DocumentType.Prd);

    assert.equal(bySlug.get("ISS-5617")?.role, SessionArtifactLinkRole.Input);
    assert.equal(
      bySlug.get("PRD-567")?.role,
      SessionArtifactLinkRole.Referenced
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5617: the same slug reached by two methods projects ONE pill at the higher-precedence role", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5617-dedupe-"));
  const db = await openDb(dir);
  try {
    await db.run(
      "INSERT INTO sessions (id, status) VALUES (?, 'completed')",
      SESSION_ID
    );

    await seedDocumentLink(db, {
      key: "dupe-a",
      slug: "ISS-5617",
      method: ArtifactRefMethod.SlugInMessage,
    });
    await seedDocumentLink(db, {
      key: "dupe-b",
      slug: "ISS-5617",
      method: ArtifactRefMethod.LaunchMetadata,
    });

    const detail = await getSharedAgentSessionDetail(db.syncSource, SESSION_ID);
    assert.ok(detail, "the local detail resolves");
    assert.equal(detail.linkedArtifacts?.length, 1, "one pill per slug");
    assert.equal(detail.linkedArtifacts?.[0]?.slug, "ISS-5617");
    assert.equal(
      detail.linkedArtifacts?.[0]?.role,
      SessionArtifactLinkRole.Input,
      "launch_metadata outranks a prose mention"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5617: a session with no document links leaves linkedArtifacts ABSENT so the row still renders nothing", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5617-empty-"));
  const db = await openDb(dir);
  try {
    await db.run(
      "INSERT INTO sessions (id, status) VALUES (?, 'completed')",
      SESSION_ID
    );

    await db.run(
      `INSERT INTO artifacts (id, identity_key, kind, repo_full_name, branch_name, created_at, last_seen_at)
       VALUES ('art-branch', 'branch:iss5617', 'branch', 'closedloop-ai/closedloop-ai', 'fix/iss-5617', ?, ?)`,
      AT,
      AT
    );
    await db.run(
      `INSERT INTO session_artifact_links
         (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
       VALUES ('link-branch', ?, 'art-branch', 'workspace', 'git_command', '{}', 1, ?, ?)`,
      SESSION_ID,
      AT,
      AT
    );

    const detail = await getSharedAgentSessionDetail(db.syncSource, SESSION_ID);
    assert.ok(detail, "the local detail resolves");

    assert.equal(
      Object.hasOwn(detail, "linkedArtifacts"),
      false,
      "no document links means the key is omitted entirely"
    );
    assert.equal(
      Object.hasOwn(detail, "linkedArtifactsTotal"),
      false,
      "and no total is fabricated for a set that does not exist"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5617: a non-document slug prefix grows no row, so the desktop cannot list a session the web pane would not", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5617-untyped-"));
  const db = await openDb(dir);
  try {
    await db.run(
      "INSERT INTO sessions (id, status) VALUES (?, 'completed')",
      SESSION_ID
    );

    await seedDocumentLink(db, {
      key: "project",
      slug: "PRO-42",
      method: ArtifactRefMethod.SlugInCwd,
    });
    await seedDocumentLink(db, {
      key: "self",
      slug: "SES-88",
      method: ArtifactRefMethod.SlugInSessionSlug,
    });

    const detail = await getSharedAgentSessionDetail(db.syncSource, SESSION_ID);
    assert.ok(detail, "the local detail resolves");
    assert.equal(
      Object.hasOwn(detail, "linkedArtifacts"),
      false,
      "no document-typed link means no row at all"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5617: the FEA/ISS spellings of one issue fold to a single pill", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5617-alias-"));
  const db = await openDb(dir);
  try {
    await db.run(
      "INSERT INTO sessions (id, status) VALUES (?, 'completed')",
      SESSION_ID
    );

    await seedDocumentLink(db, {
      key: "alias-legacy",
      slug: "fea-1952",
      method: ArtifactRefMethod.SlugInBranch,
    });
    await seedDocumentLink(db, {
      key: "alias-canonical",
      slug: "ISS-1952",
      method: ArtifactRefMethod.SlugInMessage,
    });

    const detail = await getSharedAgentSessionDetail(db.syncSource, SESSION_ID);
    assert.ok(detail, "the local detail resolves");
    assert.equal(
      detail.linkedArtifacts?.length,
      1,
      "one pill per artifact, not per spelling"
    );

    assert.equal(detail.linkedArtifacts?.[0]?.slug, "FEA-1952");
    assert.equal(
      detail.linkedArtifacts?.[0]?.documentType,
      DocumentType.Feature
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-5617: the projector yields nothing for a session that carries no refs at all", () => {
  assert.deepEqual(projectLocalLinkedArtifacts(undefined), []);
  assert.deepEqual(projectLocalLinkedArtifacts([]), []);
});

/**
 * ISS-5617 (codex review): the "Linked artifacts" total must describe the local
 * link set. Until ISS-14597 the batch loader cut every session to 100 refs
 * shared by documents, branches and PRs, so 60 document links beside 50 branch
 * links kept 50 documents, and the row read "+44" when the honest answer was
 * "+54". The synced refs and the detail now both carry every document.
 */
test("ISS-5617: the detail serves every local document link and reports their total", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5617-capped-"));
  const db = await openDb(dir);
  const documentLinkCount = 60;
  const branchLinkCount = 50;
  try {
    await db.run(
      "INSERT INTO sessions (id, status) VALUES (?, 'completed')",
      SESSION_ID
    );
    for (let index = 0; index < documentLinkCount; index += 1) {
      await seedDocumentLink(db, {
        key: `capped-${index}`,
        slug: `ISS-${6000 + index}`,
        method: ArtifactRefMethod.SlugInMessage,
      });
    }
    // Branch refs crowded documents out of the producer's 100-ref cut until
    // ISS-14597.
    for (let index = 0; index < branchLinkCount; index += 1) {
      await db.run(
        `INSERT INTO artifacts (id, identity_key, kind, repo_full_name, branch_name, created_at, last_seen_at)
         VALUES (?, ?, 'branch', 'closedloop-ai/closedloop-ai', ?, ?, ?)`,
        `art-cap-branch-${index}`,
        `branch:iss5617-cap-${index}`,
        `fix/iss-5617-cap-${index}`,
        AT,
        AT
      );
      await db.run(
        `INSERT INTO session_artifact_links
           (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
         VALUES (?, ?, ?, 'workspace', 'git_command', '{}', 1, ?, ?)`,
        `link-cap-branch-${index}`,
        SESSION_ID,
        `art-cap-branch-${index}`,
        AT,
        AT
      );
    }

    const [synced] = await db.syncSource.loadSyncedSessions(
      [SESSION_ID],
      createSessionAttributionResolverCache()
    );
    const syncedDocumentRefs = (synced?.artifactRefs ?? []).filter(
      (ref) => ref.kind === ArtifactRefTargetKind.ClosedloopArtifact
    );
    assert.equal(syncedDocumentRefs.length, documentLinkCount);

    const detail = await getSharedAgentSessionDetail(db.syncSource, SESSION_ID);
    assert.ok(detail, "the local detail resolves");
    assert.equal(
      detail.linkedArtifacts?.length,
      documentLinkCount,
      "the detail serves EVERY local document link"
    );
    assert.equal(
      detail.linkedArtifactsTotal,
      documentLinkCount,
      "and reports the true total"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

async function seedDocumentLinks(db: TestDb, count: number): Promise<void> {
  await db.run(
    "INSERT INTO sessions (id, status) VALUES (?, 'completed')",
    SESSION_ID
  );
  for (let index = 0; index < count; index += 1) {
    await seedDocumentLink(db, {
      key: `scan-${index}`,
      slug: `ISS-${20_000 + index}`,
      method: ArtifactRefMethod.SlugInMessage,
    });
  }
}

test("ISS-9863: one link past the scan ceiling serves the ceiling's worth and WITHHOLDS the total", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss9863-overflow-"));
  const db = await openDb(dir);
  try {
    await seedDocumentLinks(db, SESSION_DOCUMENT_LINK_SCAN_LIMIT + 1);
    const detail = await getSharedAgentSessionDetail(db.syncSource, SESSION_ID);
    assert.ok(detail, "the local detail resolves");
    assert.equal(
      detail.linkedArtifacts?.length,
      SESSION_DOCUMENT_LINK_SCAN_LIMIT,
      "the served list is the scan ceiling's worth, not the probe row too"
    );
    assert.equal(
      Object.hasOwn(detail, "linkedArtifactsTotal"),
      false,
      "no total is claimed — a total folded from a prefix is the lie this test exists to catch"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test("ISS-9863: exactly the scan ceiling's worth of links is complete and states its total", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss9863-at-cap-"));
  const db = await openDb(dir);
  try {
    await seedDocumentLinks(db, SESSION_DOCUMENT_LINK_SCAN_LIMIT);
    const detail = await getSharedAgentSessionDetail(db.syncSource, SESSION_ID);
    assert.ok(detail, "the local detail resolves");
    assert.equal(
      detail.linkedArtifacts?.length,
      SESSION_DOCUMENT_LINK_SCAN_LIMIT
    );
    assert.equal(
      detail.linkedArtifactsTotal,
      SESSION_DOCUMENT_LINK_SCAN_LIMIT,
      "at the ceiling the read is complete, so the total is stated"
    );
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
});
