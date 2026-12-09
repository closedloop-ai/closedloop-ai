import type { Prisma, withDb } from "@repo/database";
import { escapeSqlLikeLiteral } from "@/lib/sql-like";
import {
  compareByEvidenceTime,
  type EvidenceAuthor,
} from "./author-evidence-order";
import { resolveCanvasAuthorsByDefinitionHash } from "./component-canvas-authors";
import { resolveGitAuthorsByDefinitionHash } from "./component-git-authors";
import { resolveSessionAuthorsByDefinitionHash } from "./component-session-authors";
import { authorFingerprintsOf } from "./family-collapse";
import type { MergedComponent } from "./identity";

type Db = Parameters<Parameters<typeof withDb>[0]>[0];

export const AuthorEvidence = {
  Canvas: "canvas",
  Session: "session",
  Git: "git",
} as const;
export type AuthorEvidence =
  (typeof AuthorEvidence)[keyof typeof AuthorEvidence];

export type Collaborator = EvidenceAuthor & { evidence: AuthorEvidence };

export async function resolveCollaboratorsByDefinitionHash(
  db: Db,
  organizationId: string,
  definitionHashes: readonly (string | null)[]
): Promise<Map<string, Collaborator[]>> {
  const hashes = definitionHashes.filter(
    (hash): hash is string => hash != null
  );
  const canvasByHash = await resolveCanvasAuthorsByDefinitionHash(
    db,
    organizationId,
    hashes
  );
  const sessionByHash = await resolveSessionAuthorsByDefinitionHash(
    db,
    organizationId,
    hashes
  );
  const gitByHash = await resolveGitAuthorsByDefinitionHash(
    db,
    organizationId,
    hashes
  );
  const byHash = new Map<string, Collaborator[]>();
  const evidenceHashes = new Set([
    ...canvasByHash.keys(),
    ...sessionByHash.keys(),
    ...gitByHash.keys(),
  ]);
  for (const hash of evidenceHashes) {
    byHash.set(
      hash,
      rankCollaborators([
        tagEvidence(canvasByHash.get(hash), AuthorEvidence.Canvas),
        tagEvidence(sessionByHash.get(hash), AuthorEvidence.Session),
        tagEvidence(gitByHash.get(hash), AuthorEvidence.Git),
      ])
    );
  }
  return byHash;
}

export function collaboratorsOf(
  entry: MergedComponent,
  collaboratorsByHash: Map<string, Collaborator[]>
): string[] {
  return foldCollaborators(
    authorFingerprintsOf(entry).map(
      (fingerprint) => collaboratorsByHash.get(fingerprint) ?? []
    )
  );
}

export async function loadLineageDefinitionHashes(
  db: Db,
  organizationId: string,
  kind: string,
  key: string,
  pageSize: number
): Promise<string[]> {
  const where = {
    organizationId,
    componentKind: kind,
    componentKey: { equals: escapeSqlLikeLiteral(key), mode: "insensitive" },
    definitionVersionId: { not: null },
  } as const;
  const take = Math.max(1, pageSize);
  const hashes = new Set<string>();
  let cursor: string | undefined;

  for (;;) {
    const page = await db.agentComponentVersion.findMany({
      where,
      select: LINEAGE_VERSION_SELECT,
      orderBy: { id: "asc" },
      take,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    for (const row of page) {
      if (row.definitionVersion?.definitionHash) {
        hashes.add(row.definitionVersion.definitionHash);
      }
    }
    if (page.length < take) {
      break;
    }
    cursor = page.at(-1)!.id;
  }
  return [...hashes];
}

export async function resolveDetailCollaborators(
  db: Db,
  organizationId: string,
  definitionHashes: readonly string[]
): Promise<string[]> {
  if (definitionHashes.length === 0) {
    return [];
  }
  const byHash = await resolveCollaboratorsByDefinitionHash(
    db,
    organizationId,
    definitionHashes
  );
  return foldCollaborators(
    definitionHashes.map((hash) => byHash.get(hash) ?? [])
  );
}

export async function resolveDetailAuthors(
  db: Db,
  organizationId: string,
  kind: string,
  key: string,
  maxOrgInventoryRows: number
): Promise<string[]> {
  return resolveDetailCollaborators(
    db,
    organizationId,
    await loadLineageDefinitionHashes(
      db,
      organizationId,
      kind,
      key,
      maxOrgInventoryRows
    )
  );
}

const LINEAGE_VERSION_SELECT = {
  id: true,
  definitionVersion: { select: { definitionHash: true } },
} satisfies Prisma.AgentComponentVersionSelect;

function foldCollaborators(
  lists: readonly (readonly Collaborator[])[]
): string[] {
  return rankCollaborators(lists).map((collaborator) => collaborator.name);
}

function rankCollaborators(
  lists: readonly (readonly Collaborator[])[]
): Collaborator[] {
  const byKey = new Map<string, Collaborator>();
  for (const list of lists) {
    for (const collaborator of list) {
      const known = byKey.get(collaborator.key);
      if (!known || compareByEvidence(collaborator, known) < 0) {
        byKey.set(collaborator.key, collaborator);
      }
    }
  }
  return [...byKey.values()].sort(compareByEvidence);
}

function tagEvidence(
  authors: readonly EvidenceAuthor[] | undefined,
  evidence: AuthorEvidence
): Collaborator[] {
  return (authors ?? []).map((author) => ({ ...author, evidence }));
}

function compareByEvidence(a: Collaborator, b: Collaborator): number {
  const byRank = EVIDENCE_RANK[a.evidence] - EVIDENCE_RANK[b.evidence];
  if (byRank !== 0) {
    return byRank;
  }
  return compareByEvidenceTime(a, b);
}

const EVIDENCE_RANK: Record<AuthorEvidence, number> = {
  [AuthorEvidence.Canvas]: 0,
  [AuthorEvidence.Session]: 0,
  [AuthorEvidence.Git]: 1,
};
