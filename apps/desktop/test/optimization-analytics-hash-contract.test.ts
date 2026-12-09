import assert from "node:assert/strict";
import {
  computeDefinitionHash,
  sha256Hex,
} from "@repo/api/src/definition-fingerprint";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { afterAll, test } from "vitest";
import { getAgentComponentDetailLocal } from "../src/main/dashboard/shared-agent-components-api.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { openTestPrisma } from "./prisma-test-utils.js";

const openStores: Array<() => Promise<void>> = [];
afterAll(async () => {
  for (const close of openStores) {
    await close();
  }
});

async function openScopedPrisma(): Promise<DesktopPrisma> {
  const { prisma, close } = await openTestPrisma();
  openStores.push(close);
  return prisma;
}

const KIND = AgentComponentKind.Skill;
const KEY = "deep-research";
const CONTENT_A = "# Deep Research\nversion A body\n";
const CONTENT_B = "# Deep Research\nversion B body — different bytes\n";

function rawHash(content: string): string {
  return sha256Hex(content);
}

function usageHash(content: string): string {
  return computeDefinitionHash({ frontmatter: "", body: content, kind: KIND })
    .definitionHash;
}

async function insertComponentWithContent(
  prisma: DesktopPrisma,
  id: string,
  content: string
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_components
         (id, component_kind, external_id, component_key, name, harness, source,
          content, content_hash, resolved_state, first_seen_at, last_seen_at)
       VALUES ($1, $2, $1, $3, $3, 'claude', NULL, $4, $5, 'resolved',
               '2026-01-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z')`,
      id,
      KIND,
      KEY,
      content,
      rawHash(content)
    )
  );
}

async function insertSessionAndUsage(
  prisma: DesktopPrisma,
  sessionId: string,
  content: string,
  invocations: number
): Promise<void> {
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO sessions (id, name, status, started_at, updated_at, harness)
       VALUES ($1, $1, 'completed', '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', 'claude')`,
      sessionId
    )
  );
  await prisma.write((client) =>
    client.$executeRawUnsafe(
      `INSERT INTO agent_component_session_usage
         (session_id, component_kind, component_key, invocations, error_count,
          harness, component_version_hash, first_invoked_at, last_invoked_at, started_day)
       VALUES ($1, $2, $3, $4, 0, 'claude', $5,
               '2026-06-01T00:00:00.000Z', '2026-06-01T00:00:00.000Z', '2026-06-01')`,
      sessionId,
      KIND,
      KEY,
      invocations,
      usageHash(content)
    )
  );
}

test("the panel scope getAgentComponentDetailLocal publishes is the DEFINITION hash usage rows carry, not the raw content_hash slug fingerprint", async () => {
  const prisma = await openScopedPrisma();
  await insertComponentWithContent(prisma, "ac-a", CONTENT_A);
  await insertComponentWithContent(prisma, "ac-b", CONTENT_B);
  await insertSessionAndUsage(prisma, "s-a", CONTENT_A, 3);
  await insertSessionAndUsage(prisma, "s-b", CONTENT_B, 5);

  const slugA = `${KIND}::${rawHash(CONTENT_A)}`;
  const detailA = await getAgentComponentDetailLocal(prisma, slugA);

  assert.ok(detailA, "version A detail resolves by its content-hash slug");
  assert.equal(detailA.analyticsFingerprint, usageHash(CONTENT_A));
  assert.notEqual(detailA.analyticsFingerprint, rawHash(CONTENT_A));

  const slugB = `${KIND}::${rawHash(CONTENT_B)}`;
  const detailB = await getAgentComponentDetailLocal(prisma, slugB);
  assert.ok(detailB, "version B detail resolves");
  assert.equal(detailB.analyticsFingerprint, usageHash(CONTENT_B));
  assert.notEqual(detailB.analyticsFingerprint, rawHash(CONTENT_B));
  assert.deepEqual(
    { invocations: detailA.invocations, sessions: detailA.sessions },
    { invocations: 8, sessions: 2 }
  );
  assert.deepEqual(
    { invocations: detailB.invocations, sessions: detailB.sessions },
    { invocations: detailA.invocations, sessions: detailA.sessions }
  );
});

test("a legacy name-level slug aggregates both versions and emits no analyticsFingerprint", async () => {
  const prisma = await openScopedPrisma();
  await insertComponentWithContent(prisma, "acn-a", CONTENT_A);
  await insertComponentWithContent(prisma, "acn-b", CONTENT_B);
  await insertSessionAndUsage(prisma, "sn-a", CONTENT_A, 3);
  await insertSessionAndUsage(prisma, "sn-b", CONTENT_B, 5);

  const detail = await getAgentComponentDetailLocal(prisma, `${KIND}::${KEY}`);
  assert.ok(detail);
  assert.equal(detail.invocations, 8);
  assert.equal(detail.sessions, 2);
  assert.equal(detail.analyticsFingerprint, undefined);
});
