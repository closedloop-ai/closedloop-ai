import assert from "node:assert/strict";
import {
  computeDefinitionHash,
  sha256Hex,
} from "@repo/api/src/definition-fingerprint";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { test } from "vitest";
import { getAgentComponentDetailLocal } from "../src/main/dashboard/shared-agent-components-api.js";
import {
  insertComponent,
  insertUsage,
} from "./agent-components-test-fixtures.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const KIND = AgentComponentKind.Skill;

const LIVE_CONTENT = "# Hashed Skill\nbytes a live inventory row captured\n";
const ABSENT_CONTENT = "# Hashed Skill\nbytes no live inventory row captured\n";

const LIVE_CONTENT_HASH = sha256Hex(LIVE_CONTENT);
const ABSENT_CONTENT_HASH = sha256Hex(ABSENT_CONTENT);

function usageHash(content: string): string {
  return computeDefinitionHash({ body: content, frontmatter: "", kind: KIND })
    .definitionHash;
}

test("a content-hash slug resolves ONLY when a live inventory row carries that hash", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertComponent(prisma, {
      contentHash: LIVE_CONTENT_HASH,
      externalId: "ext-hashed",
      id: "c-hashed",
      key: "hashed-skill",
      kind: KIND,
    });
    await insertUsage(prisma, {
      invocations: 4,
      key: "hashed-skill",
      kind: KIND,
      sessionId: "s1",
      versionHash: usageHash(LIVE_CONTENT),
    });

    const matched = await getAgentComponentDetailLocal(
      prisma,
      `${KIND}::${LIVE_CONTENT_HASH}`
    );
    assert.ok(matched, "a content-hash slug with a live row must resolve");
    assert.equal(matched.id, `${KIND}::${LIVE_CONTENT_HASH}`);

    const unmatched = await getAgentComponentDetailLocal(
      prisma,
      `${KIND}::${ABSENT_CONTENT_HASH}`
    );
    assert.equal(unmatched, null);
  } finally {
    await close();
  }
});

test("a content-hash slug for a used-only identity 404s, and its name-level slug still resolves", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await insertUsage(prisma, {
      invocations: 7,
      key: "used-only-skill",
      kind: KIND,
      sessionId: "s1",
      versionHash: usageHash(LIVE_CONTENT),
    });

    const byRouteHash = await getAgentComponentDetailLocal(
      prisma,
      `${KIND}::${LIVE_CONTENT_HASH}`
    );
    assert.equal(byRouteHash, null);

    const byUsageHash = await getAgentComponentDetailLocal(
      prisma,
      `${KIND}::${usageHash(LIVE_CONTENT)}`
    );
    assert.equal(byUsageHash, null);

    const byName = await getAgentComponentDetailLocal(
      prisma,
      `${KIND}::used-only-skill`
    );
    assert.ok(byName, "the name-level route must still resolve the identity");
    assert.equal(byName.invocations, 7);
    assert.equal(byName.sourceType, "local");
  } finally {
    await close();
  }
});
