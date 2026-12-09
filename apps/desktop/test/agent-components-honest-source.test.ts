import assert from "node:assert/strict";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { test } from "vitest";
import { honestSourceOf } from "../src/main/dashboard/agent-component-honest-source.js";
import { listAgentComponentsLocal } from "../src/main/dashboard/shared-agent-components-api.js";
import {
  insertComponent,
  insertUsage,
} from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const REPO_URL = "https://github.com/closedloop-ai/claude-plugins";
const PLUGIN_REPO_URL = "https://github.com/closedloop-ai/code-review-plugin";
const LEGACY_SOURCE_URL = "https://github.com/closedloop-ai/legacy-source";

/**
 * CROSS-SURFACE PARITY — what the CLOUD resolver answers for these same rows.
 *
 * The two surfaces are pinned to ONE answer, and the wire that makes them the
 * same row is `mapAgentComponentToSynced`
 * (`apps/desktop/src/main/database/component-sync-source.ts`), which maps desktop
 * `row.source_url` -> the cloud's `sourceUrl` and desktop `row.pack_id` ->
 * `packId`. Cloud runs the same ordered switch (pack-minus-echo, then
 * `sourceUrl`, then project, then scope, else nothing).
 *
 *  - `source_url` only            -> cloud `{true, sourceUrl, Repo}`; desktop must match.
 *  - pack_id == key + `source_url`-> cloud rejects the pack echo, then hits its
 *    `sourceUrl` branch: `{true, sourceUrl, Repo}`. Desktop must match. This is
 *    the pair that DIVERGED before the fix (desktop said `{false, null, Local}`).
 *  - pack_id != key               -> both `{true, packId, Pack}`.
 *  - scope only                   -> both `{true, scope, Local}`.
 *  - install_path only            -> both `{false, null, Local}` (a path is a
 *    location, not provenance, and the cloud column is org-wide).
 *  - nothing at all               -> both `{false, null, Local}` / `Server` for mcp.
 *
 * The ONE row with no cloud twin is the legacy bare-`source` fixture: `source`
 * is not part of the sync payload at all, so a cloud row for it would carry no
 * `sourceUrl` and answer `{false, null, Local}`. That is not a parity break in
 * practice — no writer produces such a row — and it is stated here rather than
 * papered over, so nobody reads that case as a cross-surface guarantee.
 */
test("listAgentComponentsLocal emits an honest Source projection beside the unchanged legacy pair (ISS-5009)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      id: "c-echo",
      kind: "skill",
      externalId: "echo-skill",
      key: "echo-skill",
    });
    await insertComponent(prisma, {
      id: "c-pack",
      kind: "skill",
      externalId: "ext-packed",
      key: "packed-skill",
      packId: "closedloop-plugins",
    });
    await insertComponent(prisma, {
      id: "c-plugin-echo",
      kind: "plugin",
      externalId: "ext-plugin-echo",
      key: "code",
      packId: "code",
    });
    await insertComponent(prisma, {
      id: "c-plugin-mixed",
      kind: "plugin",
      externalId: "ext-plugin-mixed",
      key: "closedloop",
      name: "ClosedLoop",
      packId: "ClosedLoop",
    });
    await insertComponent(prisma, {
      id: "c-scope",
      kind: "skill",
      externalId: "ext-scoped",
      key: "scoped-skill",
      scope: "user",
    });
    await insertComponent(prisma, {
      id: "c-path",
      kind: "skill",
      externalId: "ext-path-only",
      key: "path-only-skill",
      installPath: ".claude/skills/path-only.md",
    });
    await insertComponent(prisma, {
      id: "c-repo",
      kind: "skill",
      externalId: "ext-repo",
      key: "repo-skill",
      sourceUrl: REPO_URL,
    });
    // Local}` — while the cloud, whose `sourceUrl` is fed from this very column
    // (`mapAgentComponentToSynced` maps `row.source_url` -> `sourceUrl`),
    // answered `{true, sourceUrl, Repo}` for the SAME component. That is the
    await insertComponent(prisma, {
      id: "c-plugin-repo",
      kind: "plugin",
      externalId: "ext-plugin-repo",
      key: "code-review",
      name: "code-review",
      packId: "code-review",
      sourceUrl: PLUGIN_REPO_URL,
    });
    await insertComponent(prisma, {
      id: "c-legacy-source",
      kind: "skill",
      externalId: "ext-legacy-source",
      key: "legacy-source-skill",
      source: LEGACY_SOURCE_URL,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    assert.equal(result.total, 9);
    const byId = new Map(result.items.map((item) => [item.id, item]));

    const echo = byId.get("skill::echo-skill");
    assert.ok(echo);
    assert.equal(echo.source, "echo-skill");
    assert.equal(echo.sourceType, "local");
    assert.deepEqual(echo.honestSource, {
      hasProvenance: false,
      source: null,
      sourceType: "local",
    });

    const packed = byId.get("skill::packed-skill");
    assert.ok(packed);
    assert.deepEqual(packed.honestSource, {
      hasProvenance: true,
      source: "closedloop-plugins",
      sourceType: "pack",
    });

    const pluginEcho = byId.get("plugin::code");
    assert.ok(pluginEcho);
    assert.equal(pluginEcho.source, "code");
    assert.deepEqual(pluginEcho.honestSource, {
      hasProvenance: false,
      source: null,
      sourceType: "local",
    });

    const pluginMixed = byId.get("plugin::closedloop");
    assert.ok(pluginMixed);
    assert.deepEqual(pluginMixed.honestSource, {
      hasProvenance: false,
      source: null,
      sourceType: "local",
    });

    const scoped = byId.get("skill::scoped-skill");
    assert.ok(scoped);
    assert.deepEqual(scoped.honestSource, {
      hasProvenance: true,
      source: "user",
      sourceType: "local",
    });

    const pathOnly = byId.get("skill::path-only-skill");
    assert.ok(pathOnly);
    assert.equal(pathOnly.source, ".claude/skills/path-only.md");
    assert.deepEqual(pathOnly.honestSource, {
      hasProvenance: false,
      source: null,
      sourceType: "local",
    });

    const repo = byId.get("skill::repo-skill");
    assert.ok(repo);
    assert.equal(repo.source, "ext-repo");
    assert.equal(repo.sourceType, "local");
    assert.deepEqual(repo.honestSource, {
      hasProvenance: true,
      source: REPO_URL,
      sourceType: "repo",
    });

    const pluginRepo = byId.get("plugin::code-review");
    assert.ok(pluginRepo);
    assert.equal(pluginRepo.source, "code-review");
    assert.equal(pluginRepo.sourceType, "pack");
    assert.deepEqual(pluginRepo.honestSource, {
      hasProvenance: true,
      source: PLUGIN_REPO_URL,
      sourceType: "repo",
    });

    const legacySource = byId.get("skill::legacy-source-skill");
    assert.ok(legacySource);
    assert.equal(legacySource.source, LEGACY_SOURCE_URL);
    assert.equal(legacySource.sourceType, "local");
    assert.deepEqual(legacySource.honestSource, {
      hasProvenance: true,
      source: LEGACY_SOURCE_URL,
      sourceType: "repo",
    });
  } finally {
    await close();
  }
});

test("listAgentComponentsLocal reports no provenance for an unresolved-source usage identity (ISS-5009)", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "skill",
      key: "local-only-skill",
      invocations: 3,
    });
    await insertUsage(prisma, {
      sessionId: "s1",
      kind: "mcp",
      key: "_add_comment_to_issue",
      invocations: 2,
    });

    const result = await listAgentComponentsLocal(prisma, {});
    const byId = new Map(result.items.map((item) => [item.id, item]));

    const orphanSkill = byId.get("skill::local-only-skill");
    assert.ok(orphanSkill);
    assert.equal(orphanSkill.source, "local-only-skill");
    assert.deepEqual(orphanSkill.honestSource, {
      hasProvenance: false,
      source: null,
      sourceType: "local",
    });

    const orphanMcp = byId.get("mcp::_add_comment_to_issue");
    assert.ok(orphanMcp);
    assert.equal(orphanMcp.source, "_add_comment_to_issue");
    assert.deepEqual(orphanMcp.honestSource, {
      hasProvenance: false,
      source: null,
      sourceType: "server",
    });
  } finally {
    await close();
  }
});

test("honestSourceOf never emits project_path itself as the source value (ISS-5009)", () => {
  const projectPath = "/home/someone/Workspace/private-client-repo";
  const row = {
    component_kind: "skill",
    external_id: "scoped-skill",
    component_key: "scoped-skill",
    source: null,
    source_url: null,
    install_path: null,
    pack_id: null,
    scope: null,
    project_path: projectPath,
  };

  assert.deepEqual(honestSourceOf(row, AgentComponentKind.Skill), {
    hasProvenance: true,
    source: "project",
    sourceType: "repo",
  });

  assert.deepEqual(
    honestSourceOf({ ...row, scope: "user" }, AgentComponentKind.Skill),
    {
      hasProvenance: true,
      source: "user",
      sourceType: "local",
    }
  );
});

test("honestSourceOf strips userinfo from source_url (ISS-5009)", () => {
  const row = {
    component_kind: "skill",
    external_id: "ext-cred",
    component_key: "cred-skill",
    source: null,
    source_url: "https://user:token123@github.com/org/repo.git",
    install_path: null,
    pack_id: null,
    scope: null,
    project_path: null,
  };

  assert.deepEqual(honestSourceOf(row, AgentComponentKind.Skill), {
    hasProvenance: true,
    source: "https://github.com/org/repo.git",
    sourceType: "repo",
  });

  const noCredRow = { ...row, source_url: "https://github.com/org/repo.git" };
  assert.deepEqual(honestSourceOf(noCredRow, AgentComponentKind.Skill), {
    hasProvenance: true,
    source: "https://github.com/org/repo.git",
    sourceType: "repo",
  });
});
