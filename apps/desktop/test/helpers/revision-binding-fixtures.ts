import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  computeDefinitionHash,
  NORMALIZER_CONTRACT_VERSION,
} from "@repo/api/src/definition-fingerprint";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics";
import { agentComponentInvocationSyncItemSchema } from "@repo/api/src/types/agent-component-invocation-schema";
import { readAgentComponentVersionUsageLocal } from "../../src/main/dashboard/local-version-usage-read.js";
import { loadAgentComponentInvocationCompleteGeneration } from "../../src/main/database/component-invocations.js";
import { collectDefinitionContent } from "../../src/main/packs/definition-content-collector.js";
import { type Db, openDb, skillSession } from "./invocation-sync-fixtures.js";

export const KIND = AgentComponentKind.Skill;
export const KEY = "review";
export const SLUG = encodeComponentSlug(KIND, KEY);
export const BODY = "# Review\n\nReview carefully.\n";
export const FILE_V1 = `---\nname: review\ndescription: Review a diff.\n---\n\n${BODY}`;
export const FILE_FRONTMATTER_EDIT = `---\nname: review\ndescription: Review any diff.\nmodel: opus\n---\n\n${BODY}`;
export const SCAN_AT = "2026-07-22T16:00:00.000Z";

export function fingerprint(content: string): string {
  return computeDefinitionHash({ frontmatter: "", body: content, kind: KIND })
    .definitionHash;
}

export type Store = { db: Db; dir: string; skillRoot: string };
const opened: Store[] = [];

export async function closeStores(): Promise<void> {
  for (const store of opened.splice(0)) {
    await store.db.close();
    rmSync(store.dir, { recursive: true, force: true });
  }
}

export async function openStore(): Promise<Store> {
  const dir = mkdtempSync(path.join(os.tmpdir(), "iss-14281-"));
  const db = await openDb(dir);
  await db.whenBootMaintenanceSettled();
  const skillRoot = path.join(dir, "skills");
  mkdirSync(path.join(skillRoot, KEY), { recursive: true });
  const store = { db, dir, skillRoot };
  opened.push(store);
  return store;
}

export async function scanSkillFile(
  store: Store,
  content: string
): Promise<void> {
  await writeFile(path.join(store.skillRoot, KEY, "SKILL.md"), content);
  await collectDefinitionContent(
    store.db.prisma,
    { skillRoots: [store.skillRoot] },
    SCAN_AT
  );
}

export async function importBodySession(
  store: Store,
  sessionId: string
): Promise<void> {
  await store.db.importer.importSession(
    skillSession(sessionId, [BODY]),
    "claude"
  );
}

export function versions(store: Store) {
  return store.db.prisma.client.$queryRawUnsafe<
    { id: string; content_hash: string; content: string }[]
  >(
    `SELECT id, content_hash, content FROM agent_component_versions
      WHERE component_kind = $1 AND component_key = $2 ORDER BY first_seen_at`,
    KIND,
    KEY
  );
}

export async function invocation(store: Store, sessionId: string) {
  const rows = await store.db.prisma.client.$queryRawUnsafe<
    {
      definition_hash: string | null;
      definition_content: string | null;
      local_component_version_id: string | null;
      attribution_status: string;
      evidence_class: string;
    }[]
  >(
    `SELECT definition_hash, definition_content, local_component_version_id,
            attribution_status, evidence_class
       FROM agent_component_invocations
      WHERE session_id = $1 AND component_kind = $2`,
    sessionId,
    KIND
  );
  return onlyRow(rows, "invocation");
}

export async function usageVersionHash(
  store: Store,
  sessionId: string
): Promise<string | null> {
  const rows = await store.db.prisma.client.$queryRawUnsafe<
    { component_version_hash: string | null; invocations: number }[]
  >(
    `SELECT component_version_hash, invocations
       FROM agent_component_session_usage
      WHERE session_id = $1 AND component_kind = $2`,
    sessionId,
    KIND
  );
  const row = onlyRow(rows, "usage");
  if (Number(row.invocations) !== 1) {
    throw new Error(`expected one counted invocation, got ${row.invocations}`);
  }
  return row.component_version_hash;
}

export async function syncItem(store: Store, sessionId: string) {
  const generation = await loadAgentComponentInvocationCompleteGeneration(
    store.db.prisma.client,
    sessionId
  );
  const item = generation?.items.find((candidate) => candidate.kind === KIND);
  if (!item) {
    throw new Error(`no ${KIND} item in ${sessionId}'s generation`);
  }
  return agentComponentInvocationSyncItemSchema.parse(item);
}

export function onlyRow<T>(rows: readonly T[], label: string): T {
  const [row, ...rest] = rows;
  if (row === undefined || rest.length > 0) {
    throw new Error(`expected exactly one ${label} row, got ${rows.length}`);
  }
  return row;
}

export function readVersionUsage(store: Store, hashes: string[]) {
  return readAgentComponentVersionUsageLocal({
    prisma: store.db.prisma,
    slug: SLUG,
    versionHashes: hashes,
  });
}

export function focusedBodySession(sessionId: string, file: string) {
  const session = skillSession(sessionId, [BODY]);
  const invokedAt = session.skills[0]?.timestamp ?? SCAN_AT;
  return {
    ...session,
    invocationDefinitionEvidence: [
      {
        invocationId: "toolu_skill_0",
        kind: KIND,
        rawName: KEY,
        normalizedName: KEY,
        invokedAt,
        content: file,
        definitionHash: fingerprint(file),
        normalizerContractVersion: NORMALIZER_CONTRACT_VERSION,
        definitionFormat: "md" as const,
        sourcePath: `skills/${KEY}/SKILL.md`,
        sourceModifiedAt: SCAN_AT,
        capturedAt: invokedAt,
      },
    ],
  };
}
