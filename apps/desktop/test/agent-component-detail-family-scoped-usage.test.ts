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
const KEY = "frankenstein";

const LIVE_CONTENT = "# Frankenstein\nthe bytes the live inventory row holds\n";
const LIVE_CONTENT_HASH = sha256Hex(LIVE_CONTENT);

const PRIOR_CONTENT = "# Frankenstein\nthe bytes an earlier revision held\n";

const HASH_SLUG = `${KIND}::${LIVE_CONTENT_HASH}`;
const NAME_SLUG = `${KIND}::${KEY}`;

function usageHash(content: string): string {
  return computeDefinitionHash({ body: content, frontmatter: "", kind: KIND })
    .definitionHash;
}

async function seedFamily(
  prisma: Parameters<typeof insertComponent>[0]
): Promise<void> {
  await insertComponent(prisma, {
    content: LIVE_CONTENT,
    contentHash: LIVE_CONTENT_HASH,
    externalId: "ext-frankenstein",
    id: "c-frankenstein",
    key: KEY,
    kind: KIND,
  });
  await insertUsage(prisma, {
    invocations: 4,
    key: KEY,
    kind: KIND,
    sessionId: "sess-current",
    versionHash: usageHash(LIVE_CONTENT),
  });
  await insertUsage(prisma, {
    invocations: 10,
    key: KEY,
    kind: KIND,
    sessionId: "sess-prior",
    versionHash: usageHash(PRIOR_CONTENT),
  });
  await insertUsage(prisma, {
    invocations: 60,
    key: KEY,
    kind: KIND,
    sessionId: "sess-unstamped",
    versionHash: null,
  });
}

test("a content-hash route sums the FAMILY, including version-less and sibling-version usage", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedFamily(prisma);

    const detail = await getAgentComponentDetailLocal(prisma, HASH_SLUG);
    assert.ok(detail, "the content-hash slug must resolve its live row");

    assert.equal(detail.invocations, 74);
    assert.equal(detail.sessions, 3);
  } finally {
    await close();
  }
});

test("the content-hash route and the name-level route report the SAME population", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedFamily(prisma);

    const byHash = await getAgentComponentDetailLocal(prisma, HASH_SLUG);
    const byName = await getAgentComponentDetailLocal(prisma, NAME_SLUG);
    assert.ok(byHash && byName);

    assert.equal(typeof byHash.invocations, "number");
    assert.ok((byHash.invocations ?? 0) > 0);
    assert.equal(typeof byName.invocations, "number");

    assert.deepEqual(
      { invocations: byHash.invocations, sessions: byHash.sessions },
      { invocations: byName.invocations, sessions: byName.sessions }
    );
  } finally {
    await close();
  }
});

test("the per-session breakdown spans the family too, not just the routed version", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedFamily(prisma);

    const detail = await getAgentComponentDetailLocal(prisma, HASH_SLUG);
    assert.ok(detail);

    assert.deepEqual(detail.usageSessions?.map((s) => s.sessionId).sort(), [
      "sess-current",
      "sess-prior",
      "sess-unstamped",
    ]);
    assert.equal(
      detail.usageSessions?.find((s) => s.sessionId === "sess-unstamped")
        ?.versionHash,
      null
    );
    assert.equal(
      detail.usageSessions?.find((s) => s.sessionId === "sess-current")
        ?.versionHash,
      usageHash(LIVE_CONTENT)
    );
  } finally {
    await close();
  }
});

test("widening stops at the identity: another component's usage is never summed in", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedFamily(prisma);
    await insertUsage(prisma, {
      invocations: 500,
      key: "some-other-skill",
      kind: KIND,
      sessionId: "sess-other",
      versionHash: null,
    });

    const detail = await getAgentComponentDetailLocal(prisma, HASH_SLUG);
    assert.ok(detail);
    assert.equal(detail.invocations, 74);
    assert.equal(detail.sessions, 3);
  } finally {
    await close();
  }
});

test("the optimization panel's disclosed version scope is still published", async () => {
  const { prisma, close } = await openTestPrisma();
  try {
    await seedFamily(prisma);

    const detail = await getAgentComponentDetailLocal(prisma, HASH_SLUG);
    assert.ok(detail);

    assert.equal(detail.analyticsFingerprint, usageHash(LIVE_CONTENT));
    assert.equal(detail.analyticsKey, KEY);
  } finally {
    await close();
  }
});
