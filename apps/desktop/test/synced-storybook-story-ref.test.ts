import assert from "node:assert/strict";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  syncedArtifactRefSchema,
} from "@repo/api/src/types/session-artifact-link";
import { PRODUCTION_STORYBOOK_BASE_URL } from "@repo/api/src/types/storybook-origins";
import { describe, test } from "vitest";
import type { SqliteArtifactLinkRow } from "../src/main/database/db-row-types.js";
import { buildStorybookStoryArtifactRefs } from "../src/main/database/synced-storybook-story-ref.js";

const STORY_ID = "primitives-badge--default";

describe("ISS-14805: stored storybook_story link to wire ref", () => {
  test("a build-located link becomes one wire ref the current schema accepts", () => {
    const refs = buildStorybookStoryArtifactRefs(
      link({ url: PRODUCTION_STORYBOOK_BASE_URL })
    );
    assert.deepEqual(refs, [
      {
        kind: ArtifactRefTargetKind.StorybookStory,
        storyId: STORY_ID,
        deploymentUrl: PRODUCTION_STORYBOOK_BASE_URL,
        method: ArtifactRefMethod.UrlInMessage,
        relation: ArtifactRefRelation.Input,
        observedAt: "2026-11-20T10:00:00.000Z",
      },
    ]);
    assert.equal(syncedArtifactRefSchema.safeParse(refs[0]).success, true);
  });

  test("a branch-located link carries the branch and no deployment key", () => {
    const [ref] = buildStorybookStoryArtifactRefs(
      link({
        branch_name: "vibe/badge",
        method: ArtifactRefMethod.StoryFileWrite,
        relation: ArtifactRefRelation.Created,
      })
    );
    assert.equal(ref?.branchName, "vibe/badge");
    assert.equal(Object.hasOwn(ref ?? {}, "deploymentUrl"), false);
  });

  test.each([
    [
      "a malformed story id",
      link({ slug: "Not A Story", url: PRODUCTION_STORYBOOK_BASE_URL }),
    ],
    ["an http build", link({ url: "http://storybook.example" })],
    [
      "a credentialed build",
      link({ url: "https://user:pass@storybook.example" }),
    ],
    ["neither a branch nor a build", link()],
  ])("sends nothing for %s", (_name, row) => {
    assert.deepEqual(buildStorybookStoryArtifactRefs(row), []);
  });
});

function link(
  overrides: Partial<SqliteArtifactLinkRow> = {}
): SqliteArtifactLinkRow {
  return {
    session_id: "session-1",
    target_kind: ArtifactRefTargetKind.StorybookStory,
    slug: STORY_ID,
    is_primary: false,
    method: ArtifactRefMethod.UrlInMessage,
    repo_full_name: null,
    pr_number: null,
    url: null,
    relation: ArtifactRefRelation.Input,
    sha: null,
    title: null,
    branch_name: null,
    priority: null,
    link_observed_at: "2026-11-20T10:00:00.000Z",
    artifact_committed_at: null,
    artifact_observed_at: null,
    artifact_last_seen_at: null,
    base_ref: null,
    pr_opened_at: null,
    ...overrides,
  };
}
