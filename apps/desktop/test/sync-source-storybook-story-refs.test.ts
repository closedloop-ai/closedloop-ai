/**
 * @file sync-source-storybook-story-refs.test.ts
 * @description ISS-14805: an extracted `storybook_story` ref persists through
 * `persistArtifactLinks` and reaches the wire through `loadSyncedSessions`,
 * and a link row of a kind this build does not know (written by a newer
 * Desktop before a downgrade) is skipped without failing the session.
 */
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  ArtifactRefConfidence,
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { PRODUCTION_STORYBOOK_BASE_URL } from "@repo/api/src/types/storybook-origins";
import { test } from "vitest";
import type { ArtifactRefRecord } from "../src/main/collectors/parsing/artifact-ref-record.js";
import { persistArtifactLinks } from "../src/main/database/artifact-link-persistence.js";
import { openTestDb } from "./agent-db-test-utils.js";

const NOW = "2026-11-20T10:00:00.000Z";
const STORY_ID = "primitives-badge--default";

function emptyAttributionCache() {
  return { attributionByCwd: new Map(), repoFullNameByPath: new Map() };
}

function storyRef(overrides: Partial<ArtifactRefRecord>): ArtifactRefRecord {
  return {
    targetKind: ArtifactRefTargetKind.StorybookStory,
    targetIdentity: "",
    storyId: STORY_ID,
    relation: ArtifactRefRelation.Input,
    method: ArtifactRefMethod.UrlInMessage,
    confidence: ArtifactRefConfidence.UrlMatch,
    evidence: "{}",
    observedAt: NOW,
    extractorVersion: 35,
    isPrimary: false,
    ...overrides,
  };
}

test("ISS-14805: story refs persist and sync by build and by branch, and an unknown stored kind is skipped", async () => {
  const db = await openTestDb(mkdtempSync(join(tmpdir(), "iss14805-sync-")));
  try {
    await db.run(
      `INSERT INTO sessions (id, status, started_at, updated_at, harness, billing_mode)
       VALUES ('s1', 'inactive', $1, $1, 'claude', 'metered_api')`,
      NOW
    );
    await db.prisma.write((client) =>
      client.$transaction((tx) =>
        persistArtifactLinks(
          tx,
          "s1",
          [
            storyRef({
              targetIdentity: JSON.stringify([
                STORY_ID,
                null,
                PRODUCTION_STORYBOOK_BASE_URL,
              ]),
              deploymentUrl: PRODUCTION_STORYBOOK_BASE_URL,
            }),
            storyRef({
              targetIdentity: JSON.stringify([STORY_ID, "vibe/badge", null]),
              branchName: "vibe/badge",
              relation: ArtifactRefRelation.Created,
              method: ArtifactRefMethod.StoryFileWrite,
              confidence: ArtifactRefConfidence.HarnessRecord,
            }),
          ],
          NOW,
          () => undefined
        )
      )
    );
    await db.run(
      `INSERT INTO artifacts (id, identity_key, kind, slug, created_at, last_seen_at)
       VALUES ('art-future', 'future:1', 'some_future_kind', 'x', $1, $1)`,
      NOW
    );
    await db.run(
      `INSERT INTO session_artifact_links
         (id, session_id, artifact_id, relation, method, evidence, extractor_version, observed_at, created_at)
       VALUES ('l-future', 's1', 'art-future', 'input', 'future_method', '{}', 99, $1, $1)`,
      NOW
    );

    const [session] = await db.syncSource.loadSyncedSessions(
      ["s1"],
      emptyAttributionCache()
    );
    const refs = (session?.artifactRefs ?? [])
      .filter((ref) => ref.kind === ArtifactRefTargetKind.StorybookStory)
      .sort((a, b) => a.method.localeCompare(b.method));
    assert.deepEqual(refs, [
      {
        kind: ArtifactRefTargetKind.StorybookStory,
        storyId: STORY_ID,
        branchName: "vibe/badge",
        method: ArtifactRefMethod.StoryFileWrite,
        relation: ArtifactRefRelation.Created,
        observedAt: NOW,
      },
      {
        kind: ArtifactRefTargetKind.StorybookStory,
        storyId: STORY_ID,
        deploymentUrl: PRODUCTION_STORYBOOK_BASE_URL,
        method: ArtifactRefMethod.UrlInMessage,
        relation: ArtifactRefRelation.Input,
        observedAt: NOW,
      },
    ]);
    assert.equal(
      session?.artifactRefs?.some(
        (ref) => (ref.kind as string) === "some_future_kind"
      ),
      false
    );
  } finally {
    await db.close();
  }
});
