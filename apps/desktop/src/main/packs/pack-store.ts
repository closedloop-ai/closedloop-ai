import type {
  SkillInvocation,
  SkillWithInvocations,
} from "../../shared/agent-db-contract.js";
import type { DesktopPrisma } from "../database/prisma-client.js";
import {
  allOrNothingCanonicalSortSql,
  canonicalRankingKeySql,
} from "../database/session-timestamp-form.js";

type PackReaderPrisma = Pick<DesktopPrisma, "read">;

function nowIso(): string {
  return new Date().toISOString();
}

export async function upsertPack(
  prisma: DesktopPrisma,
  row: {
    pack_id: string;
    harness: string;
    install_path: string;
    install_kind: string;
    source_url?: string | null;
    version?: string | null;
  }
): Promise<void> {
  const ts = nowIso();
  const sourceUrl = row.source_url || null;
  const version = row.version || null;
  await prisma.write((client) =>
    client.agentPack.upsert({
      where: {
        packId_harness_installPath: {
          packId: row.pack_id,
          harness: row.harness,
          installPath: row.install_path,
        },
      },
      create: {
        packId: row.pack_id,
        harness: row.harness,
        installPath: row.install_path,
        installKind: row.install_kind,
        sourceUrl,
        version,
        detectedAt: ts,
        lastSeenAt: ts,
        uninstalledAt: null,
      },
      update: {
        installKind: row.install_kind,
        lastSeenAt: ts,
        uninstalledAt: null,
        ...(sourceUrl === null ? {} : { sourceUrl }),
        ...(version === null ? {} : { version }),
      },
      select: { packId: true, harness: true, installPath: true },
    })
  );
}

export async function upsertSkill(
  prisma: DesktopPrisma,
  row: {
    skill_id: string;
    pack_id?: string | null;
    harness: string;
    install_path: string;
    name: string;
    version?: string | null;
    description?: string | null;
    source_url?: string | null;
  }
): Promise<void> {
  const ts = nowIso();
  const packId = row.pack_id || null;
  const version = row.version || null;
  const description = row.description || null;
  const sourceUrl = row.source_url || null;
  await prisma.write((client) =>
    client.skill.upsert({
      where: { skillId: row.skill_id },
      create: {
        skillId: row.skill_id,
        packId,
        harness: row.harness,
        installPath: row.install_path,
        name: row.name,
        version,
        description,
        sourceUrl,
        detectedAt: ts,
        lastSeenAt: ts,
        uninstalledAt: null,
      },
      update: {
        packId,
        lastSeenAt: ts,
        uninstalledAt: null,
        ...(version === null ? {} : { version }),
        ...(description === null ? {} : { description }),
        ...(sourceUrl === null ? {} : { sourceUrl }),
      },
      select: { skillId: true },
    })
  );
}

export async function upsertProjectAssociation(
  prisma: DesktopPrisma,
  row: { project_path: string; pack_id: string }
): Promise<void> {
  const ts = nowIso();
  await prisma.write((client) =>
    client.projectPackAssociation.upsert({
      where: {
        projectPath_packId: {
          projectPath: row.project_path,
          packId: row.pack_id,
        },
      },
      create: {
        projectPath: row.project_path,
        packId: row.pack_id,
        detectedAt: ts,
        lastSeenAt: ts,
      },
      update: { lastSeenAt: ts },
      select: { projectPath: true, packId: true },
    })
  );
}

function toSkillWithInvocations(
  row: SkillWithInvocationsRow
): SkillWithInvocations {
  return {
    skillId: row.skill_id,
    packId: row.pack_id,
    name: row.name,
    harness: row.harness,
    description: row.description,
    invocationCount: Number(row.invocation_count),
    lastUsedAt: row.last_invoked_at,
  };
}

function toSkillInvocation(row: SkillInvocationRow): SkillInvocation {
  return {
    eventId: row.event_id,
    sessionId: row.session_id,
    sessionName: row.session_name,
    harness: row.session_harness,
    model: row.session_model,
    createdAt: row.created_at,
  };
}

interface SkillRow extends Record<string, unknown> {
  skill_id: string;
  pack_id: string | null;
  harness: string;
  install_path: string;
  name: string;
  version: string | null;
  description: string | null;
  source_url: string | null;
  detected_at: string;
  last_seen_at: string;
}

function skillNameFromPromptSql(tableAlias: string): string {
  const prompt = `json_extract(${tableAlias}.data, '$.prompt')`;
  const tail = `substr(${prompt}, 2)`;
  return `
  CASE
    WHEN instr(${tail}, ' ') > 0
      THEN substr(${tail}, 1, instr(${tail}, ' ') - 1)
    ELSE ${tail}
  END`;
}

interface SkillWithInvocationsRow extends SkillRow {
  invocation_count: number;
  last_invoked_at: string | null;
}

export async function listSkills(
  prisma: PackReaderPrisma
): Promise<SkillWithInvocations[]> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<SkillWithInvocationsRow[]>(
      `SELECT
       s.skill_id,
       s.pack_id,
       s.harness,
       s.install_path,
       s.name,
       s.version,
       s.description,
       s.source_url,
       s.detected_at,
       s.last_seen_at,
       COALESCE(inv.invocation_count, 0) AS invocation_count,
       inv.last_invoked_at                     AS last_invoked_at
     FROM skills s
     LEFT JOIN (
       SELECT skill_name, harness,
         COUNT(*)                                  AS invocation_count,
         MAX(invoked_sort)                         AS last_invoked_at
       FROM (
       SELECT skill_name, harness,
         ${allOrNothingCanonicalSortSql("canonical_created_at", "created_at", "PARTITION BY skill_name, harness")} AS invoked_sort
       FROM (
       SELECT
         ${skillNameFromPromptSql("e")} AS skill_name,
         COALESCE(NULLIF(sess.harness, ''), 'claude')  AS harness,
         e.created_at                                  AS created_at,
         ${canonicalRankingKeySql("e.created_at")}      AS canonical_created_at
       FROM events e
       JOIN sessions sess ON sess.id = e.session_id
       WHERE e.event_type = 'UserPromptSubmit'
         -- FEA-3048 (root cause 4): match "leading slash followed by 1+ chars"
         -- WITHOUT relying on the bare underscore LIKE wildcard (which, with no
         -- ESCAPE clause, silently matches any character). Anchor on the literal
         -- slash and require length > 1 so a bare slash is excluded but the
         -- intent is explicit and escape-safe.
         AND json_extract(e.data, '$.prompt') LIKE '/%'
         AND length(json_extract(e.data, '$.prompt')) > 1
         -- ISS-6752: narrow to the INSTALLED skill-name set BEFORE grouping.
         -- Without this the aggregate built one group per distinct slash
         -- prompt ever typed and the outer LEFT JOIN then discarded every
         -- group matching no install, so the GROUP BY's temp b-tree scaled
         -- with total prompt history instead of with the (small) skills
         -- inventory. Note the planner materializes this IN list ONCE (a
         -- single SCAN of skills plus a bloom filter) rather than probing
         -- idx_skills_name per event row -- the win is the rows kept out of
         -- the grouping, not the lookup. The predicate is a strict subset of
         -- what the outer LEFT JOIN already kept -- including the
         -- uninstalled_at IS NULL tombstone filter the outer WHERE applies --
         -- so the reported counts are unchanged.
         AND ${skillNameFromPromptSql("e")} IN (
           SELECT sk.name
           FROM skills sk
           WHERE sk.name IS NOT NULL
             AND sk.uninstalled_at IS NULL
         )
       )
       )
       GROUP BY skill_name, harness
     ) inv ON inv.skill_name = s.name AND inv.harness = s.harness
     WHERE s.uninstalled_at IS NULL
     ORDER BY (s.pack_id IS NULL) ASC, s.pack_id ASC, s.name ASC, s.harness ASC`
    )
  );
  return rows.map(toSkillWithInvocations);
}

interface SkillInvocationRow extends Record<string, unknown> {
  event_id: string;
  session_id: string;
  created_at: string;
  summary: string | null;
  data: string | null;
  session_name: string | null;
  session_cwd: string | null;
  session_harness: string;
  session_model: string | null;
}

export async function listSkillInvocations(
  prisma: PackReaderPrisma,
  name: string,
  { limit = 50, offset = 0, harness = null as string | null } = {}
): Promise<SkillInvocation[]> {
  const harnessClause = harness
    ? "AND COALESCE(NULLIF(sess.harness, ''), 'claude') = $2"
    : "";

  const params: unknown[] = [name];
  if (harness) {
    params.push(harness);
  }
  const limitIdx = params.length + 1;
  const offsetIdx = params.length + 2;
  params.push(limit, offset);

  const prompt = `json_extract(e.data, '$.prompt')`;
  const tail = `substr(${prompt}, 2)`;

  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<SkillInvocationRow[]>(
      `SELECT
       event_id,
       session_id,
       created_at,
       summary,
       data,
       session_name,
       session_cwd,
       session_harness,
       session_model
     FROM (
     SELECT event_id, session_id, created_at, summary, data, session_name,
       session_cwd, session_harness, session_model,
       ${allOrNothingCanonicalSortSql("canonical_created_at", "created_at", "")} AS invoked_sort
     FROM (
     SELECT
       e.id                AS event_id,
       e.session_id        AS session_id,
       e.created_at        AS created_at,
       e.summary           AS summary,
       e.data              AS data,
       sess.name           AS session_name,
       sess.cwd            AS session_cwd,
       COALESCE(NULLIF(sess.harness, ''), 'claude') AS session_harness,
       sess.model          AS session_model,
       ${canonicalRankingKeySql("e.created_at")}    AS canonical_created_at
     FROM events e
     JOIN sessions sess ON sess.id = e.session_id
     WHERE e.event_type = 'UserPromptSubmit'
       -- FEA-3048 (root cause 4): escape-safe "leading slash + 1+ chars" (see
       -- listSkills) instead of the bare underscore LIKE wildcard.
       AND ${prompt} LIKE '/%'
       AND length(${prompt}) > 1
       AND (
         CASE
           WHEN instr(${tail}, ' ') > 0
             THEN substr(${tail}, 1, instr(${tail}, ' ') - 1)
           ELSE ${tail}
         END
       ) = $1
       ${harnessClause}
     )
     )
     ORDER BY invoked_sort DESC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
      ...params
    )
  );
  return rows.map(toSkillInvocation);
}

export const PackStoreReadOp = {
  ListSkills: "packStore.listSkills",
  ListSkillInvocations: "packStore.listSkillInvocations",
} as const;
export type PackStoreReadOp =
  (typeof PackStoreReadOp)[keyof typeof PackStoreReadOp];

export type PackStoreReadResult = {
  [PackStoreReadOp.ListSkills]: SkillWithInvocations[];
  [PackStoreReadOp.ListSkillInvocations]: SkillInvocation[];
};
